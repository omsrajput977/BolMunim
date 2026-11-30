# Sarvam AI Voice Integration Plan (Live Mic & Audio Notes)

Status: **Completed**

Since Wispr Flow API keys are unavailable right now and a **Sarvam AI** API key is available, this plan switches BolMunim's active cloud voice pipeline to **Sarvam AI (`saaras:v4`, `codemix` mode)** across live counter dictation, customer `/order/[slug]` voice input, uploaded voice notes, and offline audio replay.

---

## 1. Environment Setup (Where to Place the Key)

Place the Sarvam API key in `/Users/omrajput/desktop/projects/bolmunim/.env` (and in deployment server environment variables):

```env
STT_FILE_PROVIDER=sarvam
STT_FILE_API_KEY=<your-sarvam-api-key>
# Optional overrides (defaults shown):
STT_FILE_MODEL=saaras:v4
STT_FILE_MODE=codemix
```

- `STT_FILE_API_KEY` stays strictly server-side inside [`app/api/stt-file/route.ts`](file:///Users/omrajput/desktop/projects/bolmunim/app/api/stt-file/route.ts) (never exposed in client JS or `NEXT_PUBLIC_*`).
- [`app/api/health/route.ts`](file:///Users/omrajput/desktop/projects/bolmunim/app/api/health/route.ts) reports `sttFile: true, sttFileProvider: 'sarvam'`, surfacing connected status badges in Settings.

---

## 2. Changes Required

1. **Upgrade Sarvam REST Handler (`app/api/stt-file/route.ts`):**
   - Replace deprecated `saarika:v2` with `saaras:v4` (overridable via `STT_FILE_MODEL`), using `mode=codemix` (`STT_FILE_MODE`, applied on `saaras` models) so Hinglish/Tanglish grocery speech preserves English brand/item names (`Surf Excel`, `UPI`) alongside Indian numerals/terms.
   - Preserve uploaded audio filenames/extensions cleanly (`voice.wav`, `voice.webm`, `voice.mp3`, `voice.m4a`) via MIME type detection.
   - Return `confidence` (`language_probability` fallback `0.9`) and `detectedLanguage` (`language_code`).
   - Keep `wisprflow`, `groq`, and `whisper` branches intact for portability.

2. **Generalize Live Mic Provider (`src/voice/cloudStt.ts`):**
   - Replace Wispr-only live mic gating with `CloudSttProvider`, supporting **Sarvam** (`audio/webm` native upload, no client WAV resampling needed, zero unnecessary warmup call) as well as Groq, Whisper, and Wispr Flow.
   - Auto-select `CloudSttProvider` in `VoiceContext` and `/order/[slug]` whenever `voiceSttEngine === 'auto'` and `/api/health` reports `sttFile === true`.

3. **Settings UI, Locales & Tests (`app/(shell)/settings/page.tsx`, `src/i18n/*.json`, `tests/unit/wispr-flow.test.ts`, `tests/e2e/phase6-hardening.spec.ts`):**
   - Replace the Wispr-Flow-specific Settings button with `Cloud (Sarvam)` (`stt_cloud`) and guidance text (`stt_cloud_missing`) mentioning `STT_FILE_PROVIDER=sarvam` and `STT_FILE_API_KEY` across all 5 languages (`en`, `hi`, `ta`, `kn`, `mr`).
   - Add unit tests verifying Sarvam `saaras:v4` + `codemix` multipart payload (`api-subscription-key`, `language_code`, filename preservation, `language_probability`) alongside existing Groq/Wispr tests.
