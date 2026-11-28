# BolMunim — बोलमुनीम

> **Bolo, aur dukaan ka poora hisaab ho jaye.**
> A voice-first, offline-first operating system for India's kirana (neighbourhood grocery) stores.

Built for the **India Runs on Voice** hackathon (Small Business track).

## Core Architecture & Five Modules

Every spoken utterance flows through one shared pipeline (`Normaliser -> RuleParser / /api/parse -> EntityResolver -> Dialogue State Machine -> Domain Services`) writing to one local append-only IndexedDB ledger via **Dexie**.

| Module | Route | Purpose |
|---|---|---|
| **Bol-Khata** | `/` | Voice ledger for credit (`udhaar`), repayments (Cash/UPI + `"Paisa aa gaya?"`), itemized sales, shop expenses, personal withdrawals, helper advances, dispute statements, and 10-second Undo |
| **Bol-Vasooli** | `/vasooli` | Collections dashboard, FIFO ageing, repayment trust scores (Green/Amber/Red/Naya), credit warnings, promise-to-pay tracking, opt-outs, and 5-language WhatsApp Reminder Preview |
| **Bol-Stock** | `/stock` | Automatic stock movements, voice stock count with shrinkage detection, low-stock & expiry batch alerts, weekly missed-demand ranking, supplier quotes, schemes, Reorder All, and delivery mismatch tracking |
| **Bol-Order** | `/order` | Voice-note inbox (including seeded Hindi, Tamil & Marathi sample notes), audio upload (`/api/stt-file`), delivery board, helper assignment, settlement to ledger, `/order/[slug]` public voice ordering page, and printable `/shop/qr` poster |
| **Bol-Hisaab** | `/hisaab` | Profit & sales voice queries, progressive cost capture, guided & one-shot voice Day Close with unverified UPI review, pure SVG insight charts, pricing guidance, GST summary, B2B invoice, and Financial Passport |

## Languages Supported

- **Hindi** (`hi`, default)
- **English** (`en`)
- **Tamil** (`ta` — machine-drafted, flagged for native speaker review)
- **Kannada** (`kn` — machine-drafted, flagged for native speaker review)
- **Marathi** (`mr` — machine-drafted, flagged for native speaker review)

## Getting Started

1. Install dependencies:
   ```bash
   npm install
   ```
2. Optional environment configuration (copy `.env.example` to `.env.local`):
   - Without `LLM_API_KEY`, `STT_FILE_API_KEY`, or `SUPABASE_*`, BolMunim runs in **Basic mode** using the deterministic rule parser, browser Web Speech API, local Dexie database, and `LocalDemoInbox`.
3. Run the development server:
   ```bash
   npm run dev
   ```
   Open [http://localhost:3000](http://localhost:3000) in mobile or 360px responsive mode. Use **"Maine yeh bola"** (long-press the shop name in the header, open from Home/Settings, or tap phrases on **Help**) to simulate voice input without a microphone.

## Verification & Tests

```bash
npm run typecheck    # TypeScript strict check
npm test             # Vitest unit tests + 44 golden utterances
npm run build        # Production Next.js build & bundle check
npm run test:e2e     # Playwright E2E suite (360px mobile viewport)
```

## Honest Prototype Limits & Out of Scope

- **WhatsApp sending & voice notes:** The prototype opens `wa.me` links with prefilled text (`Preview: WhatsApp se bhejein`). It does not send messages automatically and cannot attach audio files; automated WhatsApp messaging and receiving real voice notes require the WhatsApp Business API.
- **UPI payment verification:** Real bank credit verification requires an Android notification listener or bank/PSP webhook API (out of prototype scope). BolMunim prompts the owner (`"Paisa aa gaya?"`) and flags unverified UPI entries during Day Close.
- **Offline speech recognition:** Browser `SpeechRecognition` requires internet connectivity. When offline, audio is queued locally (`PendingVoice`) and transcribed on reconnect into a **"Pending confirmation"** tray (never auto-committed). Tap-based **Quick entry** works fully offline.
- **Browser compatibility:** Live Web Speech API works best in Chrome on Android/desktop. iOS Safari and browsers without `SpeechRecognition` fall back to `/api/stt-file` and the `"Maine yeh bola"` input.
- **Translations & festival dates:** Tamil, Kannada, and Marathi templates are machine-drafted and flagged for native speaker verification. Festival dates in `src/data/festivals.json` carry explicit `TODO` markers and must be verified against official regional calendars before automated use.
- **Tax & credit disclaimers:** GST summaries, B2B invoices, and the Financial Passport summarize shop-reported data only; they are not tax filing advice, credit ratings, or loan approvals.
