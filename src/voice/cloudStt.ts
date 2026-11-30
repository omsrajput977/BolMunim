import type { Lang } from '@/db/types';
import { transcribeAudioBlob } from './audioUpload';
import { SttError } from './webSpeechStt';
import type { SttOptions, SttProvider, SttResult } from './types';

export interface CloudSttOptions {
  providerName?: string;
  require16kHzWav?: boolean;
  warmupOnStart?: boolean;
  getDictionaryContext?: () => Promise<string[]>;
}

function mapMicError(err: unknown): SttError {
  const name = err && typeof err === 'object' ? (err as { name?: string }).name : undefined;
  const msg = err instanceof Error ? err.message : String(err ?? 'Microphone error');
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return new SttError('not-allowed', msg);
  }
  if (name === 'NotFoundError' || name === 'NotReadableError' || name === 'DevicesNotFoundError') {
    return new SttError('audio-capture', msg);
  }
  return new SttError('generic', msg);
}

/**
 * Live microphone STT provider backed by `/api/stt-file` (Sarvam AI saaras:v4,
 * Groq Whisper, OpenAI Whisper, or Wispr Flow). Captures mic audio cleanly,
 * auto-stops after post-speech silence (or tap), and sends speech to the server.
 */
export class CloudSttProvider implements SttProvider {
  readonly name: string;
  private activeRecorder: MediaRecorder | null = null;
  private activeStream: MediaStream | null = null;
  private aborted = false;
  private cleanupFn: (() => void) | null = null;
  private readonly require16kHzWav: boolean;
  private readonly warmupOnStart: boolean;
  private readonly getDictionaryContext?: () => Promise<string[]>;

  constructor(options?: CloudSttOptions) {
    this.name = options?.providerName ?? 'cloud-stt';
    this.require16kHzWav = Boolean(options?.require16kHzWav);
    this.warmupOnStart = Boolean(options?.warmupOnStart);
    this.getDictionaryContext = options?.getDictionaryContext;
  }

  isSupported(): boolean {
    return (
      typeof window !== 'undefined' &&
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices?.getUserMedia) &&
      typeof MediaRecorder !== 'undefined'
    );
  }

  start(options: SttOptions): Promise<SttResult> {
    if (!this.isSupported()) {
      return Promise.reject(
        new SttError('not-supported', 'Microphone recording is not supported in this browser')
      );
    }
    if (typeof window !== 'undefined' && !window.isSecureContext) {
      return Promise.reject(
        new SttError(
          'insecure-context',
          'Microphone requires http://localhost:3000 or HTTPS (not a raw network IP over HTTP).'
        )
      );
    }

    this.abort();
    this.aborted = false;

    if (this.warmupOnStart) {
      fetch('/api/stt-file', { method: 'GET' }).catch(() => undefined);
    }

    const postSpeechSilenceMs =
      options.silenceTimeoutMs ?? (options.keepListening ? 2500 : 1600);
    const maxMs = options.maxDurationMs ?? (options.keepListening ? 30_000 : 14_000);

    return new Promise((resolve, reject) => {
      let settled = false;
      let vadTimer: ReturnType<typeof setInterval> | null = null;
      let maxTimer: ReturnType<typeof setTimeout> | null = null;
      let audioCtx: AudioContext | null = null;

      const teardown = () => {
        if (vadTimer) clearInterval(vadTimer);
        if (maxTimer) clearTimeout(maxTimer);
        vadTimer = null;
        maxTimer = null;
        if (audioCtx) {
          audioCtx.close().catch(() => undefined);
          audioCtx = null;
        }
        if (this.activeStream) {
          this.activeStream.getTracks().forEach((tr) => tr.stop());
          this.activeStream = null;
        }
        this.activeRecorder = null;
        this.cleanupFn = null;
      };

      this.cleanupFn = teardown;

      navigator.mediaDevices
        .getUserMedia({ audio: true })
        .then((stream) => {
          if (this.aborted) {
            stream.getTracks().forEach((tr) => tr.stop());
            if (!settled) {
              settled = true;
              resolve({ transcript: '', confidence: 0, alternatives: [], lang: options.lang });
            }
            return;
          }

          this.activeStream = stream;
          const recorder = new MediaRecorder(stream);
          this.activeRecorder = recorder;
          const chunks: BlobPart[] = [];

          recorder.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) chunks.push(ev.data);
          };

          recorder.onerror = () => {
            teardown();
            if (!settled) {
              settled = true;
              reject(new SttError('audio-capture', 'Audio recording failed'));
            }
          };

          recorder.onstop = async () => {
            const wasAborted = this.aborted;
            const recordedBlob = new Blob(chunks, {
              type: recorder.mimeType || 'audio/webm',
            });
            teardown();

            if (wasAborted || recordedBlob.size === 0) {
              if (!settled) {
                settled = true;
                resolve({ transcript: '', confidence: 0, alternatives: [], lang: options.lang });
              }
              return;
            }

            try {
              const dictionaryContext = this.getDictionaryContext
                ? await this.getDictionaryContext()
                : [];
              const res = await transcribeAudioBlob({
                audio: recordedBlob,
                lang: options.lang,
                dictionaryContext,
                require16kHzWav: this.require16kHzWav,
              });
              const transcript = res.transcript.trim();
              if (!settled) {
                settled = true;
                resolve({
                  transcript,
                  confidence: transcript ? res.confidence : 0,
                  alternatives: transcript
                    ? [{ transcript, confidence: res.confidence }]
                    : [],
                  lang: options.lang,
                  detectedLanguage: res.detectedLanguage,
                });
              }
            } catch (err) {
              if (!settled) {
                settled = true;
                const isTransportError = err instanceof TypeError;
                const msg = err instanceof Error ? err.message : 'Cloud STT transcription failed';
                reject(new SttError(isTransportError ? 'network' : 'stt-service', msg));
              }
            }
          };

          // Monitor microphone energy for waveform feedback & post-speech silence auto-stop
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
          if (AudioCtx) {
            try {
              audioCtx = new AudioCtx();
              const source = audioCtx.createMediaStreamSource(stream);
              const analyser = audioCtx.createAnalyser();
              analyser.fftSize = 512;
              source.connect(analyser);
              const data = new Uint8Array(analyser.fftSize);
              let heardSpeech = false;
              let silentSince: number | null = null;

              vadTimer = setInterval(() => {
                if (recorder.state !== 'recording') return;
                analyser.getByteTimeDomainData(data);
                let sumSq = 0;
                for (let i = 0; i < data.length; i++) {
                  const norm = (data[i] - 128) / 128;
                  sumSq += norm * norm;
                }
                const rms = Math.sqrt(sumSq / data.length);
                options.onAudioLevel?.(Math.min(1, rms * 4));

                if (rms > 0.022) {
                  heardSpeech = true;
                  silentSince = null;
                } else if (heardSpeech) {
                  const now = Date.now();
                  if (silentSince === null) silentSince = now;
                  if (now - silentSince >= postSpeechSilenceMs) {
                    this.stop();
                  }
                }
              }, 80);
            } catch {
              // AudioContext RMS analysis is optional; manual stop & maxDurationMs remain active.
            }
          }

          maxTimer = setTimeout(() => {
            this.stop();
          }, maxMs);

          recorder.start(250);
        })
        .catch((err) => {
          teardown();
          if (!settled) {
            settled = true;
            reject(mapMicError(err));
          }
        });
    });
  }

  stop(): void {
    if (this.activeRecorder && this.activeRecorder.state === 'recording') {
      try {
        this.activeRecorder.stop();
      } catch {
        this.cleanupFn?.();
      }
    }
  }

  abort(): void {
    this.aborted = true;
    if (this.activeRecorder && this.activeRecorder.state !== 'inactive') {
      try {
        this.activeRecorder.stop();
      } catch {
        // ignore
      }
    }
    this.cleanupFn?.();
  }

  async transcribeFile(file: Blob, lang: Lang): Promise<SttResult> {
    const dictionaryContext = this.getDictionaryContext
      ? await this.getDictionaryContext()
      : [];
    const res = await transcribeAudioBlob({
      audio: file,
      lang,
      dictionaryContext,
      require16kHzWav: this.require16kHzWav,
    });
    const transcript = res.transcript.trim();
    return {
      transcript,
      confidence: transcript ? res.confidence : 0,
      alternatives: transcript ? [{ transcript, confidence: res.confidence }] : [],
      lang,
      detectedLanguage: res.detectedLanguage,
    };
  }
}
