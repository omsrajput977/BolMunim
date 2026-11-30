import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSpeechLocale } from '@/i18n';
import type { Lang } from '@/db/types';
import { clientIp, createRateLimiter } from '@/server/security';

const TtsBodySchema = z.object({
  text: z.string().trim().min(1).max(600),
  lang: z.enum(['hi', 'en', 'ta', 'kn', 'mr']).default('hi'),
  rate: z.number().min(0.5).max(2.0).optional(),
});

const allowTtsPost = createRateLimiter(45, 60_000);

function resolveServerTtsConfig(): { provider: string; apiKey: string } {
  const explicitProvider = process.env.TTS_PROVIDER?.trim().toLowerCase() ?? '';
  const sttProvider = process.env.STT_FILE_PROVIDER?.trim().toLowerCase() ?? '';
  const provider = explicitProvider || (sttProvider === 'sarvam' ? 'sarvam' : '');
  const apiKey =
    process.env.TTS_API_KEY?.trim() ||
    (provider === 'sarvam' ? process.env.STT_FILE_API_KEY?.trim() ?? '' : '');
  return { provider, apiKey };
}

export async function POST(req: NextRequest) {
  if (!allowTtsPost(clientIp(req))) {
    return NextResponse.json(
      { ok: false, error: 'Too many requests, please wait a minute.' },
      { status: 429 }
    );
  }

  let bodyRaw: unknown;
  try {
    bodyRaw = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: 'Expected JSON body' }, { status: 400 });
  }

  const parsed = TtsBodySchema.safeParse(bodyRaw);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: 'Invalid TTS payload' },
      { status: 400 }
    );
  }

  const { provider, apiKey } = resolveServerTtsConfig();
  if (!apiKey || provider !== 'sarvam') {
    return NextResponse.json(
      { ok: false, error: 'Cloud TTS is not configured on the server.' },
      { status: 503 }
    );
  }

  const { text, lang, rate } = parsed.data;
  const pace = typeof rate === 'number' ? Math.max(0.5, Math.min(2.0, rate)) : 0.9;
  const model = process.env.TTS_MODEL?.trim() || 'bulbul:v3';
  const speaker = process.env.TTS_SPEAKER?.trim() || 'shubh';

  try {
    const res = await fetch('https://api.sarvam.ai/text-to-speech', {
      method: 'POST',
      signal: AbortSignal.timeout(10_000),
      headers: {
        'api-subscription-key': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        text: text.slice(0, 500),
        target_language_code: getSpeechLocale(lang as Lang),
        model,
        speaker,
        pace,
        output_audio_codec: 'mp3',
      }),
    });

    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 300);
      console.warn('Sarvam TTS HTTP error', res.status, detail);
      throw new Error(`Sarvam TTS HTTP ${res.status}`);
    }

    const json = (await res.json()) as { audios?: string[] };
    const audioBase64 = json.audios?.[0];
    if (!audioBase64) {
      throw new Error('Sarvam TTS returned no audio');
    }

    return NextResponse.json({
      ok: true,
      data: {
        audioBase64,
        mimeType: 'audio/mpeg',
        provider: 'sarvam',
      },
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'TTS generation failed',
      },
      { status: 502 }
    );
  }
}
