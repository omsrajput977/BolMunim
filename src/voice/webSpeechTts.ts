import { getSpeechLocale } from '@/i18n';
import type { TtsOptions, TtsProvider } from './types';

export class WebSpeechTtsProvider implements TtsProvider {
  readonly name = 'web-speech-tts';

  isSupported(): boolean {
    return typeof window !== 'undefined' && 'speechSynthesis' in window;
  }

  speak(text: string, options: TtsOptions): Promise<void> {
    if (!this.isSupported() || !text.trim()) {
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(text);
        const locale = getSpeechLocale(options.lang);
        utter.lang = locale;
        utter.rate = options.rate ?? 0.9;

        const voices = window.speechSynthesis.getVoices();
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
          options.onEnd?.();
          resolve();
        };

        utter.onstart = () => options.onStart?.();
        utter.onend = finish;
        utter.onerror = finish;

        // Safety timeout in headless browsers where speechSynthesis doesn't emit onend
        setTimeout(finish, Math.max(1500, Math.min(8000, text.length * 90)));
        window.speechSynthesis.speak(utter);
      } catch {
        resolve();
      }
    });
  }

  stop(): void {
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
