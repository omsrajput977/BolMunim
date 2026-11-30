import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  GET as sttFileGet,
  POST as sttFilePost,
} from '../../app/api/stt-file/route';
import { POST as ttsPost } from '../../app/api/tts/route';
import { formatSpeechText } from '@/voice/webSpeechTts';
import {
  encodePcm16ToWav,
  isWavBuffer,
  pcmFloat32ToInt16,
  WISPR_SAMPLE_RATE,
} from '@/voice/wavEncoder';
import {
  sanitizeDictionaryContext,
  toWisprLanguageList,
} from '@/voice/wisprFlowServer';

describe('Cloud STT voice integration (Sarvam AI & Wispr Flow)', () => {
  const savedProvider = process.env.STT_FILE_PROVIDER;
  const savedKey = process.env.STT_FILE_API_KEY;
  const savedModel = process.env.STT_FILE_MODEL;
  const savedMode = process.env.STT_FILE_MODE;
  const savedTtsProvider = process.env.TTS_PROVIDER;
  const savedTtsKey = process.env.TTS_API_KEY;
  let ipSeq = 1;
  const nextIp = () => `10.12.0.${++ipSeq}`;

  afterEach(() => {
    vi.unstubAllGlobals();
    if (savedProvider === undefined) delete process.env.STT_FILE_PROVIDER;
    else process.env.STT_FILE_PROVIDER = savedProvider;
    if (savedKey === undefined) delete process.env.STT_FILE_API_KEY;
    else process.env.STT_FILE_API_KEY = savedKey;
    if (savedModel === undefined) delete process.env.STT_FILE_MODEL;
    else process.env.STT_FILE_MODEL = savedModel;
    if (savedMode === undefined) delete process.env.STT_FILE_MODE;
    else process.env.STT_FILE_MODE = savedMode;
    if (savedTtsProvider === undefined) delete process.env.TTS_PROVIDER;
    else process.env.TTS_PROVIDER = savedTtsProvider;
    if (savedTtsKey === undefined) delete process.env.TTS_API_KEY;
    else process.env.TTS_API_KEY = savedTtsKey;
  });

  it('encodes normalized Float32 audio into canonical 16kHz mono 16-bit PCM WAV', () => {
    const samples = new Float32Array([-1.5, -0.5, 0, 0.5, 1.5]);
    const int16 = pcmFloat32ToInt16(samples);
    expect(Array.from(int16)).toEqual([-32768, -16384, 0, 16384, 32767]);

    const wav = encodePcm16ToWav(samples, WISPR_SAMPLE_RATE);
    expect(isWavBuffer(wav)).toBe(true);
    expect(wav.byteLength).toBe(44 + samples.length * 2);

    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(16_000); // sampleRate
    expect(view.getUint16(34, true)).toBe(16); // bitsPerSample
    expect(view.getUint32(40, true)).toBe(samples.length * 2); // data length
  });

  it('sanitizes dictionary_context and formats multilingual language hints cleanly', () => {
    expect(
      sanitizeDictionaryContext([
        '  Sharma ji  ',
        'sharma ji',
        '',
        'Surf Excel',
        123,
        'A'.repeat(100),
      ])
    ).toEqual(['Sharma ji', 'Surf Excel', 'A'.repeat(64)]);

    expect(toWisprLanguageList('hi')).toEqual(['hi', 'en']);
    expect(toWisprLanguageList('ta')).toEqual(['ta', 'en']);
    expect(toWisprLanguageList('en')).toEqual(['en']);
  });

  it('forwards 16kHz WAV audio, Bearer auth, language hints, and shop dictionary_context to Wispr Flow REST API', async () => {
    process.env.STT_FILE_PROVIDER = 'wisprflow';
    process.env.STT_FILE_API_KEY = 'fl-test-secret-key';

    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        capturedUrl = typeof input === 'string' ? input : input.toString();
        capturedInit = init;
        if (capturedUrl.includes('warmup_dash')) {
          return new Response('{}', { status: 200 });
        }
        return new Response(
          JSON.stringify({
            id: 'wf-1',
            text: 'Sharma ji ke 350 udhaar likho',
            detected_language: 'hi',
          }),
          { status: 200 }
        );
      })
    );

    const warmRes = await sttFileGet(
      new NextRequest('http://localhost:3000/api/stt-file', {
        headers: { 'x-forwarded-for': nextIp() },
      })
    );
    const warmJson = (await warmRes.json()) as {
      ok: boolean;
      data?: { warmedUp: boolean; provider: string };
    };
    expect(warmRes.status).toBe(200);
    expect(warmJson.data).toEqual({ warmedUp: true, provider: 'wisprflow' });
    expect(capturedUrl).toBe('https://platform-api.wisprflow.ai/api/v1/dash/warmup_dash');

    const wavBytes = encodePcm16ToWav(new Float32Array([0.1, -0.1, 0.2]), 16_000);
    const fd = new FormData();
    fd.append('audio', new Blob([new Uint8Array(wavBytes)], { type: 'audio/wav' }), 'voice.wav');
    fd.append('lang', 'hi');
    fd.append('dictionaryContext', JSON.stringify(['Sharma ji', 'Surf Excel', 'Sharma ji']));

    const res = await sttFilePost(
      new NextRequest('http://localhost:3000/api/stt-file', {
        method: 'POST',
        headers: { 'x-forwarded-for': nextIp() },
        body: fd,
      })
    );
    const json = (await res.json()) as {
      ok: boolean;
      data?: { transcript: string; confidence: number; detectedLanguage?: string };
    };

    expect(res.status).toBe(200);
    expect(json.ok).toBe(true);
    expect(json.data).toEqual({
      transcript: 'Sharma ji ke 350 udhaar likho',
      confidence: 0.92,
      detectedLanguage: 'hi',
    });
    expect(capturedUrl).toBe('https://platform-api.wisprflow.ai/api/v1/dash/api');
    expect((capturedInit?.headers as Record<string, string>).Authorization).toBe(
      'Bearer fl-test-secret-key'
    );

    const parsedBody = JSON.parse(String(capturedInit?.body)) as {
      audio: string;
      language: string[];
      context: { app: { name: string; type: string }; dictionary_context: string[] };
    };
    expect(parsedBody.audio).toBe(Buffer.from(wavBytes).toString('base64'));
    expect(parsedBody.language).toEqual(['hi', 'en']);
    expect(parsedBody.context).toEqual({
      app: { type: 'other', name: 'BolMunim' },
      dictionary_context: ['Sharma ji', 'Surf Excel'],
    });
  });

  it('rejects non-WAV payloads with 400 and surfaces upstream Wispr Flow failures as 502', async () => {
    process.env.STT_FILE_PROVIDER = 'wisprflow';
    process.env.STT_FILE_API_KEY = 'fl-test-secret-key';

    const badFd = new FormData();
    badFd.append('audio', new Blob(['not-a-wav'], { type: 'audio/webm' }), 'voice.webm');
    badFd.append('lang', 'hi');

    const badRes = await sttFilePost(
      new NextRequest('http://localhost:3000/api/stt-file', {
        method: 'POST',
        headers: { 'x-forwarded-for': nextIp() },
        body: badFd,
      })
    );
    expect(badRes.status).toBe(400);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('Upstream unauthorized', { status: 401 }))
    );

    const wavBytes = encodePcm16ToWav(new Float32Array([0.1, 0.2]), 16_000);
    const okFd = new FormData();
    okFd.append('audio', new Blob([new Uint8Array(wavBytes)], { type: 'audio/wav' }), 'voice.wav');
    okFd.append('lang', 'en');

    const errRes = await sttFilePost(
      new NextRequest('http://localhost:3000/api/stt-file', {
        method: 'POST',
        headers: { 'x-forwarded-for': nextIp() },
        body: okFd,
      })
    );
    expect(errRes.status).toBe(502);
  });

  it('routes Sarvam AI live/file audio to saaras:v4 (translit for Hindi) with an accepted MIME type, preserved filename and probability', async () => {
    process.env.STT_FILE_PROVIDER = 'sarvam';
    process.env.STT_FILE_API_KEY = 'sarvam-test-key';

    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        capturedUrl = typeof input === 'string' ? input : input.toString();
        capturedInit = init;
        return new Response(
          JSON.stringify({
            request_id: 'req-sarvam-1',
            transcript: 'Sharma ji के 350 उधार लिखो',
            language_code: 'hi-IN',
            language_probability: 0.94,
          }),
          { status: 200 }
        );
      })
    );

    const fd = new FormData();
    fd.append('audio', new Blob(['fake-webm-bytes'], { type: 'audio/webm' }), 'clip.webm');
    fd.append('lang', 'hi');

    const res = await sttFilePost(
      new NextRequest('http://localhost:3000/api/stt-file', {
        method: 'POST',
        headers: { 'x-forwarded-for': nextIp() },
        body: fd,
      })
    );
    const json = (await res.json()) as {
      ok: boolean;
      data?: { transcript: string; confidence: number; detectedLanguage?: string };
    };

    expect(res.status).toBe(200);
    expect(json.ok).toBe(true);
    expect(json.data).toEqual({
      transcript: 'Sharma ji के 350 उधार लिखो',
      confidence: 0.94,
      detectedLanguage: 'hi-IN',
    });
    expect(capturedUrl).toBe('https://api.sarvam.ai/speech-to-text');
    expect((capturedInit?.headers as Record<string, string>)['api-subscription-key']).toBe(
      'sarvam-test-key'
    );
    const sentBody = capturedInit?.body as FormData;
    expect(sentBody.get('model')).toBe('saaras:v4');
    // Roman Hinglish is what the rule parser reads best (see sarvamMode.ts).
    expect(sentBody.get('mode')).toBe('translit');
    expect(sentBody.get('language_code')).toBe('hi-IN');
    const sentFile = sentBody.get('file') as File;
    expect(sentFile.name).toBe('clip.webm');
    // Sarvam refuses audio/webm by MIME; it must go as a type it accepts.
    expect(sentFile.type).toBe('application/octet-stream');
  });

  it('formats currency cleanly for speech and synthesizes Sarvam Bulbul TTS via /api/tts', async () => {
    expect(formatSpeechText('लिख लिया। कुल बाकी ₹400।', 'hi')).toBe(
      'लिख लिया। कुल बाकी 400 रुपये।'
    );
    expect(formatSpeechText('Total ₹400.', 'en')).toBe('Total Rs. 400.');

    delete process.env.STT_FILE_KEY;
    delete process.env.STT_FILE_API_KEY;
    delete process.env.TTS_API_KEY;
    const unconfRes = await ttsPost(
      new NextRequest('http://localhost:3000/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': nextIp() },
        body: JSON.stringify({ text: 'नमस्ते', lang: 'hi', rate: 0.9 }),
      })
    );
    expect(unconfRes.status).toBe(503);

    process.env.STT_FILE_PROVIDER = 'sarvam';
    process.env.STT_FILE_API_KEY = 'sarvam-tts-key';
    let ttsUrl = '';
    let ttsInit: RequestInit | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        ttsUrl = typeof input === 'string' ? input : input.toString();
        ttsInit = init;
        return new Response(
          JSON.stringify({ request_id: 'tts-1', audios: ['SUQzmockmp3'] }),
          { status: 200 }
        );
      })
    );

    const okRes = await ttsPost(
      new NextRequest('http://localhost:3000/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': nextIp() },
        body: JSON.stringify({ text: 'Sharma ji के 350 रुपये उधार, सही?', lang: 'hi', rate: 0.9 }),
      })
    );
    const okJson = (await okRes.json()) as {
      ok: boolean;
      data?: { audioBase64: string; mimeType: string; provider: string };
    };
    expect(okRes.status).toBe(200);
    expect(okJson.ok).toBe(true);
    expect(okJson.data).toEqual({
      audioBase64: 'SUQzmockmp3',
      mimeType: 'audio/mpeg',
      provider: 'sarvam',
    });
    expect(ttsUrl).toBe('https://api.sarvam.ai/text-to-speech');
    expect((ttsInit?.headers as Record<string, string>)['api-subscription-key']).toBe(
      'sarvam-tts-key'
    );
    const payload = JSON.parse(String(ttsInit?.body)) as Record<string, unknown>;
    expect(payload.model).toBe('bulbul:v3');
    expect(payload.target_language_code).toBe('hi-IN');
    expect(payload.output_audio_codec).toBe('mp3');
  });
});
