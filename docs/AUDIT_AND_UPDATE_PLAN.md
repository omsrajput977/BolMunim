# BolMunim Post-Pull Audit & Update Plan

**Baseline commit audited:** `a91185b` (`main`, pulled after commits `f0022d0..a91185b` by `kartikeyajay2006`)  
**Date:** 29 November 2026

---

## 1. What Recent Pull (`f0022d0..a91185b`) Already Fixed & Improved

- **Security & Privacy (`5c1bf68`):** 256-bit device backup code (`sha256` vault partitioning), consent-gated `/api/sync/*` cursor paging, key-addressed public order inbox (`?to=<inboxId>` + `x-bolmunim-inbox-key`), catalogue re-pricing on owner import, and Supabase RLS migration (`supabase/migrations/0001_bolmunim_init.sql`) using `SUPABASE_SERVICE_ROLE_KEY`.
- **NLU & Multi-Intent (`98df17e`, `e30952c`):** Official `@anthropic-ai/sdk` structured output (`llmSchema.ts`, updated `prompts/parse.system.md`), `splitIntoClauses()` for safe multi-action splitting, and sequential confirmation queuing.
- **Morning Briefing & Localization (`2b12535`, `9d29c19`, `6ad80cc`):** `DAY_BRIEFING` (`"Aaj ka hisaab shuru"`), once-per-IST-day expiry/licence alerts, full 5-language localization (`hi`/`en`/`ta`/`kn`/`mr`), lazy locale loading keeping Home at 196 KB, supplier payments + owner-only guards replacing demo shortcuts.
- **CI, Docs & Animated Diagrams (`2bb7aef`, `6f1a97e`, `eff896e`, `a91185b`):** ESLint config + GitHub Actions CI, `IMPLEMENTATION_STATUS.md`, Decisions 21–30, synchronous WhatsApp `window.open` fix, live 360 px screenshots, and 6 animated README SVGs (`scripts/readme-art.mjs`).

---

## 2. Concrete Gaps Found & Changes to Implement Next

### Change 1: Editable Transcript, Inline Amount Fix & Confirmation Timer Pause
**Files:** `src/ui/VoiceContext.tsx`, `src/ui/VoiceOverlays.tsx`, `src/i18n/{en,hi,ta,kn,mr}.json`

1. **Pre-fill `"Type what I said"` with the last spoken transcript:**
   - Currently `debugText` opens empty (`useState('')`), forcing users to re-type the entire sentence if Web Speech mishears a word or rupee digit.
   - Track `lastTranscript` in `VoiceContext` and pre-fill the input when editing from `AWAITING_CONFIRM` or `ERROR`.
2. **Pause the 8-second confirmation timeout during editing:**
   - `scheduleAwaitTimeout` previously continued ticking even when `"Type what I said"` or an inline edit was opened, silently cancelling `pending` mid-edit.
   - Pause the timer when `debugOpen` or inline amount editing opens, and re-arm it if cancelled without submitting.
3. **One-tap inline rupee amount correction on `ConfirmSheet`:**
   - Add an inline **Edit ₹** toggle next to the displayed amount on `ConfirmSheet` (excluding `payment_exceeds` which already has amount action buttons). Submitting updates routes through the dialogue manager's `"nahi <amount>"` amendment flow so `readBackText`, `amountWords`, and `high_amount` risk checks stay enforced.
4. **Localize remaining hardcoded UI labels:**
   - Replace hardcoded `'Speak reply'` in `VoiceOverlays.tsx` and `'Kam hai'` / `'All stock'` in `app/(shell)/stock/page.tsx` with `t(lang, ...)` keys across all 5 languages (`i18n-coverage.test.ts` verified).

---

### Change 2: Real Chrome `hi-IN` Devanagari Loanwords & Natural Confirmations
**Files:** `src/nlu/normaliser.ts`, `src/nlu/unitMap.ts`, `src/nlu/ruleParser.ts`

- Google Chrome Web Speech (`hi-IN`) returns Devanagari spellings for everyday Indian grocery loanwords and currency terms that previously transliterated too literally (`रुपए` -> `rupae`, `पैकेट` -> `paiket`, `ऑर्डर` -> `ordar`, `स्टॉक` -> `stok`, `कैश` -> `kaish`, `यूपीआई` -> `yupiai`, `पेटीएम` -> `petiam`, `फोनपे` -> `phonpe`, `ओके` -> `oke`, `कैंसिल` -> `kainsil`, `बिल` -> `bil`, `लिटर` -> `litar`, etc.).
- Add deterministic Devanagari loanword canonicalization in `normaliser.ts`, unit aliases (`litar`, `paiket`) in `unitMap.ts`, and natural confirmation/cancellation phrases (`"haan ji"`, `"ji haan"`, `"bilkul sahi"`, `"kar dijiye"`, `"likh dijiye"`) in `ruleParser.ts`.

---

### Change 3: Free-Tier Parity for LLM (`/api/parse`) & Audio STT (`/api/stt-file`)
**Files:** `src/nlu/llmClient.ts`, `app/api/stt-file/route.ts`, `.env.example`, `README.md`

1. **Add `groq` support across both `/api/parse` and `/api/stt-file`:**
   - Groq offers a recurring free tier with OpenAI-compatible endpoints for both `whisper-large-v3-turbo` (`STT_FILE_PROVIDER=groq`) and `llama-3.3-70b-versatile` (`LLM_PROVIDER=groq`), giving BolMunim a permanent free audio-file transcription option alongside `sarvam` (finite signup credits) and paid OpenAI `whisper-1`.
2. **Modernize Gemini (`LLM_PROVIDER=gemini`) in `llmClient.ts`:**
   - Move API key from URL query parameter to `x-goog-api-key` header, update default model to `gemini-2.5-flash` (overridable via `LLM_MODEL`), and enforce structured JSON output cleanly.
3. **Update `.env.example` & `README.md` configuration docs** so free Gemini / Groq / Sarvam options are accurately documented.

---

### Change 4: Regression Tests & Full Verification
**Files:** `tests/unit/phase1-khata.test.ts`, `tests/unit/phase6-hardening.test.ts`, `tests/e2e/phase1-khata.spec.ts`

- Add unit tests for Devanagari loanword normalization + `"रुपए"` / `"पैकेट"` / `"ऑर्डर"` / `"हाँ जी"` parsing, `groq` + `gemini` request formatting in `ServerLlmProvider`, and `/api/stt-file` `groq` branch.
- Add E2E regression test verifying pre-filled `"Type what I said"`, inline amount edit on `ConfirmSheet`, and pause of the 8-second auto-cancel timer during editing.
- Verify `npm run check`, `npm run build`, and Playwright E2E tests (`E2E_PROD=1`).

---

## 3. Implementation Status

All four updates above are **implemented and verified** (`npm run check`: 12 unit test files / 43 tests; `npm run build`: Home route 197 KB; Playwright `E2E_PROD=1`: 12/12 E2E tests passing at 360 px).
