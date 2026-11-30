# Implementation status

What is built, against the feature IDs in [`BolMunim_Build_Spec.md`](BolMunim_Build_Spec.md). Updated 29 November 2026.

**Legend:** ✅ built and tested · 🟡 built with a stated limit · ⬜ not built

## Voice pipeline and dialogue (spec §6)

| Area | Status | Notes |
|---|---|---|
| Capture, live transcript, 8-bar waveform, long-press "keep listening" | ✅ | Web Speech API + live Cloud STT (`CloudSttProvider`: Sarvam AI `saaras:v4` `codemix`, Groq, Whisper, or Wispr Flow via `/api/stt-file`); offline audio goes to `PendingVoice` |
| Normaliser (Hindi/English number words, units, Devanagari ↔ Roman) | ✅ | Golden cases 1–44 in `tests/golden-utterances.json` |
| Rule parser fast path | ✅ | Handles Roman and Devanagari; Tamil and Kannada script go to the LLM |
| LLM parse (`/api/parse`) | ✅ | Anthropic SDK, structured output whose slot keys mirror the rule parser; OpenAI and Gemini optional |
| Fuzzy entity resolution and disambiguation | ✅ | |
| Confirm, slot questions, high amount, duplicate, credit warning, payment above balance | ✅ | |
| Two actions in one sentence (§6.5) | ✅ | Each action is read back and confirmed in turn (see DECISIONS 21) |
| Corrections mid-confirm ("nahi, 300"), undo, 8 s timeout, barge-in | ✅ | |
| Fast mode | ✅ | Off by default |
| Help screen and "Type what I said" box | ✅ | |
| On-device STT (Vosk or Whisper in WASM) | ⬜ | Stretch goal in the spec |

## Modules (spec §9)

| Module | IDs | Status | Notes |
|---|---|---|---|
| Bol-Khata | K1–K12 | ✅ | Credit, payments (with "Paisa aa gaya?"), sales, expenses, personal withdrawal, history, undo, customer details, statement, helpers, profiles |
| Bol-Vasooli | V1–V10 | ✅ | Reminders in five languages, tone levels, quiet hours, weekly cap, promise to pay, trust score, limits, write-off, spoken summary. 🟡 WhatsApp opens a prefilled `wa.me` link; sending needs the WhatsApp Business API |
| Bol-Stock | S1–S13 | ✅ | Including supplier payments of any amount with history (S9) |
| Bol-Order | O1–O10 | ✅ | Public order page and QR poster deliver to the owner through a private inbox. 🟡 Receiving WhatsApp voice notes automatically needs the WhatsApp Business API |
| Bol-Hisaab | H1–H11 | ✅ | Plus the morning briefing ("Aaj ka hisaab shuru"). 🟡 H4 asks the owner to confirm UPI; real bank verification is out of scope. 🟡 H9 needs the owner to confirm each festival date once, because dates are never guessed |

## Cross-cutting (spec §10)

| Requirement | Status | Notes |
|---|---|---|
| Five languages for UI and spoken replies | ✅ | 409 strings per language; a unit test enforces parity and placeholders. 🟡 Tamil, Kannada and Marathi are machine-drafted and need native review |
| Offline-first, Quick entry, pending-voice tray | ✅ | |
| Opt-in cloud backup with consent | ✅ | Nothing leaves the phone until the owner turns it on; restore with a backup code |
| Roles: helpers cannot see profit, passport, exports or delete | ✅ | |
| Export JSON/CSV, delete all with deliberate confirmation | ✅ | |
| Server routes: Zod validation, body caps, rate limits, honeypot | ✅ | |
| Home route ≤ 200 KB | ✅ | 196 kB; Hindi ships in the bundle, other languages load on demand |
| Accessibility: 56 px targets, status never colour alone, reduced motion | ✅ | |

## Not addressed (as the spec states)

Minimum order quantities (25), change shortage (33), moneylender dependence (43), insurance (45) and benchmarking against nearby shops (60) are not voice problems; theft is only detected through stock-count gaps (17).

## What it would take to go to production

1. **WhatsApp Business API** for sending reminders and bills and for receiving customer voice notes.
2. **Native-speaker review** of the Tamil, Kannada and Marathi strings and reminder templates.
3. **Supabase project** with `supabase/migrations` applied and `SUPABASE_SERVICE_ROLE_KEY` set on the server, so backup and the public inbox survive restarts.
4. **A shared rate limiter** (edge or WAF) if the server runs on more than one instance; the built-in one is per process.
5. **Payment verification** through a bank or PSP webhook, or an Android notification listener.
6. **Real-device testing** on 2–3 GB Android phones in noisy shops, to tune speech recognition and the confidence thresholds.
