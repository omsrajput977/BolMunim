<div align="center">

<img src="docs/readme/hero.svg" alt="BolMunim — बोलमुनीम. Bolo, aur dukaan ka poora hisaab ho jaye. A voice-first, offline-first operating system for India's kirana stores." width="100%" />

[![CI](https://github.com/omsrajput977/BolMunim/actions/workflows/ci.yml/badge.svg)](https://github.com/omsrajput977/BolMunim/actions/workflows/ci.yml)

Built for the **India Runs on Voice** hackathon · **Small Business** track

[**One turn, live**](#one-voice-turn-live) · [**Screens**](#product-tour-360-px-mobile-first-pwa) · [**Modules**](#five-modules-one-shared-ledger) · [**Architecture**](#system-architecture) · [**Dialogue**](#the-dialogue-manager) · [**Privacy**](#private-by-default-shop-by-shop) · [**Run it**](#quick-start--configuration)

</div>

---

> **Bolo, aur dukaan ka poora hisaab ho jaye.**
> A voice-first, offline-first operating system for India's neighbourhood **kirana** stores — running credit (*udhaar*), collections (*vasooli*), stock, customer voice orders, and daily accounts (*hisaab*) from one append-only ledger.

<p align="center">
  <img src="docs/images/hero-kirana.jpg" alt="Kirana shopkeeper using BolMunim at the counter beside a traditional red Bahi Khata ledger" width="100%" />
</p>

A kirana owner works standing up for 12+ hours with hands busy weighing goods and handling cash. Typing in Indic scripts is slow and impractical, so BolMunim turns the home screen into a microphone: speak naturally in **Hindi, Hinglish, English, Tamil, Kannada, or Marathi** — see and hear an exact read-back — confirm with *"haan"* or one tap — and one shared ledger updates credit, inventory, and customer history together.

---

## One voice turn, live

<p align="center">
  <img src="docs/readme/voice-turn.svg" alt="Animated walkthrough of one voice turn: the owner says 'Sharma ji ke 350 udhaar likho', sees a live transcript, gets a read-back of ₹350 with a warning that Sharma ji already owes ₹500 for 12 days, says haan, and the entry is saved with a 10-second undo." width="100%" />
</p>

Nothing is written until the owner hears the read-back and says *"haan"*. Every entry can be undone for 10 seconds, and undo writes a reversal instead of deleting anything.

---

## Product Tour (360 px Mobile-First PWA)

All screens below were captured directly from the live BolMunim build at **360 × 780 px** (low-end Android viewport target).

### Voice-to-Ledger Core & Safety Flow

| Khata Home (`/` — Lal Bahi View) | Read-Back Confirmation & Risk Alert | Saved Stamp & 10-Second Undo |
| :---: | :---: | :---: |
| <img src="docs/images/screen-khata-home.png" alt="BolMunim Khata Home screen showing today's sales, credit customers with trust badges, and floating microphone button" width="230" /> | <img src="docs/images/screen-voice-confirm.png" alt="BolMunim confirmation bottom sheet showing credit warning, ₹350 amount, and Haan/Nahi actions" width="230" /> | <img src="docs/images/screen-khata-saved-undo.png" alt="BolMunim Home after saving ₹350 credit with updated totals and 10-second Undo banner" width="230" /> |
| Today's totals, overdue/stock alerts, FIFO customer balances with Trust Badges (`Red / Amber / Green`), and the primary Mic FAB. | Spoken sentence: *"Sharma ji ke 350 udhaar likho"*. Shows overdue alert, big `₹350` readout, confidence (`0.95`), and `Haan / Nahi`. | Ledger updates immediately with stamp feedback and a **10-second reversal Undo** (ledger rows are never deleted). |

### Collections, Inventory, Voice Orders & Financial Passport

| Bol-Vasooli (`/vasooli`) | Bol-Stock (`/stock`) | Bol-Order (`/order`) | Bol-Hisaab (`/hisaab`) | Financial Passport (`/hisaab`) |
| :---: | :---: | :---: | :---: | :---: |
| <img src="docs/images/screen-vasooli.png" alt="Bol-Vasooli collections metrics and polite WhatsApp reminder preview" width="180" /> | <img src="docs/images/screen-stock.png" alt="Bol-Stock low-stock items, expiry, dead stock tabs, and inventory counts" width="180" /> | <img src="docs/images/screen-order.png" alt="Bol-Order inbox showing customer Marathi voice note parsed into priced line items" width="180" /> | <img src="docs/images/screen-hisaab.png" alt="Bol-Hisaab revenue, gross profit, net profit, and progressive cost capture" width="180" /> | <img src="docs/images/screen-passport.png" alt="Bol-Hisaab Financial Passport modal summarising monthly averages and recovery rate" width="180" /> |
| Receivables, 7+ day overdue totals, promises, and multi-language WhatsApp previews. | `Kam hai` (low stock), expiry, dead stock, missed demand, and supplier reorders. | Customer voice notes parsed into catalogue-priced bills + shareable QR inbox link. | Revenue vs. gross/net profit, progressive cost capture, and cash/UPI day close. | Printable/PDF summary of shop consistency, sales, expenses, and recovery rate. |

---

## Five Modules, One Shared Ledger

<p align="center">
  <img src="docs/readme/modules.svg" alt="Animated: the sentence 'Gupta ji ko 2 kilo cheeni udhaar, 90 rupaye' lights up Bol-Khata (+₹90 credit), Bol-Vasooli, Bol-Stock (−2 kg sugar) and Bol-Hisaab, and both entries land in one shared append-only ledger." width="100%" />
</p>

| Module | Route | Core Capabilities |
| :--- | :--- | :--- |
| **Bol-Khata** | [`/`](<app/(shell)/page.tsx>), [`/customers/[id]`](<app/(shell)/customers/[id]/page.tsx>) | Voice *udhaar*, cash/UPI repayments (*"Paisa aa gaya?"*), itemised sales (auto-deducting stock), shop expenses, personal withdrawals, staff advances/attendance (`Helpers`), customer statements, stamp animation, 10s Undo, and full reversal history. |
| **Bol-Vasooli** | [`/vasooli`](<app/(shell)/vasooli/page.tsx>) | Receivables dashboard, FIFO credit ageing (`computeCustomerFifoAgeing`), 0–100 repayment trust score (`green`/`amber`/`red`/`new`), multi-language WhatsApp reminder previews with Tone 1/Tone 2 escalation, quiet hours, weekly frequency caps, promises-to-pay, credit limits, and write-offs. |
| **Bol-Stock** | [`/stock`](<app/(shell)/stock/page.tsx>) | Automatic stock movements on sales/orders/deliveries, count checks with shrinkage detection, unknown-vs-zero stock tracking, expiry batch alerts, dead-stock cash lockup, weekly missed-demand ranking, supplier price comparisons, buy-X-get-Y schemes, one-tap reorder, delivery mismatch tracking, and supplier payments. |
| **Bol-Order** | [`/order`](<app/(shell)/order/page.tsx>), [`/order/[slug]`](<app/order/[slug]/page.tsx>), [`/shop/qr`](app/shop/qr/page.tsx) | Customer voice-note inbox (live audio upload via `/api/stt-file` or transcript), public ordering web link + printable QR poster, automatic catalogue pricing + stock reservation on confirm (preventing double deduction), helper assignment, delivery board, bill previews, reorder & owner-confirmed festival nudges. |
| **Bol-Hisaab** | [`/hisaab`](<app/(shell)/hisaab/page.tsx>) | Spoken profit, sales, top items, peak hours & expenses; pure inline SVG charts; progressive purchase-cost capture; guided or one-shot voice Day Close with cash/UPI variance; margin-based pricing advice; GST summary, B2B invoice, Financial Passport (`Print / PDF`); licence renewal reminders & morning briefing (*"Aaj ka hisaab shuru"*). |

### Sample Voice Commands (Hindi, Hinglish & Regional Languages)

| What you say | Module | What BolMunim does |
| :--- | :--- | :--- |
| `Aaj ka hisaab shuru` | Briefing | Speaks pending dues, overdue count, low stock, 2-day expiries & upcoming licences |
| `Sharma ji ke 350 udhaar likho` | Khata | Reads back `₹350`, confirms, updates Sharma ji balance & shows 10s Undo |
| `Gupta ji ko 2 kilo cheeni udhaar di 90 rupaye` | Khata + Stock | Records ₹90 credit, subtracts 2 kg *Cheeni* stock & adds customer purchase history |
| `Sharma ji ne 200 diye aur Verma ji ke 100 udhaar likho` | Multi-Intent | Splits safely into two actions and walks through each confirmation sequentially |
| `7 din se zyada baaki walon ko yaad dilao` | Vasooli | Generates polite Tone 1/2 WhatsApp drafts in each customer's preferred language |
| `Maggi khatam` / `Ramesh ko 5 bag atta ka order bhejo` | Stock | Flags low stock and drafts supplier WhatsApp order with active scheme hints |
| `Aaj ka profit kitna` | Hisaab | Answers spoken net/gross profit and flags % of sales missing cost prices |
| `Din ka hisaab band karo cash 4200 UPI 6100` | Hisaab | Reconciles cash/UPI totals, highlights cash diff & unverified UPI receipts |

*(Tapping any phrase on [`/help`](<app/(shell)/help/page.tsx>) simulates speaking it immediately.)*

---

## System Architecture

BolMunim is designed around four invariants:
1. **Offline-first truth:** All business state lives locally in IndexedDB (**Dexie**) inside the browser; the server holds zero required PII when cloud backup is off.
2. **Integer paise & append-only ledger:** Money is never stored as floating point (`₹350.00` → `35000`). Edits and *Undo* append explicit reversal entries (`reversalOf` / `reversedBy` linked by `groupId`) rather than deleting history.
3. **LLM understands; templates speak:** Free-form NLU is strictly isolated to `ParseResult` JSON extraction. Every spoken reply and WhatsApp message is rendered deterministically from verified `src/i18n/{hi,en,ta,kn,mr}.json` templates.
4. **Confirm before write:** Every ledger mutation passes through risk validation and explicit owner confirmation (`AWAITING_CONFIRM`), whereas read queries answer immediately.

### End-to-End Voice & Application Architecture

<p align="center">
  <img src="docs/readme/architecture.svg" alt="Animated architecture: speech, offline audio or typed text goes through the normaliser and rule parser (with an optional LLM parse), the resolver and the dialogue manager, then into the five modules and the IndexedDB ledger; replies come from templates; backup to Supabase is optional." width="100%" />
</p>

<details>
<summary><b>Same flow as a Mermaid diagram</b> (text, searchable, editable)</summary>

```mermaid
flowchart TD
    User["Shopkeeper / Helper (360px Mobile PWA)"] -->|"Hold/Tap Mic"| STT["WebSpeechSttProvider (hi-IN, en-IN, ta-IN, kn-IN, mr-IN)"]
    User -->|"Offline Audio Fallback"| OfflineRec["MediaRecorder to PendingVoice Queue (Dexie)"]
    User -->|"Type Fallback"| DebugInput["Type What I Said / Quick Entry"]

    STT -->|"Live Interim & Final Text"| Norm["Normaliser (Indic Digits, Devanagari-Roman, Number Words)"]
    DebugInput --> Norm
    OfflineRec -->|"Online Reconnect"| SttApi["POST /api/stt-file (Whisper or Sarvam)"]
    SttApi --> Norm

    Norm --> RuleParser["Fast-Path RuleParser (Offline, 46 Intents, Multi-Clause Split)"]
    RuleParser -->|"Confidence >= 0.85 or Offline"| Resolver["Fuzzy Entity Resolver (Jaro-Winkler + Phonetic + Levenshtein)"]
    RuleParser -->|"Confidence < 0.85 and Online"| ParseApi["POST /api/parse (Server LLM Proxy)"]

    ParseApi -->|"Anthropic SDK / Gemini / OpenAI + Zod Schema"| Resolver
    Resolver -->|"Matched / Ambiguous / New Entity"| Dialogue["Dialogue State Machine (Risk Checks, Read-Back, Queue)"]

    Dialogue -->|"Queries Only"| TTS["WebSpeechTtsProvider + Result Card"]
    Dialogue -->|"Confirmed Ledger Writes"| Modules["5 Domain Modules (Khata, Vasooli, Stock, Order, Hisaab)"]
    Modules -->|"Append-Only Paise Entries + Outbox"| Dexie[("IndexedDB via Dexie (22 Tables)")]
    Modules --> TTS

    Dexie -.->|"Opt-In Cloud Sync (x-bolmunim-vault = Backup Code)"| SyncApi["/api/sync/push & /api/sync/pull"]
    SyncApi -.-> Supabase[("Supabase Postgres (RLS Enabled, Service Role Only)")]
```

</details>

### The Dialogue Manager

Every voice turn flows through deterministic normalisation first so common Hindi/Hinglish commands complete without any network round-trip. Multi-action sentences (for example, *"Sharma ji ne 200 diye aur Verma ji ke 100 udhaar likho"*) are split by `splitIntoClauses()` only when the left clause ends in an action verb, then confirmed sequentially so one *"haan"* never commits a hidden second risk warning.

<p align="center">
  <img src="docs/readme/state-machine.svg" alt="Animated state machine: Idle, Listening, Understanding, Read-back (AWAITING_CONFIRM) and the Undo window form the main loop; Answering, Asking for a detail and Which one? are side states. A dot walks through one turn while captions explain each step." width="100%" />
</p>

<details>
<summary><b>Same state machine as a Mermaid diagram</b></summary>

```mermaid
stateDiagram-v2
    [*] --> IDLE
    IDLE --> LISTENING: Tap / Hold Mic
    LISTENING --> PROCESSING: Post-speech silence or Stop
    IDLE --> PROCESSING: Debug / Quick Entry submit

    PROCESSING --> SPEAKING: Read-only Query or Language Switch
    PROCESSING --> AWAITING_SLOT: Missing amount, customer, or cash/UPI count
    PROCESSING --> AWAITING_DISAMBIGUATION: Two close entity matches (delta <= 0.1)
    PROCESSING --> AWAITING_CONFIRM: Write intent prepared + Risk check evaluated
    PROCESSING --> ERROR: Empty or low-confidence transcript

    AWAITING_SLOT --> PROCESSING: User speaks/types missing slot
    AWAITING_DISAMBIGUATION --> AWAITING_CONFIRM: User picks entity
    AWAITING_CONFIRM --> AWAITING_CONFIRM: Mid-confirm edit ("nahi, 300") or Next queued intent
    AWAITING_CONFIRM --> UNDO_WINDOW: Owner confirms ("haan" / Tap Confirm)
    AWAITING_CONFIRM --> IDLE: "nahi" / Cancel / 8s silence auto-cancel

    UNDO_WINDOW --> IDLE: 10s timer expires or Reversal ("Undo")
    SPEAKING --> IDLE: Dismiss card
    ERROR --> IDLE: Retry mic / Quick Entry (opens on 2nd error)
```

</details>

Unclear or empty speech goes to `ERROR`: the app asks again, and a second miss opens the typing box.

**Built-in Risk & Safety Guards before Ledger Commit:**
- **`credit_warning`**: Alerts when adding credit to an overdue customer, a `red`-tier customer, or an order exceeding `creditLimitPaise`.
- **`high_amount`**: Forces explicit second review above threshold (`₹10,000` default, configurable in Settings) and renders the amount in words (`numberToWords`).
- **`duplicate`**: Flags identical `(customer, amount, type)` entries within 30 seconds.
- **`payment_exceeds`**: Offers either capping repayment to current balance or keeping the full payment amount.
- **`upi_verify`**: Flags UPI receipts for later verification (*"Paisa aa gaya?"*) and highlights unverified UPI totals at Day Close.

### Private by Default, Shop by Shop

By default, BolMunim works **100% locally** (`On this phone only`). Cloud features require explicit owner consent and use cryptographic separation so no shop can ever read another shop's backup or orders:

<p align="center">
  <img src="docs/readme/security.svg" alt="Animated: cloud backup sends rows with the backup code; the server hashes the code into a vault id and stores rows only under that id. Customer orders go to a public inbox addressed by an inbox id; only the owner, holding the inbox key, can read them." width="100%" />
</p>

<details>
<summary><b>Same flows as a Mermaid sequence diagram</b></summary>

```mermaid
sequenceDiagram
    participant C as Customer Public Page
    participant S as Next.js API Routes
    participant DB as Supabase RLS or Mirror
    participant O as Owner Phone Dexie Store

    Note over O: Opts in to Cloud Backup -> generates 256-bit backupCode
    O->>S: POST /api/sync/push [Header: x-bolmunim-vault = backupCode]
    S->>S: Allowlist check (19 tables), cap <= 2 MB, vaultId = sha256(backupCode)
    S->>DB: Upsert into sync_events keyed by (vault_id, id)

    Note over C,O: Owner shares QR poster containing ?to=sha256(inboxKey)[0..32]
    C->>S: POST /api/inbox/[slug] (transcript + raw item lines + honeypot)
    S->>DB: Store in public_orders tagged with inbox_id
    O->>S: GET /api/inbox/[slug] [Header: x-bolmunim-inbox-key]
    S->>DB: Verify inboxId == sha256(key)[0..32] & return matching orders
    O->>O: Re-price items from local catalogue (ignores client totals/prices)
```

</details>

---

## Data Model & Security Design

### IndexedDB Schema (`src/db/schema.ts` — 22 Tables)

| Group | Tables | Notes |
| :--- | :--- | :--- |
| **Shop & Access** | `shops`, `profiles`, `helpers`, `helperEvents`, `appMeta` | Shop language/settings, owner vs. helper role guards, local backup/inbox secrets in `appMeta` (never synced). |
| **Parties & Catalogue** | `customers`, `items`, `suppliers`, `supplierQuotes`, `schemes` | Aliases & phonetic lookup, preferred language, credit limits, cost/selling/MRP in integer paise, unit conversions. |
| **Shared Ledger & Stock** | `ledgerEntries`, `stockMovements`, `stockBatches`, `missedDemands` | Append-only entries linked via `groupId`, `reversalOf`, `reversedBy`, and optional `voiceLogId` for dispute proof. |
| **Orders, Collections & Hisaab** | `customerOrders`, `supplierOrders`, `reminders`, `dayCloses`, `licenseReminders` | Full status audit trail (`statusHistory`), delivery mismatches, reminder cap history, day-close variance logs. |
| **Voice & Offline Sync** | `voiceLogs`, `pendingVoices`, `syncOutbox` | Spoken transcript & confidence logs, queued offline audio blobs awaiting tap-to-confirm, allowlisted sync queue. |

### Server API Routes (`app/api/`)

| Endpoint | Method | Purpose & Protections |
| :--- | :--- | :--- |
| `/api/health` | `GET` | Reports active capabilities (`llm`, `sttFile`, `supabase`, provider names) without exposing keys. |
| `/api/parse` | `POST` | Server-only LLM fallback (`anthropic` SDK structured schema, `gemini`, `groq`, `openai`). 16 KB body cap, Zod validation, strips all PII except entity names + transcript, retries once on invalid JSON, falls back to `RuleParser`. |
| `/api/stt-file` | `POST` | Transcribes uploaded/offline customer voice notes in memory (no disk writes) via `groq` (`whisper-large-v3-turbo`), `sarvam` (`saarika:v2`), or OpenAI `whisper-1`. 10 MB / ~60s audio cap; returns 503 `Basic mode` if unconfigured. |
| `/api/sync/push` & `/pull` | `POST` / `GET` | Validates `x-bolmunim-vault` token (`>= 32` chars), hashes to `vaultId`, enforces 19-table allowlist (`SYNC_TABLES`), 2 MB body cap, IP rate limiting, and `(synced_at, id)` cursor paging. |
| `/api/inbox/[slug]` | `POST` / `GET` | Public customer submission (`POST` with honeypot + 32 KB cap + rate limit) scoped to `?to=<inboxId>`; owner `GET` verifies `x-bolmunim-inbox-key` hash match. |

When `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are set and [`supabase/migrations/0001_bolmunim_init.sql`](supabase/migrations/0001_bolmunim_init.sql) is applied, `sync_events` and `public_orders` enable Postgres **Row Level Security** with `anon` and `authenticated` privileges completely revoked.

---

## Repository Structure

```text
BolMunim/
├── app/
│   ├── (shell)/                  # Shared bottom-nav Lal Bahi shell
│   │   ├── page.tsx              # Bol-Khata home ledger & today summary
│   │   ├── customers/[id]/       # Customer FIFO ageing, trust score & statement
│   │   ├── vasooli/              # Collections dashboard & WhatsApp reminder preview
│   │   ├── stock/                # Stock alerts, expiry, dead stock, demand, suppliers
│   │   ├── order/                # Voice-note inbox, delivery board & nudges
│   │   ├── hisaab/               # P&L analytics, Day Close, GST, Invoice, Passport
│   │   ├── settings/             # Language, Fast Mode, Cloud Backup code, CSV/JSON export
│   │   └── help/                 # Interactive spoken command directory
│   ├── order/[slug]/             # Public customer voice-ordering page (?to=inboxId)
│   ├── shop/qr/                  # Printable shop QR ordering poster
│   └── api/                      # Next.js API routes (health, parse, stt-file, sync, inbox)
├── src/
│   ├── voice/                    # SttProvider / TtsProvider (Web Speech + audio chimes)
│   ├── nlu/                      # Normaliser, ruleParser, resolver, anthropicParser, llmClient, Zod & JSON schemas
│   ├── dialogue/                 # State machine, confirmation builders, risk checks, multi-intent queue
│   ├── domain/                   # Shared ledger math, khata, vasooli, stock, order, hisaab, briefing, festivals
│   ├── reports/                  # GST summary, B2B invoice & Financial Passport generators
│   ├── db/                       # Dexie schema (22 tables), outbox reversals, sync & inboxStore
│   ├── i18n/                     # Lazy-loaded hi/en/ta/kn/mr dictionaries + enum labels + Indian number-to-words
│   ├── server/                   # Server-only SHA-256 helpers, rate limiter & Supabase service-role client
│   ├── ui/                       # AppShell, VoiceContext, VoiceOverlays, TrustBadge, SVG Icons
│   └── data/                     # Deterministic PRNG seed engine (seed=42), synonyms.json, festivals.json
├── prompts/parse.system.md       # System prompt & slot rules for /api/parse
├── scripts/readme-art.mjs        # Generates the animated README diagrams in docs/readme/
├── supabase/migrations/          # 0001_bolmunim_init.sql (sync_events & public_orders with RLS)
├── tests/                        # Vitest suites (12 files, 43 tests + 44 golden utterances) & Playwright 360px E2E (12 tests)
└── docs/                         # Spec, DECISIONS.md, IMPLEMENTATION_STATUS.md, screenshots & README diagrams
```

---

## Quick Start & Configuration

### Prerequisites
- **Node.js 22+** and npm
- **Google Chrome** (recommended for live Web Speech API + Playwright E2E)

### 1. Install & Run Locally

```bash
git clone https://github.com/omsrajput977/BolMunim.git
cd BolMunim
npm install
npm run dev
```

Open **`http://localhost:3000`** in Chrome (use `localhost`, not a raw LAN IP over HTTP, so the browser permits microphone access), resize or open DevTools at **360 px width**, keep **Start with demo data** ticked, and tap **Get started**.

### 2. Optional Environment Variables (`.env.local`)

Everything works out of the box with **zero API keys** (**Basic mode**: offline `RuleParser`, browser Web Speech, and local IndexedDB). Copy [`.env.example`](.env.example) to `.env.local` to unlock cloud enhancements:

```env
# Optional LLM fallback for Tamil/Kannada/Marathi script & free-form phrasing
# Supported: anthropic | gemini | groq | openai
LLM_PROVIDER=anthropic
LLM_API_KEY=
LLM_MODEL=                # Defaults: claude-opus-5-5 / gemini-2.5-flash / llama-3.3-70b-versatile / gpt-4o-mini

# Optional audio-file transcription for offline/WhatsApp voice notes (/api/stt-file)
# Supported: groq | sarvam | whisper (OpenAI)
STT_FILE_PROVIDER=
STT_FILE_API_KEY=

# Optional durable cloud backup & remote order inbox (apply supabase/migrations/ first)
SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=

# Default UI & speech recognition language: hi | en | ta | kn | mr
NEXT_PUBLIC_DEFAULT_LANG=hi
```

> **Tip:** Without a paid Anthropic/OpenAI key, **Google AI Studio (`LLM_PROVIDER=gemini`)** and **Groq (`LLM_PROVIDER=groq`, `STT_FILE_PROVIDER=groq`)** offer recurring free tiers that work directly with `/api/parse` and `/api/stt-file`, and **Supabase Free Tier** supports both backup sync and public order tables.

---

## Quality Checks, Bundle Budget & CI

GitHub Actions ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs all checks and 360 px E2E tests against the production build on every push to `main` and every pull request:

```bash
npm run check          # TypeScript (tsc --noEmit) + ESLint (--max-warnings 0) + Vitest (12 files, 43 tests)
npm run build          # Production build (Home route first-load JS: 197 KB <= 200 KB budget)
npm run test:e2e       # Playwright 360x780 E2E suite against dev server (set E2E_PORT if :3000 is busy)
npm run test:e2e:prod  # Playwright 360x780 E2E suite against next start (mirrors CI)
npm run readme:art     # Rebuild the animated diagrams in docs/readme/
```

The README diagrams are plain animated SVG, generated from [`scripts/readme-art.mjs`](scripts/readme-art.mjs). GitHub plays them inside `<img>` with no JavaScript; viewers who ask their system for reduced motion get still frames.

---

## Honest Limits & Further Documentation

- **WhatsApp delivery:** Reminders, bills, and supplier orders open prefilled `wa.me` links inside the user tap; unattended background sending and receiving WhatsApp audio webhooks require the **WhatsApp Business API**.
- **UPI verification:** Prompting *"Paisa aa gaya?"* and flagging unverified receipts relies on owner confirmation; real bank reconciliation requires a PSP webhook or Android notification listener.
- **Offline live dictation:** Browser Web Speech requires internet access; offline speech is captured as audio blobs in `pendingVoices` for later transcription and explicit tap-to-confirm.
- **Regional translations:** Tamil, Kannada, and Marathi UI/reminder strings are machine-drafted (`_meta` flagged) and queued for native-speaker review.
- **Festival dates & tax reports:** Festival alerts rely on owner-confirmed calendar dates; GST summaries and the Financial Passport reflect shop-reported records only.

Read further:
- **Feature-by-Feature Matrix:** [`docs/IMPLEMENTATION_STATUS.md`](docs/IMPLEMENTATION_STATUS.md)
- **Full Product Specification:** [`docs/BolMunim_Build_Spec.md`](docs/BolMunim_Build_Spec.md)
- **Architectural Decisions (1–30):** [`DECISIONS.md`](DECISIONS.md)
