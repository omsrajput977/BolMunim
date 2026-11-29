# BolMunim — बोलमुनीम

[![CI](https://github.com/omsrajput977/BolMunim/actions/workflows/ci.yml/badge.svg)](https://github.com/omsrajput977/BolMunim/actions/workflows/ci.yml)

> **Bolo, aur dukaan ka poora hisaab ho jaye.**
> A voice-first, offline-first operating system for India's kirana (neighbourhood grocery) stores.

Built for the **India Runs on Voice** hackathon (Small Business track).

A kirana owner runs credit, collections, stock, customer orders and daily accounts by speaking in Hindi, Hinglish, Tamil, Kannada, Marathi or English. Every entry is read back before it is saved, can be undone, and lands in one shared ledger on the phone, so one sentence ("Gupta ji ko 2 kilo cheeni udhaar, 90 rupaye") updates credit, stock and purchase history together.

## Try it in two minutes

```bash
npm install
npm run dev          # http://localhost:3000, open in Chrome at phone width (360 px)
```

Keep **Start with demo data** ticked and tap **Get started**. Then tap the mic (or open **"Type what I said"** if there is no microphone) and say:

| Say | What happens |
|---|---|
| Aaj ka hisaab shuru | Morning briefing: dues, low stock, expiries, licences |
| Sharma ji ke 350 udhaar likho | Read-back, "haan", the entry writes itself into the ledger |
| Gupta ji ke 200 udhaar | Gentle warning: Gupta ji already owes ₹300 for 25 days |
| Sharma ji ne 200 diye aur Verma ji ke 100 udhaar likho | Two entries, each read back and confirmed |
| 7 din se zyada baaki walon ko yaad dilao | Reminder preview in each customer's language, sent via WhatsApp |
| Maggi khatam · Atta kam hai, Ramesh ko 5 bag ka order bhejo | Low stock, supplier order with scheme hint |
| Aaj ka profit kitna | Spoken answer, with the share of sales that has no cost price |
| Din ka hisaab band karo cash 4200 UPI 6100 | Day close with cash/UPI mismatch |

The **Help** screen lists more phrases; tapping one runs it as if spoken.

## Five modules, one ledger

| Module | Screen | What it does |
|---|---|---|
| **Bol-Khata** | Khata | Credit (udhaar), payments with "Paisa aa gaya?" check, itemised sales, expenses, personal withdrawals, helper advances, statements, 10-second undo, voice-confirmed history |
| **Bol-Vasooli** | Vasooli | Collections dashboard, FIFO ageing, trust scores, polite reminders in five languages, promises to pay, credit limits, write-offs |
| **Bol-Stock** | Stock | Automatic stock movements, counts with shrinkage detection, low-stock and expiry alerts, missed demand, supplier orders, schemes, delivery mismatches, supplier payments |
| **Bol-Order** | Order | Voice-note inbox, public order page and QR poster, pricing, delivery board, settlement to the ledger, reorder and festival nudges |
| **Bol-Hisaab** | Hisaab | Profit and sales by voice, insights, day close, pricing advice, GST summary, B2B invoice, financial passport, licences, festivals |

Full feature-by-feature status: [`docs/IMPLEMENTATION_STATUS.md`](docs/IMPLEMENTATION_STATUS.md). Product spec: [`docs/BolMunim_Build_Spec.md`](docs/BolMunim_Build_Spec.md). Design choices: [`DECISIONS.md`](DECISIONS.md).

## How it works

```
speech ─▶ Normaliser ─▶ RuleParser (fast, offline) ──┐
                     └▶ /api/parse (LLM, optional) ──┴▶ Resolver ─▶ Dialogue manager ─▶ Domain services ─▶ Dexie ledger
                                                         (fuzzy names)   (read-back, risk     (Khata, Vasooli,    (IndexedDB, append-only,
                                                                          checks, undo)        Stock, Order,       integer paise)
                                                                                               Hisaab)
```

- **Local first.** IndexedDB on the phone is the source of truth. Everything works offline except live speech recognition, which queues audio for later.
- **Replies are templates.** The LLM only understands speech; every spoken reply and customer message comes from fixed templates in five languages.
- **Append-only ledger.** Money is integer paise. Undo and edits create reversal entries; nothing is deleted.

## Privacy and security

- **Data stays on the phone** unless the owner turns on **Cloud backup** in Settings. Backup is scoped by a backup code that only the phone holds; the server stores rows under its hash and returns them only to the same code.
- **Customer orders** reach the owner through a private inbox: the shared link and QR carry a public id, and only the owner's device can read the orders. Imported orders are re-priced from the owner's own catalogue.
- **The LLM sees only** the transcript, the date and customer/item/supplier names, never phone numbers, balances or ledger rows.
- **Helpers** cannot open profit, the passport, exports or delete. Deleting data needs the shop name typed or dictated, then a tap.
- API routes validate input with Zod, cap body sizes, rate-limit per IP and keep keys server-side.

## Configuration

Everything is optional. Without keys BolMunim runs in **Basic mode** (rule parser, browser speech, local database). Copy `.env.example` to `.env.local`:

| Variable | Purpose |
|---|---|
| `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL` | Speech understanding for Tamil/Kannada script and sentences the rules miss. Default provider `anthropic`, default model `claude-opus-5-5` |
| `STT_FILE_PROVIDER`, `STT_FILE_API_KEY` | Transcribing uploaded voice notes (`whisper` or `sarvam`) |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Durable cloud backup and public-order inbox. Apply `supabase/migrations` first; the key is server-only |

Without Supabase, backup and the public inbox live in server memory (fine for a demo, lost on restart).

## Quality checks

```bash
npm run check          # typecheck + ESLint (zero warnings) + unit tests
npm run build          # production build; home route must stay under 200 KB
npm run test:e2e       # Playwright at 360 px against the dev server
npm run test:e2e:prod  # same against a production build (what CI runs)
```

Set `E2E_PORT` if port 3000 is taken. CI runs all of this on every push and pull request.

The test suite covers the 44 golden utterances, ledger maths (FIFO ageing, trust score, profit, expected cash), the dialogue manager, all five modules, cross-shop isolation of backup and inbox, the LLM request contract, and translation completeness; 11 end-to-end flows exercise the app in a phone-sized browser.

## Honest limits

- **WhatsApp:** reminders, bills and supplier orders open a prefilled WhatsApp message; sending automatically and receiving voice notes need the WhatsApp Business API.
- **UPI verification:** the app asks "Paisa aa gaya?" and flags unconfirmed UPI at day close; checking real bank credits needs a bank/PSP API or an Android notification listener.
- **Offline speech:** browser speech recognition needs internet; offline audio is queued and transcribed later into a "waiting for your OK" tray, never saved automatically.
- **Browsers:** live speech works best in Chrome on Android. Elsewhere, upload a voice note or use "Type what I said".
- **Translations:** Tamil, Kannada and Marathi text is machine-drafted and needs native-speaker review.
- **Festival dates** change every year; the owner confirms them once and the app never guesses.
- **Tax and credit:** reports summarise shop-reported data. They are not tax advice, a credit rating or a loan approval.
