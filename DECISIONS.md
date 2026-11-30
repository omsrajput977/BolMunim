# BolMunim Architectural Decisions Log

This document records implementation choices made where the specification allows options or requires explicit notes.

## Phase 0: Scaffold, Data Model, Fonts & Seed Engine

1. **Self-hosted fonts via Fontsource (`@fontsource/mukta`, `@fontsource/noto-sans-tamil`, `@fontsource/noto-sans-kannada`)**
   - Loaded weights `500` and `700` only, with `font-display: swap` and system font fallbacks, matching Sections 10.1 and 11.1 without requiring external runtime network requests to Google Fonts.

2. **Tailwind CSS v3 with CSS variable design tokens**
   - Used Tailwind CSS v3 mapped to CSS custom properties (`--bahi-red`, `--ink`, `--paper`, `--rule`, `--marigold`, `--ok`, `--warn`, `--bad`) to guarantee zero heavy UI dependencies and small bundle budgets.

3. **IndexedDB via Dexie + `fake-indexeddb` for unit tests**
   - All money values are stored strictly as integer **paise** (`amountPaise`, `costPaise`, `sellingPaise`, etc.).
   - `LedgerEntry` is strictly append-only; reversals create new entries with `reversalOf` and update the original row's `reversedBy` reference.
   - Added `updatedAt` timestamps on mutable non-ledger records where needed for last-write-wins sync conflict resolution (Section 10.2).

4. **Deterministic Seed Generator (`seed = 42`)**
   - Implemented a Mulberry32 deterministic PRNG seeded at `42` generating 45 days of data relative to "today" in `Asia/Kolkata`, ensuring customer balances, oldest unpaid ages, and trust badges (Red/Amber/Green) match Section 14.1 invariants on every seed.

5. **Translations (`ta.json`, `kn.json`, `mr.json`)**
   - // REVIEW: needs native speaker check — Tamil, Kannada, and Marathi UI strings, spoken reply templates, and Level 2 reminder templates are machine-drafted and flagged in each file's `_meta` field and here for native speaker verification before production rollout (Sections 10.1, 15.1, 15.2, 19).

6. **Festival Calendar (`src/data/festivals.json`)**
   - // TODO: Verify all festival dates against an official Hindu/Islamic/regional lunisolar calendar for the active year before relying on automated date triggers (Section 9.5 H9, Section 19).

## Phase 1: Voice Pipeline, Normaliser, Resolver & Bol-Khata

7. **Devanagari-to-Roman Phonetic Equivalence (`src/nlu/normaliser.ts`)**
   - Added a deterministic Devanagari transliterator + vowel/consonant phonetic key generator so live browser `SpeechRecognition` (`hi-IN`) transcripts in Devanagari (e.g. `"शर्मा जी के ३५० उधार"`) resolve identically through `RuleParser` and `EntityResolver` without requiring an LLM round-trip.

8. **Fuzzy Matching Blend (`src/nlu/resolver.ts`)**
   - Blended phonetic Jaro-Winkler (`0.55`), stripped raw Jaro-Winkler (`0.30`), and Levenshtein similarity (`0.15`) so phonetic variants like `"Sarma ji"` cleanly resolve to `"Sharma ji"` (>= 0.85) while close pairs (`"Sarda ji"` against `"Sharma ji"` and `"Sharda ji"`) stay within `0.1` and trigger disambiguation.

9. **Simulated Voice Input Inside Confirmation (`ConfirmSheet` & Header Long-Press)**
   - In addition to long-pressing the shop name and Settings > Developer, included a subtle `"Maine yeh bola"` link inside the confirmation bottom sheet (`z-[60]`) so mid-confirmation spoken corrections (`"nahi 300"`) can be exercised seamlessly on devices without a microphone and in E2E tests.

10. **Today's Seeded Entries Relative to `referenceDate` (`src/data/seed.ts`)**
    - Today's (`daysAgo === 0`) seeded sales are distributed strictly in the past between midnight IST and `referenceDate` so newly recorded voice entries always appear chronologically at the top of Today's ledger regardless of time of day.

## Phase 2: Bol-Vasooli (Collections, Trust Badges & Reminder Preview)

11. **Draft Replacement on Re-Run (`src/domain/vasooli.ts`)**
    - Re-generating reminder drafts deletes stale un-sent `DRAFT` rows while keeping `SENT_MARKED` and `SKIPPED` rows permanently, preventing duplicate preview cards while preserving weekly cap and Level 1/Level 2 tone history.

## Phase 3: Bol-Order (Voice Orders, Inbox, Public Link & QR Poster)

12. **Stock Reservation Without Double Deduction (`src/domain/order.ts`)**
    - Confirming an order records negative `ORDER` `StockMovement`s; settling a delivered order checks for existing `ORDER` reservations so stock is never deducted twice, and cancelling an order restores reserved stock via `RETURN` movements.

13. **Dual-Channel `LocalDemoInbox` (`src/db/inboxStore.ts` + `/api/inbox/[slug]`)**
    - Customer submissions on `/order/[slug]` broadcast immediately over `BroadcastChannel` + `localStorage` for instant zero-key demo sync AND post best-effort to `/api/inbox/[slug]` (with Zod validation, IP rate-limiting, size cap, and honeypot protection).

## Phase 4: Bol-Stock (Inventory, Expiry, Shrinkage, Suppliers & Schemes)

14. **Unknown Stock vs Zero Stock (`src/domain/stock.ts` & `src/domain/ledger.ts`)**
    - Items without any `StockMovement` report `stock = null` ("stock pata nahi") rather than `0`, ensuring un-initialized inventory never appears falsely empty or goes negative.

15. **Delivery Mismatch Detection (`src/domain/stock.ts`)**
    - Receiving fewer units than ordered against a `SENT` `SupplierOrder` records actual `PURCHASE` stock movements, appends the mismatch delta inside `order.receipts`, and transitions status to `PARTIALLY_RECEIVED` until fulfilled.

## Phase 5: Bol-Hisaab (Insights, Day Close, Reports & Financial Passport)

16. **Interactive & One-Shot Voice Day Close (`src/domain/hisaab.ts` & `src/dialogue/stateMachine.ts`)**
    - Supports both guided 2-step voice prompts (`"Aaj ka cash kitna hai?"` -> `"UPI kitna aaya?"`) and single-utterance Day Close (`"Din ka hisaab band karo cash 4200 UPI 6100"`), comparing against today's expected cash/UPI and flagging unverified UPI entries (`upiVerified: false`).

17. **Hand-Drawn SVG Charts (`app/(shell)/hisaab/page.tsx`)**
    - Peak hours (24-bar chart), 7-day trend line, and expense breakdown bars are rendered with pure inline SVG to stay well below the 200 KB gzipped bundle budget on low-end Android devices.

## Phase 6: Hardening, LLM/STT Routes, Offline Sync & Language Switching

18. **Server-Only LLM & Audio STT Routes (`app/api/parse`, `app/api/stt-file`)**
    - All API keys stay strictly server-side. `/api/parse` enforces Zod schema validation on both request and LLM response (retrying once before falling back to `RuleParser`) and strips everything except transcript, date, and top entity names. `/api/stt-file` processes audio in memory without storing files on disk.

19. **Opt-In Cloud Sync & Outbox Draining (`src/db/sync.ts`, `app/api/sync/*`)**
    - Local Dexie remains the source of truth. When online, `/api/sync/push` drains `SyncOutbox` idempotently (into Supabase if configured, or a local mirror otherwise), while remote `/api/sync/pull` merges are gated by the owner's explicit `cloudSyncConsent` toggle in Settings.

20. **Offline `PendingVoice` Safety (`src/ui/VoiceContext.tsx` & `src/ui/VoiceOverlays.tsx`)**
    - Queued offline audio processed after reconnect is placed in the **"Pending confirmation"** tray (`status: 'processed'`) and requires an explicit owner tap before entering the confirmation sheet—never auto-committing ledger entries.

## Phase 7: Security, correctness, localisation and production readiness

21. **Two actions in one sentence are confirmed one after another (`src/dialogue/stateMachine.ts`)**
    - Section 6.5 asks for one combined read-back. Each action can trigger its own risk check (credit warning, duplicate, high amount, payment above balance), and a single "haan" covering two entries could save one the owner never heard a warning for. The remaining intents wait in `queuedIntents`; after each save (or "nahi") the next is read back immediately, and "cancel" drops the rest. The clause splitter (`splitIntoClauses`) only breaks at "aur/and/phir" when the left side ends in a finished action, so item lists stay whole.

22. **Cloud backup is scoped by a device backup code (`src/db/sync.ts`, `app/api/sync/*`)**
    - Nothing is pushed until the owner opts in. Opting in creates a 256-bit backup code kept on the phone and queues a full snapshot. The server stores rows under `sha256(code)` and never sees or keeps the code, so pulling with a code returns only that shop's rows. There are no accounts: losing the code means the backup cannot be restored, which Settings says plainly.

23. **Public orders reach the owner through a key-addressed inbox (`app/api/inbox/[slug]`)**
    - Each owner device has a secret inbox key; links and QR posters carry only its public hash (`?to=`). Anyone can post an order to the hash, only the key holder can read it, and no device can claim a slug and lock out another. Imported orders are re-priced from the owner's own catalogue; client-sent prices, totals, statuses and customer ids are ignored.

24. **Supabase is server-only with the service-role key (`supabase/migrations/0001`)**
    - Row level security is on with no anon or authenticated grants, so a leaked anon key exposes nothing. The spec listed `SUPABASE_ANON_KEY`; it is replaced by `SUPABASE_SERVICE_ROLE_KEY`, read only in API routes.

25. **LLM parsing uses structured output (`src/nlu/anthropicParser.ts`, `src/nlu/llmSchema.ts`)**
    - The JSON schema mirrors RuleParser's slot keys so the dialogue manager reads both parsers the same way; Zod still validates. Default model `claude-opus-5-5` at low effort (short extraction on the speaking path); `LLM_MODEL` can choose a faster model. Refusals and truncation fall back to the rule parser. Only the transcript, date and entity names are sent.

26. **Morning briefing without delaying the first entry (`src/domain/briefing.ts`)**
    - "Aaj ka hisaab shuru" speaks dues, low stock, expiries within 2 days and licences due. The once-a-day urgent alert (S4, H10) is appended to the reply of the first finished turn instead of being spoken before listening, so the first entry of a busy morning is never held up. All dates are compared in IST.

27. **Festival dates are confirmed by the owner (`src/domain/festivals.ts`)**
    - Section 9.5 forbids guessing lunisolar dates. The owner enters each festival date once (stored in shop settings, so it backs up); only confirmed dates, or fixed provisional ones marked unconfirmed, drive the 14-day festival hints and messages.

28. **Only the active language is bundled (`src/i18n/index.ts`)**
    - Hindi ships in the main bundle; English, Tamil, Kannada and Marathi load on demand. The shell renders after the active language arrives, and code that renders a customer's language (reminders, statements, nudges) loads it first. `tests/unit/i18n-coverage.test.ts` keeps every language complete, so Hindi fallback only covers the moment of loading.

29. **Owner-facing documents stay in English**
    - The financial passport, GST summary and B2B invoice are read by banks and accountants, so their content stays in English while the screens around them follow the owner's language.

30. **Destructive actions need the shop name (`app/(shell)/settings/page.tsx`)**
    - "Delete all" and "Load demo data" (which replaces real records) need the shop name typed or dictated, then a tap: the spec's spoken-plus-tapped confirmation without relying on the global mic, which would route the words to the dialogue manager. Helpers cannot see export or delete.

31. **Pre-filled edit UX and paused 8s confirmation timer (`src/ui/VoiceContext.tsx`, `src/ui/VoiceOverlays.tsx`)**
    - Opening `"Type what I said"` from the confirmation sheet or an unclear-voice error pre-fills the last recognized transcript, and tapping **Edit ₹** lets the owner change the rupee amount through the same `"nahi <amount>"` amendment flow (re-evaluating risk rules and word readouts). Entering either edit mode pauses the 8-second auto-cancel timer until editing finishes.

32. **Devanagari loanword canonicalization & free-tier AI parity (`src/nlu/normaliser.ts`, `src/nlu/llmClient.ts`, `app/api/stt-file/route.ts`)**
    - Common Chrome `hi-IN` Devanagari spellings (`रुपए`, `पैकेट`, `ऑर्डर`, `स्टॉक`, `यूपीआई`, `कैंसिल`, `हाँ जी`) map cleanly to rule tokens before phonetic transliteration.
    - Alongside Anthropic's structured SDK path, Google Gemini (`x-goog-api-key`, `gemini-2.5-flash`) enforces `PARSE_RESULT_JSON_SCHEMA`, and Groq (`llama-3.3-70b-versatile` for `/api/parse`, `whisper-large-v3-turbo` for `/api/stt-file`) provides recurring free-tier parity without duplicating OpenAI-compatible clients.

33. **Safe vault restore, reactive inbox subscription, and IST/health consistency (`src/db/sync.ts`, `src/ui/VoiceContext.tsx`, `src/domain/briefing.ts`, `src/i18n/format.ts`)**
    - Restoring an existing vault uses `restoreFromVault`, pulling every page before replacing local `SYNC_TABLES` atomically and keeping a single `Shop` row instead of queueing onboarding dummy data into the vault.
    - `VoiceContext` observes `db.shops` reactively via `useLiveQuery` so public orders arrive immediately after onboarding without a browser reload, while `/api/inbox/[slug]` + `inboxStore` support free-text orders, regional unit aliases from `synonyms.units`, and visible server validation errors.
    - All `wa.me` links use shared `formatWhatsAppUrl`, and licence countdowns, home alert windows, and Settings exports use IST dates (`istDateString`) alongside visible `/api/health` provider diagnostics.

34. **Wispr Flow Voice Interface integration (`src/voice/wavEncoder.ts`, `src/voice/wisprFlowServer.ts`, `src/voice/wisprFlowStt.ts`, `app/api/stt-file/route.ts`)**
    - Added optional **Wispr Flow** speech-to-text support (`STT_FILE_PROVIDER=wisprflow`) alongside Browser Web Speech, Groq, Sarvam, and OpenAI Whisper.
    - Browser audio (recorded counter mic, offline queued audio, and uploaded voice notes) is resampled to 16 kHz mono 16-bit PCM WAV via Web Audio API and uploaded with active shop customer/item names in `context.dictionary_context` plus warm-up calls on `GET /api/stt-file`.
    - `WisprFlowSttProvider` and `wavEncoder` load lazily on demand so the Home `/` client bundle stays within the 200 KB budget while defaulting seamlessly to `auto`.

35. **Generalized Cloud Live Mic & Sarvam AI `saaras:v4` `codemix` (`src/voice/cloudStt.ts`, `app/api/stt-file/route.ts`)**
    - Upgraded the Sarvam REST integration from deprecated `saarika:v2` to `saaras:v4` with `mode=codemix` (and MIME-preserving filenames) so mixed Hinglish/Tanglish speech preserves English SKU names (`Surf Excel`, `UPI`) alongside Indian numbers.
    - Replaced `WisprFlowSttProvider` with generalized `CloudSttProvider`, allowing `STT_FILE_PROVIDER=sarvam` (as well as `groq`, `whisper`, or `wisprflow`) to power live counter dictation, `/order/[slug]` voice input, uploaded voice notes, and offline replay seamlessly when `STT_FILE_API_KEY` is configured.

36. **New shops start empty; sample data is an explicit choice (`src/ui/AppShell.tsx`)**
    - Onboarding is two steps (language, then shop details). Name fields start blank with placeholders; a blank shop name falls back to a translated default. The 45-day sample shop is a separate "Try a sample shop" button instead of a pre-ticked checkbox, so a real owner never lands in someone else's khata. Restore-from-backup sits behind a disclosure.
    - Public order slugs get a 4-character suffix from the shop id so two shops with the same (or a non-Latin) name never share `/order/<slug>`.

37. **30-second first-run tour in the chosen language (`src/ui/WelcomeTour.tsx`)**
    - Six animated slides x 5 s (speak, khata, vasooli, stock/order, hisaab, privacy), narrated with Web Speech TTS in the shop language, with Skip, mute, Back/Next, hold-to-pause and arrow/Escape keys. Driven by `appMeta.tourPending`; replayable from the home empty state and Help. Loaded with `next/dynamic` so it stays out of the home bundle.

38. **Theme colours as hex in `tailwind.config.ts`**
    - Tailwind v3 cannot apply opacity modifiers to plain `var()` colours and silently drops classes such as `bg-ink/50` or `ring-marigold/80`, which left sheet backdrops undimmed and gold rings rendering in the default blue. The config now mirrors the `:root` hex values so every `/opacity` class is generated; the CSS variables remain for hand-written CSS.
