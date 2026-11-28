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
  onresult: ((ev: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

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
      return Promise.reject(new Error('Web Speech API is not supported in this browser'));
    }

    this.abort();

    return new Promise((resolve, reject) => {
      const recognition = new Ctor();
      this.activeRecognition = recognition;
      recognition.lang = getSpeechLocale(options.lang);
      recognition.continuous = Boolean(options.keepListening);
      recognition.interimResults = true;
      recognition.maxAlternatives = 3;

      const silenceMs = options.silenceTimeoutMs ?? (options.keepListening ? 2500 : 1200);
      const maxMs = options.maxDurationMs ?? (options.keepListening ? 30000 : 12000);

      let latestFinal = '';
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
        resolve({
          transcript: latestFinal.trim(),
          confidence: latestFinal.trim() ? latestConfidence : 0,
          alternatives: latestAlts,
          lang: options.lang,
        });
      };

      const resetSilenceTimer = () => {
        if (this.silenceTimer) clearTimeout(this.silenceTimer);
        this.silenceTimer = setTimeout(() => {
          try {
            recognition.stop();
          } catch {
            finish();
          }
        }, silenceMs);
      };

      this.maxTimer = setTimeout(() => {
        try {
          recognition.stop();
        } catch {
          finish();
        }
      }, maxMs);

      recognition.onresult = (event) => {
        resetSilenceTimer();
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
          latestAlts = alts;
        }
        options.onInterim?.((finalJoined + interim).trim());
      };

      recognition.onerror = (ev) => {
        if (settled) return;
        if (ev.error === 'no-speech' && latestFinal.trim()) {
          finish();
          return;
        }
        settled = true;
        clearTimers();
        this.activeRecognition = null;
        reject(new Error(ev.error || 'stt-error'));
      };

      recognition.onend = () => {
        finish();
      };

      try {
        recognition.start();
        resetSilenceTimer();
      } catch (err) {
        settled = true;
        clearTimers();
        this.activeRecognition = null;
        reject(err instanceof Error ? err : new Error('Failed to start STT'));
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
