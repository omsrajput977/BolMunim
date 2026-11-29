import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSpeechLocale } from '@/i18n';
import type { Lang } from '@/db/types';

const LangFieldSchema = z.enum(['hi', 'en', 'ta', 'kn', 'mr']).default('hi');

const MAX_AUDIO_BYTES = 10 * 1024 * 1024; // 10 MB (~60s max compressed audio)

async function callOpenAiCompatibleStt(config: {
  url: string;
  label: string;
  model: string;
  audio: Blob;
  lang: Lang;
  apiKey: string;
}): Promise<string> {
  const upstreamForm = new FormData();
  upstreamForm.append('file', config.audio, 'voice.webm');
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
    if (provider === 'sarvam') {
      const upstreamForm = new FormData();
      upstreamForm.append('file', audio, 'voice.webm');
      upstreamForm.append('language_code', getSpeechLocale(lang));
      upstreamForm.append('model', 'saarika:v2');
      const res = await fetch('https://api.sarvam.ai/speech-to-text', {
        method: 'POST',
        signal: AbortSignal.timeout(15_000),
        headers: { 'api-subscription-key': apiKey },
        body: upstreamForm,
      });
      if (!res.ok) throw new Error(`Sarvam STT HTTP ${res.status}`);
      const json = (await res.json()) as { transcript?: string };
      return NextResponse.json({
        ok: true,
        data: { transcript: json.transcript ?? '', confidence: 0.85 },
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
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'Audio transcription failed',
      },
      { status: 502 }
    );
  }
}
