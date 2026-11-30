import type { Lang } from '@/db/types';
import { getSpeechLocale } from '@/i18n';
import type { SttOptions, SttProvider, SttResult } from './types';

interface BrowserSpeechRecognitionAlternative {
  transcript: string;
  confidence: number;
}

interface BrowserSpeechRecognitionResult {
  isFinal: boolean;
  length: number;
  [index: number]: BrowserSpeechRecognitionAlternative;
}

interface BrowserSpeechRecognitionEvent {
  results: {
    length: number;
    [index: number]: BrowserSpeechRecognitionResult;
  };
}

interface BrowserSpeechRecognition extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onstart: (() => void) | null;
  onspeechstart: (() => void) | null;
  onresult: ((ev: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((ev: { error?: string; message?: string }) => void) | null;
  onend: (() => void) | null;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

export class SttError extends Error {
  readonly code: string;
  constructor(code: string, message?: string) {
    super(message || code);
    this.code = code;
  }
}

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export class WebSpeechSttProvider implements SttProvider {
  readonly name = 'web-speech';
  private activeRecognition: BrowserSpeechRecognition | null = null;
  private silenceTimer: ReturnType<typeof setTimeout> | null = null;
  private maxTimer: ReturnType<typeof setTimeout> | null = null;

  isSupported(): boolean {
    return getSpeechRecognitionCtor() !== null;
  }

  start(options: SttOptions): Promise<SttResult> {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      return Promise.reject(
        new SttError('not-supported', 'Web Speech API is not supported in this browser')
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

    return new Promise((resolve, reject) => {
      const recognition = new Ctor();
      this.activeRecognition = recognition;
      recognition.lang = getSpeechLocale(options.lang);
      // Always continuous: in single-shot mode Chrome ends at the first short
      // pause, so "Sharma ji ke... 350 udhaar" was cut after "Sharma ji ke"
      // and the half sentence was acted on. Our own post-speech silence timer
      // decides when the owner has finished instead.
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 3;

      // Silence timer ONLY begins after speech results start arriving (never before user speaks)
      const postSpeechSilenceMs =
        options.silenceTimeoutMs ?? (options.keepListening ? 2500 : 1800);
      const maxMs = options.maxDurationMs ?? (options.keepListening ? 30000 : 14000);

      let latestFinal = '';
      let latestInterim = '';
      let latestConfidence = 0.85;
      let latestAlts: { transcript: string; confidence: number }[] = [];
      let settled = false;

      const clearTimers = () => {
        if (this.silenceTimer) clearTimeout(this.silenceTimer);
        if (this.maxTimer) clearTimeout(this.maxTimer);
        this.silenceTimer = null;
        this.maxTimer = null;
      };

      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimers();
        this.activeRecognition = null;
        const bestTranscript = (latestFinal || latestInterim).trim();
        resolve({
          transcript: bestTranscript,
          confidence: bestTranscript ? latestConfidence : 0,
          alternatives:
            latestAlts.length > 0
              ? latestAlts
              : bestTranscript
                ? [{ transcript: bestTranscript, confidence: latestConfidence }]
                : [],
          lang: options.lang,
        });
      };

      const resetPostSpeechSilenceTimer = () => {
        if (this.silenceTimer) clearTimeout(this.silenceTimer);
        this.silenceTimer = setTimeout(() => {
          try {
            recognition.stop();
          } catch {
            finish();
          }
        }, postSpeechSilenceMs);
      };

      this.maxTimer = setTimeout(() => {
        try {
          recognition.stop();
        } catch {
          finish();
        }
      }, maxMs);

      recognition.onresult = (event) => {
        let interim = '';
        let finalJoined = '';
        const alts: { transcript: string; confidence: number }[] = [];

        for (let i = 0; i < event.results.length; i++) {
          const res = event.results[i];
          const primary = res[0];
          if (res.isFinal) {
            finalJoined += ` ${primary.transcript}`;
            latestConfidence = primary.confidence || 0.88;
            for (let a = 0; a < Math.min(3, res.length); a++) {
              alts.push({
                transcript: res[a].transcript.trim(),
                confidence: res[a].confidence || 0.8,
              });
            }
          } else {
            interim += ` ${primary.transcript}`;
          }
        }

        if (finalJoined.trim()) {
          latestFinal = finalJoined.trim();
          // Alternatives are per segment; they only describe the whole
          // utterance when it arrived as one segment.
          const finalCount = Array.from({ length: event.results.length }, (_, i) => event.results[i]).filter(
            (r) => r.isFinal
          ).length;
          latestAlts = finalCount === 1 ? alts : [{ transcript: latestFinal, confidence: latestConfidence }];
        }
        latestInterim = `${finalJoined} ${interim}`.trim();
        options.onInterim?.(latestInterim);

        if (latestInterim) {
          resetPostSpeechSilenceTimer();
        }
      };

      recognition.onerror = (ev) => {
        if (settled) return;
        const code = ev.error || 'stt-error';
        if (code === 'no-speech' && (latestFinal || latestInterim).trim()) {
          finish();
          return;
        }
        if (code === 'aborted' && (latestFinal || latestInterim).trim()) {
          finish();
          return;
        }
        settled = true;
        clearTimers();
        this.activeRecognition = null;
        reject(new SttError(code, ev.message || code));
      };

      recognition.onend = () => {
        finish();
      };

      try {
        recognition.start();
      } catch (err) {
        settled = true;
        clearTimers();
        this.activeRecognition = null;
        reject(
          new SttError(
            'start-failed',
            err instanceof Error ? err.message : 'Failed to start STT'
          )
        );
      }
    });
  }

  stop(): void {
    if (this.activeRecognition) {
      try {
        this.activeRecognition.stop();
      } catch {
        // ignore
      }
    }
  }

  abort(): void {
    if (this.silenceTimer) clearTimeout(this.silenceTimer);
    if (this.maxTimer) clearTimeout(this.maxTimer);
    this.silenceTimer = null;
    this.maxTimer = null;
    if (this.activeRecognition) {
      try {
        this.activeRecognition.abort();
      } catch {
        // ignore
      }
      this.activeRecognition = null;
    }
  }

  async transcribeFile(file: Blob, lang: Lang): Promise<SttResult> {
    const formData = new FormData();
    formData.append('audio', file);
    formData.append('lang', lang);

    const res = await fetch('/api/stt-file', {
      method: 'POST',
      body: formData,
    });
    const json = (await res.json()) as {
      ok: boolean;
      data?: { transcript: string; confidence: number };
      error?: string;
    };
    if (!json.ok || !json.data) {
      throw new Error(json.error || 'Failed to transcribe audio file');
    }
    return {
      transcript: json.data.transcript,
      confidence: json.data.confidence,
      alternatives: [{ transcript: json.data.transcript, confidence: json.data.confidence }],
      lang,
    };
  }
}
