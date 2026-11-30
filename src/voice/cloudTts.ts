import type { TtsOptions, TtsProvider } from './types';
import { formatSpeechText, WebSpeechTtsProvider } from './webSpeechTts';

// 1-sample silent PCM WAV data URL used strictly to unlock HTMLAudioElement inside user gestures.
const SILENT_WAV_DATA_URL =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

/**
 * Cloud TTS provider (Sarvam Bulbul via /api/tts) with seamless fallback to
 * browser Web Speech synthesis when offline, disabled, or blocked.
 */
export class CloudTtsProvider implements TtsProvider {
  readonly name = 'cloud-tts';
  private readonly fallback: WebSpeechTtsProvider;
  private cloudEnabled = false;
  private audioEl: HTMLAudioElement | null = null;
  private activeObjectUrl: string | null = null;
  private abortController: AbortController | null = null;
  private speechSeq = 0;
  private stopActivePlayback: (() => void) | null = null;

  constructor(fallback = new WebSpeechTtsProvider()) {
    this.fallback = fallback;
  }

  setCloudEnabled(enabled: boolean): void {
    this.cloudEnabled = enabled;
  }

  isCloudEnabled(): boolean {
    return this.cloudEnabled;
  }

  isSupported(): boolean {
    return typeof window !== 'undefined' && (typeof Audio !== 'undefined' || this.fallback.isSupported());
  }

  /** Call synchronously inside mic/button tap handlers so async playback stays unlocked. */
  unlock(): void {
    this.fallback.unlock();
    if (typeof window === 'undefined' || typeof Audio === 'undefined') return;
    try {
      if (!this.audioEl) {
        this.audioEl = new Audio();
      }
      if (this.audioEl.paused && !this.audioEl.currentSrc) {
        const prevMuted = this.audioEl.muted;
        this.audioEl.muted = true;
        this.audioEl.src = SILENT_WAV_DATA_URL;
        const p = this.audioEl.play();
        if (p && typeof p.then === 'function') {
          p.then(() => {
            if (this.audioEl && this.audioEl.src === SILENT_WAV_DATA_URL) {
              this.audioEl.pause();
              this.audioEl.muted = prevMuted;
            }
          }).catch(() => {
            if (this.audioEl) this.audioEl.muted = prevMuted;
          });
        } else {
          this.audioEl.muted = prevMuted;
        }
      }
    } catch {
      // ignore
    }
  }

  async speak(text: string, options: TtsOptions): Promise<void> {
    const cleanText = formatSpeechText(text.trim(), options.lang);
    if (!cleanText) return;

    const seq = ++this.speechSeq;
    this.haltPlayback();

    const online = typeof navigator === 'undefined' || navigator.onLine;
    if (!this.cloudEnabled || !online || typeof Audio === 'undefined') {
      await this.fallback.speak(cleanText, options);
      return;
    }

    const controller = new AbortController();
    this.abortController = controller;

    try {
      const res = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          text: cleanText,
          lang: options.lang,
          rate: options.rate,
        }),
      });
      if (seq !== this.speechSeq) return;
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        data?: { audioBase64?: string; mimeType?: string };
      } | null;

      if (!res.ok || !json?.ok || !json.data?.audioBase64) {
        if (seq === this.speechSeq) {
          await this.fallback.speak(cleanText, options);
        }
        return;
      }

      const blob = base64ToBlob(json.data.audioBase64, json.data.mimeType || 'audio/mpeg');
      const played = await this.playBlob(blob, seq, options);
      if (!played && seq === this.speechSeq) {
        await this.fallback.speak(cleanText, options);
      }
    } catch {
      if (seq === this.speechSeq) {
        await this.fallback.speak(cleanText, options);
      }
    } finally {
      if (this.abortController === controller) {
        this.abortController = null;
      }
    }
  }

  private playBlob(blob: Blob, seq: number, options: TtsOptions): Promise<boolean> {
    if (typeof URL === 'undefined' || typeof Audio === 'undefined') {
      return Promise.resolve(false);
    }

    return new Promise((resolve) => {
      if (seq !== this.speechSeq) {
        resolve(true);
        return;
      }
      const url = URL.createObjectURL(blob);
      this.activeObjectUrl = url;
      const audio = this.audioEl ?? new Audio();
      this.audioEl = audio;
      audio.muted = false;
      audio.src = url;

      let settled = false;
      const safetyTimer = setTimeout(() => finish(true), 30_000);

      const cleanup = () => {
        clearTimeout(safetyTimer);
        audio.onplaying = null;
        audio.onended = null;
        audio.onerror = null;
        if (this.activeObjectUrl === url) {
          URL.revokeObjectURL(url);
          this.activeObjectUrl = null;
        }
        if (this.stopActivePlayback === forceStop) {
          this.stopActivePlayback = null;
        }
      };

      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (ok) options.onEnd?.();
        resolve(ok);
      };

      const forceStop = () => {
        try {
          audio.pause();
          audio.currentTime = 0;
        } catch {
          // ignore
        }
        finish(true);
      };
      this.stopActivePlayback = forceStop;

      audio.onplaying = () => options.onStart?.();
      audio.onended = () => finish(true);
      audio.onerror = () => finish(false);

      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => finish(false));
      }
    });
  }

  private haltPlayback(): void {
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    this.stopActivePlayback?.();
    if (this.activeObjectUrl) {
      URL.revokeObjectURL(this.activeObjectUrl);
      this.activeObjectUrl = null;
    }
    this.fallback.stop();
  }

  stop(): void {
    this.speechSeq++;
    this.haltPlayback();
  }
}
