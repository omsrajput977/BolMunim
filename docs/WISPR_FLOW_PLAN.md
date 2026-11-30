# Wispr Flow Voice Integration Plan

Status: **Completed**

This document outlines the architecture and implementation plan to connect **Wispr Flow Voice Interface API** (`platform-api.wisprflow.ai`) to BolMunim's live counter mic, offline queued audio sync, and voice-note upload workflows while keeping Browser Web Speech API as a zero-key fallback and keeping the Home route JS bundle `<= 200 KB`.

---

## 1. Requirements & API Contract

- **Wispr Flow REST Endpoints:**
  - **Warmup:** `GET https://platform-api.wisprflow.ai/api/v1/dash/warmup_dash` (`Authorization: Bearer <apiKey>`) triggered when a voice session opens to eliminate cold-start latency.
  - **Transcription:** `POST https://platform-api.wisprflow.ai/api/v1/dash/api` (`Authorization: Bearer <apiKey>`, `Content-Type: application/json`)
    - `audio`: Base64-encoded **16 kHz mono 16-bit PCM WAV**
    - `language`: ISO 639-1 hints (e.g., `['hi', 'en']`, `['ta', 'en']`, `['kn', 'en']`, `['mr', 'en']`, or `['en']` to preserve Hinglish/Tanglish grocery & product names)
    - `context`: `{ app: { type: 'other', name: 'BolMunim' }, dictionary_context: string[] }` populated with active shop customer and catalogue item names from Dexie (`Sharma ji`, `Surf Excel`, `Toor Dal`, etc.)
- **Environment Configuration (`.env.example` / `/api/health`):**
  - `STT_FILE_PROVIDER=wisprflow`
  - `STT_FILE_API_KEY=<wispr-flow-api-key>`
  - Optional override: `WISPR_FLOW_API_URL` (defaults to `https://platform-api.wisprflow.ai/api/v1/dash/api`)

---

## 2. Implementation Architecture

### Step 1 — 16 kHz Mono PCM WAV Encoder (`src/voice/wavEncoder.ts`)
- Implement pure `pcmFloat32ToInt16` and `encodePcm16ToWav(samples, sampleRate)` generating a standard 44-byte RIFF/WAVE header (`16000 Hz`, 1 channel, 16-bit signed PCM).
- Implement `blobTo16kHzWav(blob)` using browser Web Audio (`AudioContext` + `OfflineAudioContext` at `16000 Hz`) to convert recorded `MediaRecorder` (`audio/webm`) chunks or uploaded files (`mp3`/`m4a`/`ogg`/`wav`) cleanly to 16 kHz mono WAV without external dependencies.
- Export lightweight `blobToBase64(blob)` and `isWavBuffer(bytes)` helpers.

### Step 2 — Server Proxy & Warmup (`src/voice/wisprFlowServer.ts`, `app/api/stt-file/route.ts`)
- Add `transcribeWithWisprFlow(...)` and `warmupWisprFlow(...)` in `src/voice/wisprFlowServer.ts`, sanitizing `dictionary_context` (max 100 unique terms, 64 chars each) and mapping BolMunim `Lang` to Wispr Flow `language` arrays cleanly.
- Extend `app/api/stt-file/route.ts`:
  - Add `GET` handler for session warmup (`GET /api/stt-file`).
  - Add rate limiting (`createRateLimiter`) on both `GET` and `POST`.
  - Parse optional `dictionaryContext` JSON array field via Zod.
  - Handle `provider === 'wisprflow'` alongside existing `sarvam`, `groq`, and OpenAI `whisper` branches, validating WAV RIFF header before base64 upload.

### Step 3 — Live Mic `WisprFlowSttProvider` & Shared Upload Helper (`src/voice/wisprFlowStt.ts`, `src/voice/audioUpload.ts`)
- Create `WisprFlowSttProvider` implementing `SttProvider`:
  - Triggers non-blocking `/api/stt-file` warmup as mic opens.
  - Captures mic audio with `MediaRecorder` + Web Audio `AnalyserNode` (`onAudioLevel` telemetry, max-duration cap, and smart silence auto-stop once speech energy is detected).
  - Transcodes captured audio to 16 kHz mono WAV via `blobTo16kHzWav` and posts along with live shop `dictionaryContext` (`db.customers` + `db.items`) via shared `transcribeAudioBlob`.
  - Maps browser/API errors cleanly to standard `SttError` codes (`insecure-context`, `not-supported`, `not-allowed`, `audio-capture`, `no-speech`, `network`).

### Step 4 — Lazy Integration in `VoiceContext`, Settings UI, Audio Uploads & Public Order Mic
- Add `voiceSttEngine?: 'auto' | 'browser' | 'wisprflow'` to `ShopSettings` (`src/db/types.ts`).
- Update `src/ui/VoiceContext.tsx`:
  - Fetch `/api/health` capabilities and select `WisprFlowSttProvider` dynamically (`await import('@/voice/wisprFlowStt')` so Home `/` JS stays `<= 200 KB`) when `voiceSttEngine === 'wisprflow'` or (`voiceSttEngine !== 'browser'` and `health.sttFile && health.sttFileProvider === 'wisprflow'`).
  - Pass shop `dictionaryContext` and convert offline queued audio (`processQueuedOfflineVoices`) cleanly through shared `transcribeAudioBlob`.
- Update `app/(shell)/order/page.tsx` (`handleUploadAudio`) and `app/order/[slug]/page.tsx` (`handleMic`) to reuse the shared helper cleanly.
- Update `app/(shell)/settings/page.tsx` and `src/i18n/{en,hi,ta,kn,mr}.json` to expose the **Voice input (`STT`)** engine setting (`Auto`, `Wispr Flow`, `Browser mic`) with clear setup status feedback.

---

## 3. Verification Plan

1. Add unit tests in `tests/unit/wispr-flow.test.ts` validating:
   - RIFF/WAVE 16 kHz mono PCM header & sample encoding.
   - Wispr Flow API request format (`Authorization`, Base64 `audio`, `language`, `context.app`, `context.dictionary_context`), warmup `GET /api/stt-file`, empty/bad file validation (`400`), missing key (`503`), and upstream error propagation (`502`).
2. Run `npm run check` (`tsc --noEmit`, `eslint . --max-warnings 0`, `vitest run` including `i18n-coverage.test.ts`).
3. Run `npm run build` and verify Home `/` First Load JS remains `<= 200 KB`.
4. Run full production Playwright E2E suite (`E2E_PORT=3109 E2E_PROD=1 npx playwright test`).
