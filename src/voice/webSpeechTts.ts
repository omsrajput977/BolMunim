import type { Lang } from '@/db/types';
import { getSpeechLocale } from '@/i18n';
import type { TtsOptions, TtsProvider } from './types';

/** Converts currency symbol ₹ into spoken words so TTS engines pronounce amounts naturally. */
export function formatSpeechText(text: string, lang: Lang): string {
  const unitWord = lang === 'hi' || lang === 'mr' ? 'रुपये' : 'Rs.';
  if (lang === 'hi' || lang === 'mr') {
    return text.replace(/₹\s*([\d,]+(?:\.\d+)?)/g, `$1 ${unitWord}`).replace(/₹/g, unitWord);
  }
  return text.replace(/₹\s*/g, `${unitWord} `);
}

export class WebSpeechTtsProvider implements TtsProvider {
  readonly name = 'web-speech-tts';
  private pendingStartTimer: ReturnType<typeof setTimeout> | null = null;
  private safetyTimer: ReturnType<typeof setTimeout> | null = null;
  private finishActive: (() => void) | null = null;

  isSupported(): boolean {
    return typeof window !== 'undefined' && 'speechSynthesis' in window;
  }

  /** Primes browser voice list / resumes paused speech queue inside a user tap gesture. */
  unlock(): void {
    if (!this.isSupported()) return;
    try {
      window.speechSynthesis.getVoices();
      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }
    } catch {
      // ignore
    }
  }

  speak(text: string, options: TtsOptions): Promise<void> {
    const cleanText = formatSpeechText(text.trim(), options.lang);
    if (!this.isSupported() || !cleanText) {
      return Promise.resolve();
    }

    this.stop();

    return new Promise((resolve) => {
      try {
        const synth = window.speechSynthesis;
        const wasBusy = synth.speaking || synth.pending;
        if (wasBusy) {
          synth.cancel();
        }
        if (synth.paused) {
          synth.resume();
        }

        const utter = new SpeechSynthesisUtterance(cleanText);
        const locale = getSpeechLocale(options.lang);
        utter.lang = locale;
        utter.rate = options.rate ?? 0.9;

        const voices = synth.getVoices();
        const exact = voices.find((v) => v.lang.toLowerCase() === locale.toLowerCase());
        const prefix = voices.find((v) =>
          v.lang.toLowerCase().startsWith(options.lang.toLowerCase())
        );
        if (exact ?? prefix) {
          utter.voice = exact ?? prefix ?? null;
        }

        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          if (this.pendingStartTimer) {
            clearTimeout(this.pendingStartTimer);
            this.pendingStartTimer = null;
          }
          if (this.safetyTimer) {
            clearTimeout(this.safetyTimer);
            this.safetyTimer = null;
          }
          if (this.finishActive === finish) {
            this.finishActive = null;
          }
          options.onEnd?.();
          resolve();
        };
        this.finishActive = finish;

        utter.onstart = () => options.onStart?.();
        utter.onend = finish;
        utter.onerror = finish;

        // Safety timeout in headless browsers where speechSynthesis doesn't emit onend
        this.safetyTimer = setTimeout(
          finish,
          Math.max(1500, Math.min(12_000, cleanText.length * 100))
        );

        const startSpeak = () => {
          if (done) return;
          try {
            if (synth.paused) synth.resume();
            synth.speak(utter);
          } catch {
            finish();
          }
        };

        // Chrome/WebKit often drops an utterance queued synchronously right after cancel()
        if (wasBusy) {
          this.pendingStartTimer = setTimeout(startSpeak, 35);
        } else {
          startSpeak();
        }
      } catch {
        resolve();
      }
    });
  }

  stop(): void {
    if (this.pendingStartTimer) {
      clearTimeout(this.pendingStartTimer);
      this.pendingStartTimer = null;
    }
    if (this.safetyTimer) {
      clearTimeout(this.safetyTimer);
      this.safetyTimer = null;
    }
    const finish = this.finishActive;
    this.finishActive = null;
    finish?.();
    if (this.isSupported()) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
  }
}

export function playSuccessChime(): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(587.33, ctx.currentTime); // D5
    osc.frequency.setValueAtTime(880, ctx.currentTime + 0.08); // A5
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.22);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.22);
    setTimeout(() => {
      ctx.close().catch(() => undefined);
    }, 300);
  } catch {
    // ignore audio block
  }

  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate(30);
    } catch {
      // ignore
    }
  }
}
