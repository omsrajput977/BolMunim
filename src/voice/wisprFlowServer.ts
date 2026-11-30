import type { Lang } from '@/db/types';
import { isWavBuffer } from './wavEncoder';

const DEFAULT_WISPR_API_URL = 'https://platform-api.wisprflow.ai/api/v1/dash/api';
const DEFAULT_WISPR_WARMUP_URL = 'https://platform-api.wisprflow.ai/api/v1/dash/warmup_dash';

export class WisprAudioFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WisprAudioFormatError';
  }
}

export function sanitizeDictionaryContext(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const cleaned = item.trim().slice(0, 64);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= 100) break;
  }
  return out;
}

export function toWisprLanguageList(lang: Lang): string[] {
  return lang === 'en' ? ['en'] : [lang, 'en'];
}

export async function warmupWisprFlow(apiKey: string): Promise<boolean> {
  const url = process.env.WISPR_FLOW_WARMUP_URL?.trim() || DEFAULT_WISPR_WARMUP_URL;
  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: AbortSignal.timeout(4_000),
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function transcribeWithWisprFlow(params: {
  audioBytes: Uint8Array;
  lang: Lang;
  apiKey: string;
  dictionaryContext?: string[];
}): Promise<{ transcript: string; detectedLanguage?: string }> {
  if (!isWavBuffer(params.audioBytes)) {
    throw new WisprAudioFormatError('Wispr Flow requires 16kHz PCM WAV audio');
  }

  const endpoint = process.env.WISPR_FLOW_API_URL?.trim() || DEFAULT_WISPR_API_URL;
  const cleanContext = sanitizeDictionaryContext(params.dictionaryContext);
  const base64Audio = Buffer.from(params.audioBytes).toString('base64');

  const res = await fetch(endpoint, {
    method: 'POST',
    signal: AbortSignal.timeout(15_000),
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.apiKey}`,
    },
    body: JSON.stringify({
      audio: base64Audio,
      language: toWisprLanguageList(params.lang),
      context: {
        app: { type: 'other', name: 'BolMunim' },
        ...(cleanContext.length > 0 ? { dictionary_context: cleanContext } : {}),
      },
    }),
  });

  if (!res.ok) {
    throw new Error(`Wispr Flow STT HTTP ${res.status}`);
  }

  const json = (await res.json()) as {
    text?: string;
    detected_language?: string;
  };

  return {
    transcript: (json.text ?? '').trim(),
    detectedLanguage: json.detected_language,
  };
}
