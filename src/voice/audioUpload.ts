import type { BolMunimDB } from '@/db/schema';
import type { Lang } from '@/db/types';
import { blobTo16kHzWav, isWavBuffer } from './wavEncoder';

/**
 * Collects active shop customer & item names for Wispr Flow `dictionary_context`
 * so proper nouns and grocery SKUs transcribe accurately.
 */
export async function loadShopDictionaryContext(db: BolMunimDB): Promise<string[]> {
  try {
    const [customers, items] = await Promise.all([
      db.customers.toArray(),
      db.items.toArray(),
    ]);
    const names: string[] = [];
    for (const c of customers) {
      if (c.archived) continue;
      names.push(c.name, ...(c.aliases ?? []));
    }
    for (const item of items) {
      names.push(item.name, ...(item.aliases ?? []));
    }
    return names.filter(Boolean).slice(0, 100);
  } catch {
    return [];
  }
}

export interface TranscribeAudioOptions {
  audio: Blob;
  lang: Lang;
  dictionaryContext?: string[];
  require16kHzWav?: boolean;
}

let cachedHealth: { sttFile: boolean; sttFileProvider: string | null; at: number } | null = null;

export async function getServerSttCapabilities(): Promise<{
  sttFile: boolean;
  sttFileProvider: string | null;
}> {
  const now = Date.now();
  if (cachedHealth && now - cachedHealth.at < 60_000) {
    return { sttFile: cachedHealth.sttFile, sttFileProvider: cachedHealth.sttFileProvider };
  }
  try {
    const res = await fetch('/api/health');
    const json = (await res.json()) as {
      ok?: boolean;
      data?: { sttFile?: boolean; sttFileProvider?: string | null };
    };
    const out = {
      sttFile: Boolean(json?.ok && json.data?.sttFile),
      sttFileProvider: json?.data?.sttFileProvider ?? null,
    };
    cachedHealth = { ...out, at: now };
    return out;
  } catch {
    return { sttFile: false, sttFileProvider: null };
  }
}

/**
 * Uploads an audio recording or file to `/api/stt-file`, converting compressed
 * formats into 16 kHz mono PCM WAV in the browser when Wispr Flow requires WAV.
 */
export async function transcribeAudioBlob(
  opts: TranscribeAudioOptions
): Promise<{ transcript: string; confidence: number; detectedLanguage?: string }> {
  const require16kHzWav =
    opts.require16kHzWav ??
    ['wisprflow', 'sarvam'].includes((await getServerSttCapabilities()).sttFileProvider ?? '');

  const mimeLower = (opts.audio.type || '').toLowerCase();
  let payloadBlob = opts.audio;
  let filename = mimeLower.includes('ogg')
    ? 'voice.ogg'
    : mimeLower.includes('mp4') || mimeLower.includes('m4a')
      ? 'voice.m4a'
      : mimeLower.includes('mpeg') || mimeLower.includes('mp3')
        ? 'voice.mp3'
        : mimeLower.includes('wav')
          ? 'voice.wav'
          : 'voice.webm';

  if (require16kHzWav) {
    const headerSlice = new Uint8Array(await opts.audio.slice(0, 44).arrayBuffer());
    const alreadyWav16k =
      isWavBuffer(headerSlice) &&
      new DataView(headerSlice.buffer, headerSlice.byteOffset, 44).getUint32(24, true) === 16_000 &&
      new DataView(headerSlice.buffer, headerSlice.byteOffset, 44).getUint16(22, true) === 1;
    try {
      payloadBlob = alreadyWav16k ? opts.audio : await blobTo16kHzWav(opts.audio);
      filename = 'voice.wav';
    } catch (err) {
      // Wispr Flow only takes WAV. Sarvam sniffs compressed audio itself once
      // the server relabels it, so a browser that cannot decode its own
      // recording still gets understood instead of losing the command.
      if ((await getServerSttCapabilities()).sttFileProvider === 'wisprflow') throw err;
      payloadBlob = opts.audio;
    }
  }

  const formData = new FormData();
  formData.append('audio', payloadBlob, filename);
  formData.append('lang', opts.lang);
  if (opts.dictionaryContext && opts.dictionaryContext.length > 0) {
    formData.append('dictionaryContext', JSON.stringify(opts.dictionaryContext.slice(0, 100)));
  }

  const res = await fetch('/api/stt-file', { method: 'POST', body: formData });
  const json = (await res.json().catch(() => null)) as {
    ok: boolean;
    data?: { transcript: string; confidence: number; detectedLanguage?: string };
    error?: string;
  } | null;

  if (!res.ok || !json?.ok || !json.data) {
    throw new Error(json?.error || `Audio transcription failed (${res.status})`);
  }

  return {
    transcript: json.data.transcript ?? '',
    confidence: json.data.confidence ?? 0.85,
    detectedLanguage: json.data.detectedLanguage,
  };
}
