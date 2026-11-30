import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSpeechLocale } from '@/i18n';
import type { Lang } from '@/db/types';
import { clientIp, createRateLimiter } from '@/server/security';
import { sarvamModeFor } from '@/voice/sarvamMode';
import {
  WisprAudioFormatError,
  sanitizeDictionaryContext,
  transcribeWithWisprFlow,
  warmupWisprFlow,
} from '@/voice/wisprFlowServer';

const LangFieldSchema = z.enum(['hi', 'en', 'ta', 'kn', 'mr']).default('hi');

const MAX_AUDIO_BYTES = 10 * 1024 * 1024; // 10 MB (~60s max compressed or ~5m 16kHz WAV)
const allowSttGet = createRateLimiter(30, 60_000);
const allowSttPost = createRateLimiter(20, 60_000);

function inferAudioFilename(audio: Blob): string {
  const rawName = typeof (audio as { name?: unknown }).name === 'string' ? (audio as File).name : '';
  if (/\.(wav|webm|mp3|m4a|ogg|opus|flac|mp4|aac)$/i.test(rawName)) {
    return rawName;
  }
  const mime = (audio.type || '').toLowerCase();
  if (mime.includes('wav')) return 'voice.wav';
  if (mime.includes('mpeg') || mime.includes('mp3')) return 'voice.mp3';
  if (mime.includes('mp4') || mime.includes('m4a')) return 'voice.m4a';
  if (mime.includes('ogg')) return 'voice.ogg';
  return 'voice.webm';
}

// Sarvam validates the MIME type strictly: "audio/webm;codecs=opus" or
// "audio/ogg; codecs=opus" (WhatsApp notes) are refused even though the
// formats are supported. Send accepted types as-is (without codec params)
// and anything else as octet-stream, which Sarvam sniffs itself.
const SARVAM_MIME = new Set([
  'audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/wave',
  'audio/aac', 'audio/x-aac', 'audio/aiff',
]);
async function sarvamSafeAudio(audio: Blob): Promise<Blob> {
  const base = (audio.type || '').split(';')[0].trim().toLowerCase();
  const type = SARVAM_MIME.has(base) ? base : 'application/octet-stream';
  if (type === audio.type) return audio;
  return new Blob([await audio.arrayBuffer()], { type });
}

function parseDictionaryContextField(raw: FormDataEntryValue | null): string[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    return sanitizeDictionaryContext(JSON.parse(raw));
  } catch {
    return [];
  }
}

export async function GET(req: NextRequest) {
  if (!allowSttGet(clientIp(req))) {
    return NextResponse.json({ ok: false, error: 'Too many requests' }, { status: 429 });
  }
  const apiKey = process.env.STT_FILE_API_KEY?.trim() ?? '';
  const provider = (process.env.STT_FILE_PROVIDER || 'whisper').toLowerCase();
  if (provider === 'wisprflow' && apiKey) {
    const warmedUp = await warmupWisprFlow(apiKey);
    return NextResponse.json({ ok: true, data: { warmedUp, provider } });
  }
  return NextResponse.json({
    ok: true,
    data: { warmedUp: false, provider: apiKey ? provider : null },
  });
}

async function callOpenAiCompatibleStt(config: {
  url: string;
  label: string;
  model: string;
  audio: Blob;
  lang: Lang;
  apiKey: string;
}): Promise<string> {
  const upstreamForm = new FormData();
  upstreamForm.append('file', config.audio, inferAudioFilename(config.audio));
  upstreamForm.append('model', config.model);
  upstreamForm.append('language', config.lang);
  const res = await fetch(config.url, {
    method: 'POST',
    signal: AbortSignal.timeout(15_000),
    headers: { Authorization: `Bearer ${config.apiKey}` },
    body: upstreamForm,
  });
  if (!res.ok) throw new Error(`${config.label} STT HTTP ${res.status}`);
  const json = (await res.json()) as { text?: string };
  return json.text ?? '';
}

export async function POST(req: NextRequest) {
  if (!allowSttPost(clientIp(req))) {
    return NextResponse.json(
      { ok: false, error: 'Too many requests, please wait a minute.' },
      { status: 429 }
    );
  }
  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Expected multipart form-data' },
      { status: 400 }
    );
  }

  const audio = formData.get('audio');
  const langParsed = LangFieldSchema.safeParse(formData.get('lang') ?? 'hi');
  const lang: Lang = langParsed.success ? langParsed.data : 'hi';

  if (!(audio instanceof Blob) || audio.size === 0) {
    return NextResponse.json(
      { ok: false, error: 'Missing audio file' },
      { status: 400 }
    );
  }
  if (audio.size > MAX_AUDIO_BYTES) {
    return NextResponse.json(
      { ok: false, error: 'Audio file exceeds 60s / 10MB limit' },
      { status: 413 }
    );
  }

  const apiKey = process.env.STT_FILE_API_KEY?.trim() ?? '';
  const provider = (process.env.STT_FILE_PROVIDER || 'whisper').toLowerCase();

  if (!apiKey) {
    return NextResponse.json(
      {
        ok: false,
        error:
          'STT_FILE_API_KEY is not configured (Basic mode). Please paste the voice note transcript instead.',
      },
      { status: 503 }
    );
  }

  try {
    if (provider === 'wisprflow') {
      const audioBytes = new Uint8Array(await audio.arrayBuffer());
      const dictionaryContext = parseDictionaryContextField(formData.get('dictionaryContext'));
      const result = await transcribeWithWisprFlow({
        audioBytes,
        lang,
        apiKey,
        dictionaryContext,
      });
      return NextResponse.json({
        ok: true,
        data: {
          transcript: result.transcript,
          confidence: 0.92,
          detectedLanguage: result.detectedLanguage,
        },
      });
    }

    if (provider === 'sarvam') {
      const model = process.env.STT_FILE_MODEL?.trim() || 'saaras:v4';
      const mode =
        process.env.STT_FILE_MODE?.trim() ||
        sarvamModeFor(lang, Boolean(process.env.LLM_API_KEY?.trim()));
      const upstreamForm = new FormData();
      upstreamForm.append('file', await sarvamSafeAudio(audio), inferAudioFilename(audio));
      upstreamForm.append('language_code', getSpeechLocale(lang));
      upstreamForm.append('model', model);
      if (model.startsWith('saaras')) {
        upstreamForm.append('mode', mode);
      }
      // Shop customer / item names as recognition hints (saaras:v4, max 50).
      const keyterms = parseDictionaryContextField(formData.get('dictionaryContext')).slice(0, 50);
      if (keyterms.length > 0 && model === 'saaras:v4') {
        upstreamForm.append('keyterms', JSON.stringify(keyterms));
      }
      const res = await fetch('https://api.sarvam.ai/speech-to-text', {
        method: 'POST',
        signal: AbortSignal.timeout(15_000),
        headers: { 'api-subscription-key': apiKey },
        body: upstreamForm,
      });
      if (!res.ok) {
        const detail = (await res.text().catch(() => '')).slice(0, 300);
        console.warn('Sarvam STT rejected audio', res.status, audio.type, audio.size, detail);
        let errMessage: string | undefined;
        try {
          const parsedErr = JSON.parse(detail) as { error?: { message?: string } };
          errMessage = parsedErr?.error?.message;
        } catch {
          // non-JSON body
        }
        throw new Error(
          errMessage ? `Sarvam STT HTTP ${res.status}: ${errMessage}` : `Sarvam STT HTTP ${res.status}`
        );
      }
      const json = (await res.json()) as {
        transcript?: string;
        language_code?: string | null;
        language_probability?: number | null;
      };
      if (process.env.NODE_ENV === 'development') {
        console.info('[voice] sarvam', mode, lang, JSON.stringify(json.transcript ?? ''));
      }
      return NextResponse.json({
        ok: true,
        data: {
          transcript: (json.transcript ?? '').trim(),
          confidence:
            typeof json.language_probability === 'number'
              ? json.language_probability
              : 0.9,
          detectedLanguage: json.language_code ?? undefined,
        },
      });
    }

    if (provider === 'groq') {
      const transcript = await callOpenAiCompatibleStt({
        url: 'https://api.groq.com/openai/v1/audio/transcriptions',
        label: 'Groq',
        model: 'whisper-large-v3-turbo',
        audio,
        lang,
        apiKey,
      });
      return NextResponse.json({
        ok: true,
        data: { transcript, confidence: 0.85 },
      });
    }

    // Default: OpenAI Whisper compatible endpoint
    const transcript = await callOpenAiCompatibleStt({
      url: 'https://api.openai.com/v1/audio/transcriptions',
      label: 'Whisper',
      model: 'whisper-1',
      audio,
      lang,
      apiKey,
    });
    return NextResponse.json({
      ok: true,
      data: { transcript, confidence: 0.85 },
    });
  } catch (err) {
    if (err instanceof WisprAudioFormatError) {
      return NextResponse.json({ ok: false, error: err.message }, { status: 400 });
    }
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'Audio transcription failed',
      },
      { status: 502 }
    );
  }
}
