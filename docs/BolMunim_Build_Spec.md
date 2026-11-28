# BolMunim: Full Product and Architecture Specification

> **Purpose of this file:** This is the single source of truth for building BolMunim. Read all of it before writing code. It contains the product context, users, architecture, data model, every feature of all five modules with exact behaviour, UI direction, API contracts, seed data, test utterances and a phased build plan.
>
> **Hackathon:** India Runs on Voice. **Track:** Small Business (kirana stores). **Built hands-free by the team using Wispr Flow.**

---

## 0. Instructions to the coding agent

1. **Read the whole file first.** Then produce a short implementation plan (phases from Section 18) before writing code.
2. **Build vertical slices, not layers.** Finish one voice flow end to end (speak, parse, confirm, save, show) before starting the next.
3. **Order of priority:** Phase 1 (Bol-Khata) and Phase 2 (Bol-Vasooli) must be flawless before any other module is started. The other modules must read and write the **same shared ledger**, but may be simpler.
4. **No placeholder features.** Every button must work against the local database. If something cannot be real in a prototype (for example sending a real WhatsApp message), build the realistic simulation described in this file and label it "Preview".
5. **Never invent data silently.** Seed data comes only from Section 14.
6. **Money is stored as integer paise.** Never use floating point for money.
7. **The ledger is append-only.** Edits and undo are done with reversal entries, never by deleting rows (Section 8).
8. **Every spoken reply is generated from i18n templates**, not free-form LLM text. The LLM is used only for understanding speech, never for writing the app's replies or reminders.
9. **After each phase**, run the test suite (Section 16) and, if you have browser access, open the app and exercise the phase's flows by voice-simulated input (a "type what I said" debug box, Section 11.6).
10. If something in this file is ambiguous, choose the simplest option that keeps the shop owner's experience fast and trustworthy, and note the decision in `DECISIONS.md`.

---

## 1. Product context

**BolMunim** ("bol" means speak, "munim" is the traditional accountant) is a voice-first operating system for India's kirana (neighbourhood grocery) stores. The owner runs the shop's credit book (khata), stock, collections, customer orders and daily accounts by speaking in Hindi, Hinglish or a regional language. They never need to type.

**One-line pitch:** Bolo, aur dukaan ka poora hisaab ho jaye.

**Core idea: one shared ledger.** Every spoken sentence is converted into structured data and written to one local database. A single sentence can update credit, stock and customer history together. For example, "Sharma ji ko 2 kilo cheeni udhaar di, 90 rupaye" records the credit, reduces sugar stock and adds to Sharma ji's purchase history in one confirmed action.

**Five modules, one app:**

| Module | Job |
|---|---|
| **Bol-Khata** | Voice ledger: credit, repayments, sales, expenses |
| **Bol-Vasooli** | Collections: reminders, repayment trust score |
| **Bol-Stock** | Inventory, expiry, missed demand, suppliers |
| **Bol-Order** | Customer voice orders, bills, delivery tracking |
| **Bol-Hisaab** | Insights, day close, reports, financial passport |

---

## 2. Users and constraints

### Primary user: the kirana owner
- Aged 35 to 60, in cities, Tier 2/3 towns and villages. Often not fluent in English.
- Stands at a counter 12+ hours a day. Hands are busy weighing, packing and handling cash. Customers interrupt constantly.
- Comfortable with phone calls and WhatsApp voice notes. Not comfortable typing, especially in Indic scripts.
- Uses a low-end Android phone (2 to 3 GB RAM) with patchy internet.
- Speaks Hindi, Hinglish, Tamil, Kannada or Marathi, mixing English words ("balance", "stock", "order") mid-sentence, often with strong regional accents.

### Secondary users
- **Family members and helpers** who share the counter.
- **Customers** who send orders by voice and receive reminders in their own language.
- **Wholesalers** who receive structured orders.
- **Lenders** who can read a verified income summary.

### Hard constraints that shape every decision
| Constraint | Consequence |
|---|---|
| Hands busy | Every action is doable by voice. Taps are only a fallback. |
| Time-poor | Logging an entry must take under 5 seconds from speech to saved. |
| Low trust in "digital" tools | Always read back before saving. Always allow undo. Show the owner their data and let them export or delete it. |
| Patchy internet | Data and UI work offline. Voice degrades gracefully (Section 10.2). |
| Low-end phones | Small bundle, no heavy libraries, large touch targets, no continuous animation. |
| Multiple languages | All UI text and spoken replies exist in Hindi, English, Tamil, Kannada and Marathi. |

---

## 3. Non-negotiable product principles

1. **Voice is the interface, not a feature.** The home screen is a microphone. Typing is never required anywhere.
2. **Confirm before commit.** Every ledger write is read back (spoken and shown) and needs a "haan" (yes) or tap before saving. Queries need no confirmation.
3. **Never guess money.** If the amount or customer is unclear, ask. Never save a guessed number.
4. **Everything is traceable.** Every entry stores the transcript, timestamp, confidence and who entered it. This settles disputes ("I only took 200, not 350").
5. **Undo always works.** A 10-second Undo button after every save, plus an Entry History where any entry can be reversed.
6. **The owner owns the data.** Export (JSON and CSV) and delete-all are always available. No hidden fees, no lock-in.
7. **Polite to customers.** Reminders are respectful, in the customer's language, and quote the exact recorded amount and date.
8. **Honest about limits.** Where the prototype simulates something (WhatsApp sending, bank verification), label it clearly.

---

## 4. Tech stack

| Layer | Choice | Notes |
|---|---|---|
| App framework | **Next.js (App Router) + TypeScript** | Installable PWA. Mobile-first, design for a 360 px wide screen. |
| Styling | **Tailwind CSS** with design tokens (Section 11.1) | No heavy component libraries. |
| Local database | **IndexedDB via Dexie** | Source of truth on the device. Offline-first. |
| Cloud (optional) | **Supabase (Postgres)** | Used only for sync backup and the public customer order inbox (Section 9.4). App must fully work without it. |
| Speech to text (live) | **Web Speech API** (`SpeechRecognition`) with `hi-IN` default, plus `en-IN`, `ta-IN`, `kn-IN`, `mr-IN` | Behind an `SttProvider` interface. |
| Speech to text (audio files) | Server route calling a configurable STT provider (Sarvam, Whisper API or similar) | Needed for customer voice-note files. Behind the same interface. |
| Understanding | **LLM with structured JSON output** via a server route `/api/parse` | Provider-agnostic `LlmProvider` interface, model set by `LLM_MODEL` env var. |
| Fast path parser | Deterministic **rule parser** in TypeScript | Handles common patterns with no network call. Also the offline fallback. |
| Text to speech | **Web `speechSynthesis`** with matching language voice | Behind a `TtsProvider` interface so a server TTS can be added. |
| PDF and print | Print-optimised HTML plus `window.print()`; lazy-load `jspdf` only if needed | Keep the main bundle small. |
| Tests | **Vitest** for unit tests, **Playwright** for end-to-end | Golden utterances in Section 16. |

**Environment variables** (create `.env.example`):
```
LLM_PROVIDER=anthropic
LLM_API_KEY=
LLM_MODEL=
STT_FILE_PROVIDER=
STT_FILE_API_KEY=
SUPABASE_URL=
SUPABASE_ANON_KEY=
NEXT_PUBLIC_DEFAULT_LANG=hi
```
All API keys are used **server-side only** inside API routes. Never expose them to the browser.

**Graceful mode with no keys:** If `LLM_API_KEY` is missing, the app uses the rule parser only and shows a small "Basic mode" badge in Settings. The demo must still work for the core flows.

---

## 5. System architecture

```
                        +----------------------------------------------+
                        |                 PWA (Next.js)                |
                        |                                              |
  Owner speaks  ------> |  Voice Layer                                 |
                        |   - Mic capture, VAD (silence detection)     |
                        |   - SttProvider (Web Speech / file STT)      |
                        |   - TtsProvider (speechSynthesis)            |
                        |                                              |
                        |  Understanding Layer                         |
                        |   - Normaliser (numbers, units, script)      |
                        |   - RuleParser (fast path, offline)          |
                        |   - /api/parse -> LLM (fallback path)        |
                        |   - Entity Resolver (fuzzy names/items)      |
                        |                                              |
                        |  Dialogue Manager (state machine)            |
                        |   - confirm, disambiguate, ask missing slot  |
                        |   - risk rules, undo window                  |
                        |                                              |
                        |  Domain Services                             |
                        |   Khata | Vasooli | Stock | Order | Hisaab   |
                        |   (all read/write ONE shared ledger)         |
                        |                                              |
                        |  Data Layer                                  |
                        |   - Dexie (IndexedDB) append-only ledger     |
                        |   - Outbox / sync queue                      |
                        |                                              |
                        |  UI: Home | Ledger | Stock | Orders | Hisaab |
                        +-------------+--------------------------------+
                                      | (when online)
              +-----------------------+------------------------+
              |                       |                        |
        /api/parse              /api/stt-file            /api/sync, /api/inbox
        (LLM, server key)       (audio file STT)         (Supabase: backup +
                                                          public order inbox)

  Outbound (Preview): wa.me deep links for WhatsApp reminders, bills and supplier orders
  Public page:  /order/[shopSlug]  -> customer speaks an order -> owner's inbox
```

**Key architectural rules**
- **Local first.** The Dexie database is the source of truth. Cloud is optional backup and the channel for customer orders.
- **One pipeline for all voice.** Owner commands, customer voice notes and the public order page all go through the same Normaliser, Parser, Resolver and Dialogue Manager. Do not build separate parsing code per module.
- **Domain services are pure and testable.** Each service takes a validated intent and returns ledger writes plus a reply key. No UI code inside services.
- **Replies are templates.** The Dialogue Manager returns a `replyKey` plus params. The i18n layer renders text and the TtsProvider speaks it.

---

## 6. Voice pipeline and dialogue state machine

### 6.1 Pipeline (target: speech end to confirmation card in under 2.5 seconds on 4G)

1. **Capture.** Tap the mic (or say the wake action by tapping once). Show listening state. Use silence detection (about 1.2 s of silence ends the utterance). A long-press mic gives "keep listening" mode up to 30 s for long orders.
2. **STT.** Get transcript plus confidence. If the browser returns alternatives, keep the top 3.
3. **Normalise.**
   - Convert Hindi and English number words to digits (see 6.3).
   - Normalise units (kilo, kg, kilogram to `kg`; gram, gm to `g`; litre, ltr to `l`; packet, pkt to `packet`; darjan, dozen to `dozen`; nag, piece to `pcs`).
   - Treat Devanagari and Roman script as equivalent. Lowercase, strip honorific variants (ji, bhaiya) for matching but keep them for display.
4. **Parse.** Run `RuleParser` first. If it returns confidence of at least 0.85 and all entities resolve, use it. Otherwise call `/api/parse` (LLM). If offline or the call fails, use the best rule result if confidence is at least 0.6, else ask the user to repeat.
5. **Resolve entities.** Fuzzy-match customer, item and supplier names against the local database (Section 6.4).
6. **Risk check and slot check** (Section 6.5). Decide whether to confirm, ask for a missing slot, or disambiguate.
7. **Respond.** Show a large confirmation card and speak the read-back. Wait for yes or no (voice or tap).
8. **Commit.** On yes, run the domain service inside one Dexie transaction. Play a short chime, show the "written into the khata" animation, speak a short "Likh liya" and start the 10-second Undo window.
9. **Log.** Store every utterance in `VoiceLog` with transcript, parsed result, confidence and outcome.

### 6.2 Dialogue state machine

States: `IDLE`, `LISTENING`, `PROCESSING`, `AWAITING_CONFIRM`, `AWAITING_DISAMBIGUATION`, `AWAITING_SLOT`, `SPEAKING`, `UNDO_WINDOW`, `ERROR`.

| From | Event | To | Behaviour |
|---|---|---|---|
| IDLE | mic tap | LISTENING | Show waveform, start STT |
| LISTENING | utterance ended | PROCESSING | Show "Samajh raha hoon..." |
| PROCESSING | query intent | SPEAKING | Answer and show result card. No confirmation. |
| PROCESSING | write intent, complete | AWAITING_CONFIRM | Read-back card with Haan and Nahi |
| PROCESSING | ambiguity | AWAITING_DISAMBIGUATION | Two or three big buttons, also answerable by voice |
| PROCESSING | slot missing | AWAITING_SLOT | Ask one question only ("Kitne rupaye?") |
| PROCESSING | low confidence | ERROR | "Awaaz saaf nahi aayi, dobara boliye." |
| AWAITING_CONFIRM | "haan", "sahi", "theek hai", "ok" or tap | UNDO_WINDOW | Commit |
| AWAITING_CONFIRM | "nahi", "galat", "cancel" or tap | IDLE | Discard, say "Theek hai, cancel." |
| AWAITING_CONFIRM | correction ("nahi, 300") | PROCESSING | Re-parse as an amendment to the pending intent |
| AWAITING_* | 8 s silence | IDLE | Cancel pending, say "Cancel kar diya." |
| ERROR | second failure in a row | IDLE | Show the fallback input (Section 11.6) |
| UNDO_WINDOW | "undo", "wapas" or tap | IDLE | Reverse the last entry |

**Barge-in:** if the owner taps the mic while the app is speaking, stop speech immediately and listen.

### 6.3 Number and quantity normalisation (must be unit-tested)

| Spoken | Value |
|---|---|
| teen sau pachas, 350 | 350 |
| saadhe teen sau | 350 |
| dedh sau | 150 |
| dhai sau | 250 |
| sawa sau | 125 |
| paune do sau | 175 |
| paanch sau | 500 |
| do hazaar paanch sau | 2500 |
| dedh kilo | 1.5 kg |
| aadha kilo, aadha litre | 0.5 |
| ek darjan | 12 pcs |
| paanch sau gram | 500 g |

Also handle "rupaye", "rupees", "rs", "₹" and bare numbers. For Tamil, Kannada and Marathi number words, rely on the LLM path and on digits already produced by the STT engine, and add the most common words (ondru, eradu, ek, don) to the normaliser as a stretch goal.

### 6.4 Entity resolution

- **Customers:** fuzzy match on a normalised phonetic key (strip vowels variance, ji/bhai/bhaiya, double letters), using Levenshtein or Jaro-Winkler. Spoken "Sarma ji", "Sharmaji" and "Sharma ji" must all match "Sharma ji".
- **Thresholds:** score at least 0.85 and a unique best match: use it. Two candidates within 0.1 of each other: **disambiguate** ("Sharma ji ya Verma ji?"). Best score below 0.6: treat as a **new customer** and ask "Naya customer Gupta ji, jodun?".
- **Items:** same approach, plus a synonym table (cheeni = sugar, chawal = rice, tel = oil, atta = flour, namak = salt, doodh = milk). Unknown items are created on the fly after confirmation ("Naya item Maggi, jodun?"). Loose items (dal, rice, oil) use `kg` or `l`; packed items use `packet`, `pcs`.
- **Suppliers:** same approach.
- **Context bias:** recently mentioned customers and the most frequent customers are ranked higher when scores are close.

### 6.5 Risk and slot rules

| Case | Rule |
|---|---|
| Query intents | No confirmation |
| Ledger write | Confirm |
| Missing amount or customer | Ask one question for the missing slot, never guess |
| Amount of 0, or above Rs. 10,000 (configurable) | Re-confirm with the amount spelled out ("das hazaar rupaye, sahi?") |
| Bulk action (reminders, status updates for several people) | Confirm with the count ("5 logon ko reminder bhejun?") |
| Payment larger than the customer's balance | Ask "Balance sirf 150 hai. 150 hi likhun, ya advance?" |
| Two intents in one sentence | Handle both, confirm once with one combined read-back |
| **Optional "Fast mode"** (Settings, off by default) | For credit or payment up to Rs. 500, exact customer match, confidence at least 0.9: skip confirmation, speak "Likh liya", keep the 10 s undo |

---

## 7. Intent catalogue and parse contract

### 7.1 Parse result (returned by both RuleParser and `/api/parse`)

```ts
type Lang = 'hi' | 'en' | 'ta' | 'kn' | 'mr';

interface ParseResult {
  transcript: string;
  language: Lang | 'mixed';
  confidence: number;                 // 0..1 overall
  intents: Intent[];                  // one utterance may hold several
  needsClarification?: { slot: string; question_key: string; options?: string[] };
}

interface Intent {
  type: IntentType;
  confidence: number;
  slots: Record<string, unknown>;     // see 7.2
}
```

### 7.2 Intents and slots

| Module | Intent | Slots | Example utterance |
|---|---|---|---|
| Khata | `ADD_CREDIT` | customer, amount, items?[{name, qty, unit}], note? | "Sharma ji ke 350 udhaar likho" |
| Khata | `RECORD_PAYMENT` | customer, amount, mode (cash or upi) | "Sharma ji ne 200 diye" |
| Khata | `RECORD_SALE` | items[{name, qty, unit, line_total?}], total?, mode (cash, upi), customer? | "Aaj 12 packet Maggi bika, 168 cash" |
| Khata | `RECORD_EXPENSE` | category (rent, electricity, salary, transport, other), amount, mode, note? | "Bijli bill 1800 diya" |
| Khata | `PERSONAL_WITHDRAWAL` | amount, note? | "Ghar ke liye 500 nikale" |
| Khata | `QUERY_BALANCE` | customer | "Sharma ji ka kitna baaki hai?" |
| Khata | `QUERY_PENDING` | min_days?, min_amount? | "Kiska kitna baaki hai?" |
| Khata | `SET_CUSTOMER_INFO` | customer, phone?, language?, credit_limit? | "Gupta ji ka number 9876543210" |
| Khata | `HELPER_EVENT` | helper, type (advance, absent, present), amount?, date? | "Raju ko 500 advance diya" |
| Vasooli | `SEND_REMINDERS` | min_days?, customers?[], tone? | "7 din se zyada baaki walon ko yaad dilao" |
| Vasooli | `PROMISE_TO_PAY` | customer, date, amount? | "Verma ji ne kaha Friday ko denge" |
| Vasooli | `WRITE_OFF` | customer, amount | "Gupta ji ka 300 write off karo" |
| Vasooli | `SET_CREDIT_LIMIT` | customer, amount | "Sharma ji ki limit 1000 rakho" |
| Vasooli | `OPT_OUT_REMINDERS` | customer | "Verma ji ko reminder mat bhejo" |
| Stock | `SET_STOCK` | item, qty, unit | "Atta ka stock 12 bag hai" |
| Stock | `SET_LOW_STOCK_LEVEL` | item, qty | "Atta 5 se kam ho to batana" |
| Stock | `MARK_LOW_STOCK` | item | "Maggi khatam" |
| Stock | `SET_EXPIRY` | item, expiry_date, qty? | "Dahi ka expiry 28 tarikh" |
| Stock | `LOG_MISSED_DEMAND` | item_or_brand | "Ek customer Sunfeast maang raha tha" |
| Stock | `CREATE_SUPPLIER_ORDER` | supplier, lines[{item, qty, unit}] | "Atta kam hai, Ramesh ko 5 bag ka order bhejo" |
| Stock | `RECEIVE_DELIVERY` | supplier?, lines[{item, qty, unit}], amount?, mode? | "Order aa gaya, 4 bag atta" |
| Stock | `SUPPLIER_PAYMENT` | supplier, amount, mode | "Ramesh ko 2000 diye" |
| Stock | `UPDATE_PRICE` | item, cost?, mrp?, selling?, supplier? | "Atta ka rate 42 se 45 hua, Ramesh ke yahan" |
| Stock | `RECORD_SCHEME` | supplier, item, buy_qty, free_qty, valid_till? | "Ramesh ki scheme: 10 atta pe 1 free" |
| Stock | `QUERY_STOCK` | item? or filter (low, expiring, dead) | "Kya kya kam hai?" |
| Stock | `QUERY_PRICE_COMPARE` | item | "Atta kis se sasta hai?" |
| Order | `CREATE_ORDER` | customer, lines[{item, qty, unit}], delivery? | "Gupta ji ka order: 2 kilo chawal, 1 Surf Excel" |
| Order | `UPDATE_ORDER_STATUS` | order_ref (customer or number), status | "Gupta ji ka order nikal gaya" |
| Order | `REPEAT_ORDER` | customer | "Gupta ji ka pichla order dubara" |
| Hisaab | `QUERY_PROFIT` | period (today, yesterday, week, month) | "Aaj ka profit kitna?" |
| Hisaab | `QUERY_SALES` | period | "Is hafte kitna bika?" |
| Hisaab | `QUERY_TOP_ITEMS` | period, metric (qty, revenue, profit), limit? | "Is hafte sabse zyada kya bika?" |
| Hisaab | `QUERY_PEAK_HOURS` | period? | "Sabse zyada bheed kab hoti hai?" |
| Hisaab | `QUERY_EXPENSES` | period, category? | "Is mahine kharcha kitna hua?" |
| Hisaab | `DAY_CLOSE` | cash_counted?, upi_total?, opening_cash? | "Din ka hisaab band karo. Cash 4200, UPI 6100" |
| Hisaab | `EXPORT_REPORT` | type (gst_summary, passport, invoice, statement), period?, customer? | "Is mahine ka GST summary banao" |
| Hisaab | `SET_LICENSE_REMINDER` | license_type, due_date | "FSSAI renewal 15 March ko yaad dilana" |
| System | `UNDO`, `CONFIRM_YES`, `CONFIRM_NO`, `CANCEL`, `REPEAT`, `HELP`, `SWITCH_LANGUAGE`, `UNKNOWN` | none | "undo", "haan", "nahi", "dobara bolo" |

### 7.3 Rules for the LLM parse route (`/api/parse`)

Request: `{ transcript, lang_hint, today (ISO date), context: { customers: [top 50 names], items: [top 80 names], suppliers: [names] } }`.

System prompt (store as `prompts/parse.system.md`):
```
You convert a shopkeeper's spoken sentence (Hindi, Hinglish, Tamil, Kannada, Marathi or English, often mixed)
into JSON that matches the ParseResult schema. Output JSON only, no prose.
Rules:
- Amounts are in rupees; return amount_paise as an integer (rupees x 100).
- Convert spoken numbers to digits (dedh sau = 150, saadhe teen sau = 350, paune do sau = 175).
- Use only names from the provided context when a close match exists. Otherwise return the name as spoken.
- Never invent an amount, quantity or name. If one is missing, set needsClarification with the missing slot.
- One sentence may contain several intents (for example a sale and a credit). Return all of them.
- "udhaar", "baaki", "likho" with a person and amount means ADD_CREDIT. "ne diye", "ne diya", "jama" means RECORD_PAYMENT.
- Resolve relative dates (kal, parso, Friday, 28 tarikh) using the provided today date.
- Lower the confidence if the transcript looks garbled or the numbers are inconsistent.
```
Validate the LLM output with a Zod schema. If validation fails, retry once, then fall back to the rule parser result or ask the user to repeat. Send only names and the transcript to the LLM. Never send phone numbers, balances or full ledger data.

---

## 8. Data model (Dexie / IndexedDB, mirrored to Postgres for sync)

All ids are ULIDs. All money is integer **paise**. All timestamps are ISO strings in UTC, shown in local time (Asia/Kolkata by default).

```ts
type Unit = 'kg' | 'g' | 'l' | 'ml' | 'pcs' | 'packet' | 'bag' | 'dozen' | 'box';

interface Shop {
  id; name; ownerName; phone?; address?; gstin?; upiId?; slug;        // slug is used in /order/[slug]
  language: Lang; openingCashPaise: number;
  settings: {
    fastMode: boolean; highAmountThresholdPaise: number;               // default 1000000
    overdueAfterDays: number;                                          // default 7
    reminderQuietHours: { from: '21:00'; to: '08:00' };
    maxRemindersPerWeek: number;                                       // default 1
    voiceRate: number;                                                 // TTS speed, default 0.9
    targetMarginPct: number;                                           // default 15
  };
}

interface Profile { id; name; role: 'owner' | 'helper' }               // for enteredBy

interface Customer {
  id; name; aliases: string[]; phone?; language: Lang;
  creditLimitPaise?: number; remindersOptOut: boolean;
  promiseToPay?: { date: string; amountPaise?: number };
  createdAt; archived: boolean;
}

interface Item {
  id; name; aliases: string[]; category?; unit: Unit;
  trackStock: boolean; costPaise?: number; sellingPaise?: number; mrpPaise?: number;
  gstRatePct?: number; lowStockLevel?: number; preferredSupplierId?: ID;
  unitConversions?: Partial<Record<Unit, number>>;                    // e.g. atta: { bag: 10 } means 1 bag = 10 base units (kg)
  createdAt;
}

interface LedgerEntry {                    // APPEND-ONLY. The heart of the app.
  id; groupId;                             // groupId links all entries created from one utterance
  type: 'CREDIT_GIVEN' | 'PAYMENT_RECEIVED' | 'SALE' | 'EXPENSE' | 'PERSONAL_WITHDRAWAL'
      | 'SUPPLIER_PURCHASE' | 'SUPPLIER_PAYMENT' | 'WRITE_OFF' | 'HELPER_ADVANCE';
  amountPaise: number;
  mode?: 'cash' | 'upi' | 'credit';
  customerId?; supplierId?; helperId?;
  category?: 'rent' | 'electricity' | 'salary' | 'transport' | 'other';
  lines?: { itemId; qty: number; unit: Unit; linePaise: number }[];
  upiVerified?: boolean;                   // owner confirmed the money arrived
  note?; at: string; enteredBy: ID;
  voiceLogId?: ID;                         // the utterance that created it
  reversalOf?: ID; reversedBy?: ID;        // undo and edit are done by reversal
}

interface StockMovement { id; itemId; qtyDelta: number; reason: 'SALE' | 'ORDER' | 'PURCHASE' | 'COUNT_ADJUST' | 'SHRINKAGE' | 'RETURN' | 'OPENING'; refId?; at }
interface StockBatch    { id; itemId; qty: number; expiryDate: string; receivedAt }
interface MissedDemand  { id; rawName; itemId?; customerId?; at }

interface Supplier      { id; name; aliases: string[]; phone?; language: Lang }
interface SupplierQuote { id; supplierId; itemId; ratePaise: number; unit: Unit; quotedAt }
interface Scheme        { id; supplierId; itemId; buyQty: number; freeQty: number; validTill?: string }
interface SupplierOrder {
  id; supplierId; lines: { itemId; qty: number; unit: Unit }[];
  status: 'DRAFT' | 'SENT' | 'PARTIALLY_RECEIVED' | 'RECEIVED'; createdAt; sentAt?;
  receipts: { at: string; lines: { itemId; qty: number }[]; mismatches: { itemId; ordered: number; received: number }[] }[];
}

interface CustomerOrder {
  id; customerId?; customerNameRaw: string;
  source: 'owner_voice' | 'voice_note' | 'public_link' | 'sample';
  transcript: string; audioRef?: string;
  lines: { itemId?; rawName: string; qty: number; unit: Unit; pricePaise?: number; status: 'matched' | 'needs_price' | 'out_of_stock' | 'unknown_item' }[];
  deliveryRequired: boolean; deliveryChargePaise: number; totalPaise: number;
  paymentMode: 'cash' | 'upi' | 'credit' | 'pending';
  status: 'NEW' | 'CONFIRMED' | 'PACKED' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'PAID' | 'CANCELLED';
  statusHistory: { status; at; by }[]; assignedHelperId?; createdAt;
}

interface Reminder   { id; customerId; amountPaise; asOf; tone: 1 | 2; language: Lang; text; status: 'DRAFT' | 'SENT_MARKED' | 'SKIPPED'; createdAt }
interface DayClose   { id; date; openingCashPaise; expectedCashPaise; countedCashPaise; expectedUpiPaise; reportedUpiPaise; diffCashPaise; diffUpiPaise; note?; closedAt }
interface LicenseReminder { id; type: 'FSSAI' | 'SHOP_ACT' | 'TRADE' | 'GST' | 'OTHER'; dueDate; remindDaysBefore: number[] }
interface Helper     { id; name; monthlySalaryPaise?; active: boolean }
interface HelperEvent { id; helperId; type: 'ADVANCE' | 'ABSENT' | 'PRESENT'; amountPaise?; date }
interface VoiceLog   { id; at; transcript; lang; parsed: ParseResult; outcome: 'saved' | 'cancelled' | 'error' | 'query'; confidence; source: 'mic' | 'debug_input' | 'voice_note' | 'public_link' }
interface PendingVoice { id; blob: Blob; lang: Lang; createdAt; status: 'queued' | 'processed' | 'failed' }
interface SyncOutbox { id; table; op: 'put' | 'delete'; payload; createdAt; attempts: number }
```

### 8.1 Derived values (implement as pure functions with unit tests)

- **Active entry:** `!reversedBy && !reversalOf`. All calculations ignore inactive entries.
- **Customer balance:** sum of `CREDIT_GIVEN` minus sum of `PAYMENT_RECEIVED` minus sum of `WRITE_OFF` for that customer.
- **FIFO ageing:** apply payments to the oldest credits first. A credit is **overdue** when its remaining amount is unpaid after `overdueAfterDays`. The customer's overdue age is the age of their oldest unpaid credit.
- **Revenue (accrual):** `SALE` + `CREDIT_GIVEN`. Payments received are not revenue.
- **Gross profit:** sum of `linePaise - costPaise x qty` over sale lines where cost is known. If some lines have no cost, report profit for known-cost lines and state the percentage of sales without a cost. Queue a "Maggi ka kharid rate kya hai?" question (see 9.5).
- **Net profit:** gross profit minus `EXPENSE` entries minus `WRITE_OFF` entries. `PERSONAL_WITHDRAWAL` is **not** an expense. `SUPPLIER_PURCHASE` is not an expense (cost of goods is captured in gross profit).
- **Expected cash:** opening cash + cash `SALE` + cash `PAYMENT_RECEIVED` - cash `EXPENSE` - `PERSONAL_WITHDRAWAL` - cash `SUPPLIER_PURCHASE` and `SUPPLIER_PAYMENT`.
- **Expected UPI:** UPI `SALE` + UPI `PAYMENT_RECEIVED` - UPI expenses and supplier payments.
- **Supplier payable:** credit `SUPPLIER_PURCHASE` minus `SUPPLIER_PAYMENT`.
- **Stock on hand:** sum of `StockMovement.qtyDelta` per item. If an item has no opening movement, stock is "unknown" and is never shown as zero.
- **Trust score (0 to 100):** start at 100. Subtract `min(40, averageDaysToRepay x 1.5)`. Subtract `40 x (share of outstanding credit that is overdue)`. Subtract 20 if fewer than half of past credits were cleared within 14 days. **Green** is 70 or more, **amber** 40 to 69, **red** below 40. Customers with fewer than 3 credits show a neutral "Naya" badge.

---

## 9. Module specifications

Each module lists its features, voice commands, exact behaviour and business rules. Build every feature listed. Spoken replies shown here are Hindi examples; all must exist in all five languages (Section 15).

### 9.1 Bol-Khata (voice ledger)

**Purpose:** record credit, repayments, sales and expenses by speaking, with read-back, history and dispute proof.

| ID | Feature | Behaviour |
|---|---|---|
| K1 | **Add credit (udhaar)** | "Sharma ji ke 350 udhaar likho" gives the read-back "Sharma ji, 350 rupaye udhaar, sahi?". On yes: create `CREDIT_GIVEN`, update the balance, speak "Likh liya. Sharma ji ka total baaki 500." If items are mentioned ("2 kilo cheeni, 90 udhaar"), also add the lines, reduce stock and add to purchase history in the same group. Before saving, run the **credit warning** from V7. |
| K2 | **Record payment** | "Sharma ji ne 200 diye" gives "Sharma ji se 200 rupaye mile, ab 150 baaki. Sahi?". Mode defaults to cash. "UPI se" sets `upi`. For UPI, after saving ask "Paisa aa gaya? Haan ya nahi?" and store `upiVerified` (this is the fake-screenshot safeguard, see 9.5 H4). Payments are allocated FIFO. |
| K3 | **Record sale** | "Aaj 12 packet Maggi bika, 168 cash" or "do kilo cheeni 90 rupaye UPI". Multi-item in one sentence is supported ("do kilo chawal aur ek packet namak, total 150"). If no amount is spoken and the item has a selling price, compute it and read it back. Reduce stock. A bare sale with no customer is anonymous. |
| K4 | **Record expense** | "Bijli bill 1800 diya", "helper ko 6000 tankhwah", "transport 300". Category is inferred (bijli = electricity, kiraya = rent, tankhwah or salary = salary, gaadi or transport = transport), otherwise `other`. Read back with the category. |
| K5 | **Personal withdrawal** | "Ghar ke liye 500 nikale" is saved as `PERSONAL_WITHDRAWAL`, kept separate from shop expenses, which fixes personal and shop money mixing. |
| K6 | **Balance query** | "Sharma ji ka kitna baaki?" speaks the balance and shows the customer page with the last 5 entries. No confirmation needed. |
| K7 | **Pending list** | "Kiska kitna baaki hai?" shows debtors sorted by amount then age with trust colour, and speaks the top 3. |
| K8 | **Entry history and undo** | Home shows today's entries. Each entry opens a detail with the transcript, timestamp, confidence and a "Voice-confirmed" badge. "Undo" or the Undo button creates a reversal. "Pichli entry galat thi, 300 hona chahiye" reverses the last entry and starts an amended one. |
| K9 | **Customer details by voice** | "Gupta ji ka number 9876543210" (digits are read back in groups: "98765 43210, sahi?"). "Gupta ji ko Tamil mein reminder bhejna" sets the language. New customers are added only after the owner confirms the name. |
| K10 | **Dispute proof and statement** | The customer page shows every entry with date, time, amount, items and the "Voice-confirmed" badge. "Sharma ji ka hisaab bhejo" generates a statement and opens a WhatsApp Preview with the dated list. |
| K11 | **Helper tracking** | "Raju ko 500 advance diya" creates `HELPER_ADVANCE` and a `HelperEvent`. "Raju aaj nahi aaya" logs absence. "Raju ka hisaab" lists advances, absences and the suggested salary after advances. |
| K12 | **Who is speaking** | A small switch in the header selects the active profile (owner or a named helper) so `enteredBy` is correct. No passwords. |

**Edge cases to handle:** two customers with similar names (disambiguate), amount spoken twice, corrections mid-confirmation ("nahi, 300"), a sale and a credit in one sentence, negative or zero amounts, duplicate entry detection (same customer, same amount, within 30 seconds: ask "Abhi hi likha tha. Dobara likhun?").

### 9.2 Bol-Vasooli (collections agent)

**Purpose:** get paid on time without awkward conversations, and lend more safely.

| ID | Feature | Behaviour |
|---|---|---|
| V1 | **Collections dashboard** | Total receivable, overdue amount, promised this week, recovered this month, and the top 5 overdue customers with colour badges. |
| V2 | **Voice-triggered reminders** | "7 din se zyada baaki walon ko yaad dilao" selects customers whose overdue age is at least 7 days, excluding opt-outs, those under a promise-to-pay date and those already reminded within `maxRemindersPerWeek`. Speak "5 logon ko yaad dilana hai, bhejun?". On yes, open the **Reminder Preview** (V3). Also supports "Sharma ji ko yaad dilao" and "Sabko yaad dilao". |
| V3 | **Reminder Preview** | A list of generated messages, one per customer, in each customer's language, using fixed templates (Section 15.2). Each message includes the shop name, the exact amount, and the date of the oldest unpaid entry. If the shop has a UPI ID, add a `upi://pay?...` link with the amount. Per message: **Send** (opens `https://wa.me/<number>?text=...`), **Play** (speaks the message with TTS) and **Skip**. Tapping Send marks it `SENT_MARKED`. Label the screen "Preview: WhatsApp se bhejein". |
| V4 | **Tone levels** | Level 1 is friendly. Level 2, used only for a second reminder at least 7 days after the first, is firm but polite. Never threatening. |
| V5 | **Respect rules** | No messages between 21:00 and 08:00 (queue them as drafts). Maximum `maxRemindersPerWeek` per customer. "Verma ji ko reminder mat bhejo" sets the opt-out. |
| V6 | **Promise to pay** | "Verma ji ne kaha Friday ko denge" stores the date, shows a "Friday ko dega" chip, and pauses reminders until the day after. If unpaid after the date, flag it in red on the dashboard. |
| V7 | **Trust score and credit warning** | Colour badges everywhere a customer is shown. When adding credit, if the customer is red, has an overdue balance, or would exceed their credit limit, speak a gentle warning first: "Sharma ji ka 600 pehle se baaki hai, 21 din se. Phir bhi likhun?". The owner can say yes. This is a nudge, never a block. |
| V8 | **Credit limits** | "Sharma ji ki limit 1000 rakho" stores `creditLimitPaise`. |
| V9 | **Write off** | "Gupta ji ka 300 write off karo" creates `WRITE_OFF` after confirmation. It reduces the receivable and counts as a loss in net profit. |
| V10 | **Spoken summary** | "Vasooli ka haal batao" speaks: total baaki, how much is overdue, and the three biggest names. |

**Honest limit (state it in the UI help):** the prototype cannot attach an audio file to a WhatsApp message. "Play" speaks the reminder on the owner's phone for review. Sending real voice notes needs the WhatsApp Business API (Section 19).

### 9.3 Bol-Stock (inventory and suppliers)

**Purpose:** never run out unnoticed, never over-stock, never miss an expiry, and order and receive stock by voice.

| ID | Feature | Behaviour |
|---|---|---|
| S1 | **Automatic stock movement** | Every sale or credit sale with items reduces stock. Items with unknown stock never go negative; show "stock pata nahi" and add a setup question. |
| S2 | **Stock count by voice** | "Atta ka stock 12 bag hai" sets stock. If it differs from the computed stock, create a `COUNT_ADJUST` movement and, when stock is lower than expected, log the gap as `SHRINKAGE` and speak "Hisaab se 15 bag hona chahiye tha, 3 bag kam hain." (Partially addresses theft and loss, see Section 19.) |
| S3 | **Low-stock alerts** | Threshold per item from `SET_LOW_STOCK_LEVEL`, or by default 3 days of average sales once 7 days of sales data exist. "Maggi khatam" marks stock as 0 and lists it. Home shows a "Kam hai" strip. "Kya kya kam hai?" speaks the top 5. |
| S4 | **Expiry tracking** | "Dahi ka expiry 28 tarikh" creates a `StockBatch`. Alert 7 days and 2 days before, on Home and as a spoken line at the first mic tap of the day. "Expiry kitna aane wala hai?" lists items by date. |
| S5 | **Missed demand** | "Ek customer Sunfeast maang raha tha" creates `MissedDemand`. "Kya maangte hain jo nahi hai?" shows the weekly ranking. Items asked for 3 or more times in a week get a "Rakhna chahiye?" chip. |
| S6 | **Supplier orders** | "Atta kam hai, Ramesh ko 5 bag ka order bhejo" creates a DRAFT `SupplierOrder`, reads it back, and on yes opens a WhatsApp Preview with a clean itemised list. If a scheme exists (S10), mention it: "Ramesh ke yahan 10 pe 1 free hai. 10 le lun?". |
| S7 | **Reorder all** | A "Order banao" button groups all low-stock items by preferred supplier into draft orders. Voice: "Jo kam hai sab ka order banao". |
| S8 | **Receive delivery** | "Order aa gaya, 4 bag atta" compares against the open order, speaks "5 mangaye the, 4 aaye. 1 kam, mismatch likhun?". Updates stock, marks the order `PARTIALLY_RECEIVED` or `RECEIVED`, and logs `SUPPLIER_PURCHASE` if an amount is given. |
| S9 | **Supplier ledger** | "Ramesh ko 2000 diye" creates `SUPPLIER_PAYMENT`. The supplier page shows payable, purchases, payments and the ordered-versus-received history. "Ramesh ka kitna dena hai?" speaks the payable. |
| S10 | **Prices and schemes** | "Atta ka rate 42 se 45 hua, Ramesh ke yahan" saves a `SupplierQuote` and updates cost. If the selling price is now below cost or the margin is under 5%, speak "Ab margin sirf 2 percent hai. Selling price badhayein?". "Ramesh ki scheme: 10 atta pe 1 free" saves a `Scheme`. |
| S11 | **Price comparison** | "Atta kis se sasta hai?" compares the latest quote per supplier and speaks the cheapest. |
| S12 | **Dead stock** | Items with stock on hand and no sale for 30 days are listed under "Nahi bik raha". "Kaunsa maal nahi bik raha?" speaks the top 5 with the cash value locked. |
| S13 | **Stock screen** | Tabs: Kam hai, Expiry, Nahi bik raha, Maang (missed demand), Suppliers. Search by voice. |

### 9.4 Bol-Order (customer voice orders, bills, delivery)

**Purpose:** turn WhatsApp voice notes and calls into structured orders and bills, track delivery, and give the shop a convenient ordering channel that competes with quick commerce.

| ID | Feature | Behaviour |
|---|---|---|
| O1 | **Owner-dictated order** | "Gupta ji ka order: 2 kilo chawal, ek Surf Excel, 1 litre tel, delivery karni hai" creates an order. Read back the lines and total before saving. |
| O2 | **Voice-note inbox** | An "Orders" screen has an inbox. Seed 3 sample incoming voice notes with transcripts (Section 14). Each has "Play" (TTS of the transcript, labelled sample), and **Add voice note**: upload an audio file (sent to `/api/stt-file`) or paste a transcript. The transcript goes through the normal pipeline and produces a draft order. |
| O3 | **Public order page** | `/order/[shopSlug]` is a lightweight page for customers: a big mic, a name and phone field (optional voice for name), the language selector. The customer speaks "2 kilo chawal, ek Surf Excel", sees the parsed list, can correct by voice or remove items, and taps **Order bhejo**. The order appears in the owner's inbox with source `public_link` and an alert chime on the owner's Home. Use `InboxStore` with `SupabaseInbox` (real) and `LocalDemoInbox` (BroadcastChannel, same browser, for demo without keys). Include a printable **QR poster** page (`/shop/qr`) and a "Share link on WhatsApp" button. |
| O4 | **Order parsing and pricing** | Match each line to an item and price it from `sellingPaise`. Status per line: `matched`, `needs_price` (ask "Surf Excel ka rate kya hai?" once, then store it), `out_of_stock` (warn, offer to remove or note), `unknown_item` (ask to add). The total is computed. |
| O5 | **Confirm and bill** | Owner says "theek hai" or taps Confirm. Reserve stock (create `ORDER` movements) and move to `CONFIRMED`. Generate an itemised bill and open a WhatsApp Preview to the customer. |
| O6 | **Status updates by voice** | "Gupta ji ka order pack ho gaya", "nikal gaya", "pahunch gaya", "paisa mil gaya". Statuses: NEW, CONFIRMED, PACKED, OUT_FOR_DELIVERY, DELIVERED, PAID. Cancelling returns reserved stock. |
| O7 | **Delivery board** | A column board by status with big cards. "Raju ko do" assigns the delivery to a helper. |
| O8 | **Payment to ledger** | At DELIVERED ask "Paisa mila ya udhaar?". Cash or UPI creates a `SALE` ledger entry. Credit creates `CREDIT_GIVEN` (with the credit warning from V7). Either way the lines update purchase history. |
| O9 | **Purchase history and repeat** | The customer page shows usual items and typical order gap. "Gupta ji ka pichla order dubara" copies the last order into a new draft. |
| O10 | **Retention nudges** | A "Yaad dilao" list suggests customers who usually reorder an item about now (for example, atta every 30 days and the last purchase was 28 days ago). Each suggestion has a message preview in the customer's language. A festival-aware list (see 9.5 H9) offers festival message previews such as "Diwali ke liye atta, tel aur sugar stock mein hai." |

**Honest limit:** receiving real customer WhatsApp voice notes automatically needs the WhatsApp Business API. In the prototype the owner adds a note (upload or paste) or customers use the public link (Section 19).

### 9.5 Bol-Hisaab (insights, day close, reports, finance)

**Purpose:** answer "kitna kamaya?" by voice, close the day in a minute, and turn the voice ledger into formal records.

| ID | Feature | Behaviour |
|---|---|---|
| H1 | **Spoken queries** | "Aaj ka profit kitna?" "Is hafte kitna bika?" "Sabse zyada kya bika?" "Is mahine kharcha kitna?" "Cash kitna hona chahiye?" Answers are one or two spoken sentences plus a card. Always state the period and, when relevant, the share of sales whose cost is unknown. |
| H2 | **Progressive cost capture** | When a sold item has no cost, queue a setup question and ask at a calm moment (for example at day close): "Maggi ka kharid rate kya hai?". The answer is saved and profit improves. Never block the owner for it. |
| H3 | **Day close by voice** | "Din ka hisaab band karo." Step 1: the app speaks "Aaj ka cash kitna hai?" Owner: "4200." Step 2: "UPI kitna aaya?" Owner: "6100." The app compares to expected cash and UPI and speaks the result: "Cash 150 rupaye kam hai. Dekhna chahenge kahan gadbad hai?" Show the list of cash entries to review. Save a `DayClose` with a note. Then ask for tomorrow's opening cash (default: today's counted cash minus withdrawals). Close takes under a minute. |
| H4 | **UPI verification (fake screenshot safeguard)** | When a UPI payment or sale is recorded, ask "Paisa aa gaya?". Entries not marked verified appear in a "Check karo" list at day close. Honest limit: real verification of bank credits needs an Android notification listener or a bank API, which is out of prototype scope (Section 19). |
| H5 | **Insight cards** | Best sellers (by quantity, revenue, profit), peak hours (a simple 24-bar chart drawn with SVG), weekly trend (SVG line), expense breakdown (bars), margin by item. No heavy charting library. |
| H6 | **Pricing guidance** | List items where selling price is below cost or margin is under 5%. Suggest a selling price of `cost x (1 + targetMarginPct)`. Label it "margin ke hisaab se", since the app has no competitor price data. |
| H7 | **Reports** | **GST-ready sales summary** for a period (daily and monthly totals, split by GST rate where an item has one, B2B and B2C if a GSTIN was entered). **Invoice** for a B2B customer: invoice number sequence, shop and customer GSTIN, lines, total. **Customer statement**. **CSV and JSON export** of all data. All as print-optimised pages. Add the line "Yeh summary hai, tax filing salah nahi" (a summary, not tax advice). |
| H8 | **Financial passport** | A one-page document for lenders or accountants: shop name, months of data, average monthly sales, average monthly expenses, estimated net profit, receivables and credit recovery rate, record consistency (share of days with at least one entry), and a note that the records are voice-captured and timestamped. Include the generation date and a clear disclaimer that this is shop-reported data and not a credit rating or loan approval. |
| H9 | **Seasonal hints** | A `festivals.json` file lists festival names (Diwali, Dhanteras, Eid, Holi, Pongal, Onam, Ganesh Chaturthi, Raksha Bandhan, Navratri and others) with category hints (for example sweets, dry fruits, oil, atta). **Dates must be verified against an official calendar before use; leave a clearly marked TODO and do not guess dates from memory.** Within 14 days of a festival, show "Tyohaar aa raha hai" with last year's sales for that period if data exists, otherwise just the category hints. |
| H10 | **Licence reminders** | "FSSAI renewal 15 March ko yaad dilana" creates a `LicenseReminder`. Alerts at 30, 7 and 1 days before, on Home and spoken at first mic tap. |
| H11 | **Weekly summary** | "Hafte ka summary" speaks sales, profit, biggest expense, total overdue and top item. |

---

## 10. Cross-cutting requirements

### 10.1 Languages and localisation
- UI and spoken replies in **Hindi (default), English, Tamil, Kannada, Marathi**. Use a typed `t(key, params)` function and one JSON file per language. No hard-coded strings in components.
- The owner can switch language by voice ("English mein bolo", "Tamil") or in Settings. The STT language follows the UI language, with `en-IN` as the alternative for code-mixed speech.
- Each customer has their own language, used for outbound messages and the public order page.
- Show money with Indian digit grouping (for example 1,23,456) and the ₹ sign. Use Western digits by default, with a Settings option for native digits. Provide `numberToWords` for Hindi and English (used for high-amount confirmation).
- Fonts: Mukta (Latin and Devanagari), Noto Sans Tamil, Noto Sans Kannada. Self-host, subset and `font-display: swap`. Always include system fallbacks.
- Translations for Tamil, Kannada and Marathi must be marked `// REVIEW: needs native speaker check` and listed in `DECISIONS.md`.

### 10.2 Offline-first behaviour and sync
- A service worker caches the app shell. Every read and write goes to the local Dexie database first. The app is fully usable offline for viewing, reports and tap-based entry.
- **Honest voice limitation:** the browser's Web Speech API in Chrome needs internet. When offline:
  1. The mic records the audio (up to 30 s, `MediaRecorder`) and stores it in a `PendingVoice` table `{ id, blob, lang, createdAt, status }`. Say "Awaaz save ho gayi. Net aane par likh dunga."
  2. A **Quick entry** fallback (11.6) lets the owner log credit and payments with customer chips and a number pad, so critical entries are never blocked.
  3. The rule parser still works on any text input.
  4. On reconnect, process queued audio through `/api/stt-file` and the normal pipeline. Results go to a **"Pending confirmation"** tray. Each needs a confirm tap. **Never auto-commit entries parsed from queued audio.**
  5. Stretch goal: on-device STT (Vosk or Whisper-tiny in WebAssembly) behind the same `SttProvider` interface.
- **Sync:** every write also writes to `SyncOutbox`. When online, push in order, then pull changes since the last sync. Ledger entries are immutable, so merging is insert-only. Non-ledger tables use last-write-wins by `updatedAt`. `reversedBy` conflicts merge by union.
- Show a small sync indicator in the header: green dot "Sync ho gaya" or amber "Sync baaki: N".

### 10.3 Privacy, trust and security
- Data stays on the device by default. Cloud sync is opt-in with a short consent screen in plain language.
- Audio is not stored, except the offline pending queue (deleted after processing) and public-order uploads (deleted after transcription).
- The LLM receives only the transcript and a list of names. Never send phone numbers, balances or ledger rows.
- Customer phone numbers are used only to build `wa.me` links.
- **Roles:** Owner sees everything. Helper can add entries and orders and update deliveries, but cannot open profit, passport, exports or delete data.
- **Settings > My data:** Export all (JSON and CSV), Delete all (needs a spoken and a tapped confirmation).
- Server routes: validate every request with Zod, cap body size, cap audio at 60 s, rate-limit public endpoints per IP, add a honeypot field on the public order form, strict CORS, no secrets in the client bundle.

### 10.4 Performance budgets (low-end Android)
- Home route JS at most 200 KB gzipped. LCP under 2.5 s on a mid-range phone on 4G.
- Lazy-load reports, QR generation, PDF and charts. Charts are hand-drawn SVG.
- Index IndexedDB on `customerId`, `at`, `type`, `groupId`.
- No continuous animation except the listening waveform (maximum 8 bars, CSS only, paused when the tab is hidden).

### 10.5 Accessibility and readability in shop conditions
- Touch targets at least 56 px. Base font 18 px, never below 16 px. Text contrast at least 7:1 (sunlight and cheap screens).
- Status is never colour alone: pair colours with an icon and a word (for example green with a tick and "Bharosemand").
- Visible focus rings, `aria-label` on every icon button, `prefers-reduced-motion` respected.
- Haptic tick (`navigator.vibrate(30)`) on save, if supported.

---

## 11. UI and UX specification

### 11.1 Design direction: "Lal bahi"

The visual identity comes from the traditional Indian ledger, the red cloth-bound bahi-khata with ruled pages. Do not use generic SaaS styling.

| Token | Value | Use |
|---|---|---|
| `--bahi-red` | `#8C1C2B` | Header band only, like the ledger's cloth cover |
| `--ink` | `#1B2340` | Text, the mic button |
| `--paper` | `#FAFBF7` | Page surface |
| `--rule` | `#D5E0EE` | Faint ruled lines behind lists |
| `--marigold` | `#D9A21B` | Stitching-style dividers, listening ring, highlights |
| `--ok` | `#1F7A4D` | Good status (always with a tick icon) |
| `--warn` | `#9A5B00` | Amber status (always with a clock icon) |
| `--bad` | `#C62828` | Overdue or error (always with an alert icon) |

- **Type:** Mukta for all UI and numbers (Latin and Devanagari), Noto Sans Tamil and Kannada for those scripts. Use tabular numerals for money. Scale: 16 (minimum), 18 (body), 22 (card title), 28 (screen title), 36 (amounts on confirm cards), 20 (mic label). Weights 500 and 700 only.
- **Layout:** left-aligned, single column, generous spacing. Lists sit on a ruled-paper surface: a faint rule every row, so entries look like ledger lines.
- **The one memorable moment:** when an entry is saved, the new entry **writes itself into the ledger list**: a new ruled line appears at the top, the amount strokes in left to right (about 400 ms), and a small round stamp reading "लिख लिया" (or the language equivalent) lands beside it. Use this only on save, as a response to the owner's action. No other decorative animation.
- **Copy rules:** sentence case, plain short words in the user's language, no all-caps labels, no eyebrow labels above headings, errors say what went wrong and what to do ("Awaaz saaf nahi aayi, dobara boliye"), and an action keeps the same name throughout its flow ("Likh liya" after "Likhun?").
- Rounded corners are small and consistent (6 px). No gradient washes, no drop-shadow cards. Use rules, spacing and weight to create hierarchy.

### 11.2 Navigation and screens

A persistent bottom bar with five tabs (icon plus label): **Khata, Vasooli, Stock, Order, Hisaab**. The **mic button** is a persistent 96 px ink-coloured circle above the bar on every screen. It works on any tab, since voice commands are global.

| Screen | Contents |
|---|---|
| **Onboarding** | Language as 5 large buttons (also selectable by saying the language). Shop name and owner name by voice. Toggle "Demo data ke saath shuru karein" (loads Section 14 seed data). |
| **Home (Khata tab)** | Red header band (shop name, profile switch, language chip, sync dot). Alert strip (kam hai, expiry, overdue, licence), each tappable. Today card: sales, udhaar diya, paise mile. Today's entries on ruled paper. Customer search by voice. |
| **Confirm card** | Bottom sheet over the screen: big amount (36 px), name, the spoken read-back as text, **Haan** and **Nahi** buttons (each 64 px tall), mic still active for "haan", "nahi" and corrections. |
| **Customer page** | Name, phone, language, trust badge, balance, credit limit, promise-to-pay chip, usual items, full dated ledger with "Voice-confirmed" badges and transcripts, buttons: Hisaab bhejo, Yaad dilao. |
| **Vasooli tab** | Collections dashboard (V1), overdue list, Reminder Preview, promised list. |
| **Stock tab** | Tabs: Kam hai, Expiry, Nahi bik raha, Maang, Suppliers. Item page with stock, price history, batches. Supplier page. |
| **Order tab** | Inbox, Delivery board, Order detail with bill, Add voice note, "Yaad dilao" nudge list, QR poster link. |
| **Hisaab tab** | Today and week cards, insight cards, pricing guidance, Day close, Reports (GST summary, invoice, statement), Financial passport, Licences, Festivals. Owner only. |
| **Settings** | Language, voice speed, Fast mode, thresholds (overdue days, high amount, reminders per week, target margin), shop details including UPI ID, My data (export, delete), Voice log, Basic mode badge, profiles, Developer (debug input). |
| **Help ("Kya bol sakte hain")** | Example sentences per module. Tapping an example runs it through the pipeline, as if spoken, with TTS read-back. |
| **Public order page** `/order/[slug]` | Shop name, big mic, language buttons, parsed order list with remove buttons, Order bhejo, a short thank-you. |
| **QR poster** `/shop/qr` | Printable poster with the shop name, QR code and the line "Bolke order karein". |

### 11.3 Listening state
When listening, the mic button grows a marigold ring and shows the 8-bar waveform. Below it, show the live transcript in large text as it arrives, so the owner sees what the app heard. Show a language chip so the owner knows which language is active.

### 11.4 Read-back wording rules
- Always say the name, the amount and the action, in that order ("Sharma ji, 350 rupaye udhaar, sahi?").
- Amounts of Rs. 1,000 or more are also written in words in the card for high-amount confirmation.
- Keep every spoken sentence under 12 words where possible.

### 11.5 Debug and demo support
- **Debug input** (Settings > Developer, also opened by long-pressing the shop name): a text box labelled "Maine yeh bola" that feeds a transcript straight into the pipeline, with the same confirm and TTS behaviour. Essential for tests and for demos on laptops without a working microphone.
- **Demo phrases** on the Help screen use the same mechanism.
- Show a tiny "Parsed as" panel (collapsed by default) with the intent JSON, confidence and which parser handled it.

### 11.6 Fallback and Quick entry
After two failed attempts in a row, or when offline, show **Quick entry**: customer chips (most recent first, plus search), a large number pad, and buttons Udhaar and Mile (credit and payment). Saving here still goes through the confirm card. It never replaces voice as the primary path.

---

## 12. API specification (Next.js route handlers)

All routes validate input with Zod and return JSON `{ ok: boolean, data?, error? }`.

| Route | Method | Purpose | Notes |
|---|---|---|---|
| `/api/health` | GET | Reports which capabilities are live: `llm`, `sttFile`, `supabase` | Drives the "Basic mode" badge |
| `/api/parse` | POST | `{ transcript, lang_hint, today, context }` returns `ParseResult` | LLM call with the Section 7.3 prompt. Retry once on schema failure. Timeout 8 s. |
| `/api/stt-file` | POST (multipart) | Audio file (max 60 s) and `lang` returns `{ transcript, confidence }` | Provider chosen by env. Delete the audio after transcription. |
| `/api/sync/push` | POST | Batch of outbox items | Idempotent by id |
| `/api/sync/pull` | GET | `?since=<iso>` returns changed rows | |
| `/api/inbox/[slug]` | POST | Public order submit `{ name, phone?, lang, transcript, lines }` | Rate-limited, honeypot, size-capped |
| `/api/inbox/[slug]` | GET | Owner polls or subscribes for new orders `?since=` | Supabase realtime when available, else polling every 10 s |

---

## 13. Suggested project structure

```
bolmunim/
  app/
    (shell)/layout.tsx              # header, bottom bar, global mic
    (shell)/page.tsx                # Home / Khata
    (shell)/vasooli/ stock/ order/ hisaab/ settings/ help/
    order/[slug]/page.tsx           # public order page
    shop/qr/page.tsx
    api/ health/ parse/ stt-file/ sync/ inbox/[slug]/
  src/
    voice/        # SttProvider, TtsProvider, vad, mic controller, pending-voice queue
    nlu/          # normaliser, numberWords, unitMap, ruleParser, llmClient, schema (zod), resolver
    dialogue/     # state machine, risk rules, confirm/disambiguate/slot logic
    domain/       # khata.ts, vasooli.ts, stock.ts, order.ts, hisaab.ts, ledger.ts (derived values)
    db/           # dexie schema, migrations, outbox, sync
    i18n/         # hi.json en.json ta.json kn.json mr.json, t(), numberToWords
    reports/      # gstSummary, invoice, statement, passport (print HTML)
    ui/           # components: MicButton, ConfirmSheet, LedgerList, TrustBadge, Waveform, StampAnimation ...
    data/         # festivals.json, synonyms.json, seed.ts
  prompts/parse.system.md
  tests/ unit/ e2e/ golden-utterances.json
  DECISIONS.md  .env.example  README.md
```

Domain services are pure: `(db, validatedIntent) => { writes, stockMovements, replyKey, params }`. UI components never contain business logic.

---

## 14. Seed data (demo mode)

Implement `src/data/seed.ts` as a **deterministic** generator (seeded random number generator, seed 42) producing data relative to "today", so the demo always looks alive. All prices are placeholders for the prototype.

**Shop:** Sai Kirana Store. Owner: Suresh. Slug: `sai-kirana`. Opening cash Rs. 2,000. UPI ID `sai.kirana@upi` (placeholder). Language: Hindi. Profiles: Suresh (owner), Raju (helper, salary Rs. 6,000, one Rs. 500 advance 5 days ago, one absence last week).

### 14.1 Customers (expected state after seeding; tests assert the trust colours)

| Customer | Language | Balance | Oldest unpaid | Expected trust |
|---|---|---|---|---|
| Sharma ji | Hindi | Rs. 500 | 12 days | Amber |
| Verma ji | Hindi | Rs. 150 | 3 days | Green |
| Gupta ji | Hindi | Rs. 300 | 25 days | Red |
| Mrs. Iyer | Tamil | Rs. 0 | none | Green (orders by voice note) |
| Patil kaka | Marathi | Rs. 800 | 18 days | Red |
| Khan bhai | Hindi | Rs. 250 | 9 days | Amber |
| Anita didi | Hindi | Rs. 0 | none | Green |
| Gowda anna | Kannada | Rs. 400 | 6 days | Green |

Every customer has a phone number (fake, 10 digits starting 9000000xxx) and 10 to 40 historical entries. Verma ji has a promise-to-pay for the coming Friday.

### 14.2 Items (name, unit, cost, selling, stock, low level)

Atta (kg, 39, 44, 60, 20; 1 bag = 10 kg via `unitConversions`), Chawal (kg, 48, 55, 40, 15), Cheeni (kg, 42, 45, 30, 10), Tel (l, 130, 145, 20, 8), Namak (packet, 22, 25, 25, 8), **Maggi (packet, 12, 14, 6, 12, deliberately low)**, Surf Excel (packet, 95, 110, 8, 4), Parle-G (packet, 8, 10, 50, 15), Chai patti (packet, 110, 125, 12, 4), Toor dal (kg, 120, 135, 18, 6), Doodh (packet, 26, 28, 24, 10), **Dahi (packet, 22, 25, 10, 4, batch expiring in 2 days)**, **Bread (packet, 36, 40, 8, 4, batch expiring tomorrow)**, Haldi (packet, cost missing, 32, 15, 5), Agarbatti (packet, cost missing, 22, 14, 5), Lux sabun (pcs, 28, 32, 20, 6), Good Day biscuit (packet, 18, 20, 3, 6). **Dead stock:** Dabur Amla hair oil (pcs, 55, 65, 15, no sale for 35 days), Mango pickle jar (pcs, 70, 85, 9, no sale for 40 days).

Haldi and Agarbatti have no cost, to demonstrate progressive cost capture (H2).

### 14.3 Suppliers, quotes, schemes, orders
- **Ramesh Traders** (atta, oil, dal): atta Rs. 40 per kg (Rs. 400 per bag). Scheme: atta, buy 10 bags get 1 free, valid 7 days. Payable to Ramesh: Rs. 2,000.
- **Jain Wholesale** (atta, sugar, rice): atta Rs. 39 per kg (Rs. 390 per bag), so price comparison favours Jain.
- **Mehta Distributors** (Maggi, biscuits, soap).
- One open `SupplierOrder`: Ramesh Traders, 5 bags atta, status SENT 2 days ago (used for the delivery mismatch demo: 4 arrive).
- Missed demand this week: "Sunfeast Dark Fantasy" x3, "Oats" x2.
- Licence reminder: FSSAI renewal due in 20 days.

### 14.4 Ledger history
Generate 45 days of entries:
- 25 to 45 sales per day, about 60% cash and 40% UPI, weighted to 8 to 10 AM and 6 to 8 PM, with 20% more on weekends.
- Credit and payments consistent with the customer profiles in 14.1.
- Monthly: rent Rs. 8,000, electricity Rs. 1,800, helper salary Rs. 6,000. Weekly transport Rs. 300.
- Cost is known for about 85% of sales (not for Haldi and Agarbatti).
- Today is partly filled (8 to 10 sales so far) so the Home screen is not empty.

### 14.5 Sample incoming voice notes (Order inbox)
1. **Gupta ji (Hindi):** "Bhaiya, 2 kilo chawal, ek Surf Excel aur 1 litre tel bhej do."
2. **Mrs. Iyer (Tamil):** "அண்ணா, 2 கிலோ அரிசி, ஒரு பாக்கெட் உப்பு, 1 லிட்டர் எண்ணெய் அனுப்புங்க."
3. **Patil kaka (Marathi):** "दादा, २ किलो साखर, एक चहा पुडा आणि अर्धा लिटर दूध पाठवा."

Label them clearly as sample notes, with a Play button that speaks the transcript.

---

## 15. Reply templates and reminder templates

### 15.1 Spoken replies (all in `i18n/*.json`; create a key for every reply used in Section 9)

| Key | Hindi | English |
|---|---|---|
| `listening` | बोलिए | Go ahead |
| `processing` | समझ रहा हूँ... | Understanding... |
| `confirm_credit` | {name}, {amount} रुपये उधार, सही? | {name}, Rs. {amount} credit, correct? |
| `confirm_payment` | {name} से {amount} रुपये मिले, अब {balance} बाकी। सही? | Received Rs. {amount} from {name}, Rs. {balance} left. Correct? |
| `confirm_sale` | {items}, कुल {amount} रुपये {mode}। सही? | {items}, total Rs. {amount} {mode}. Correct? |
| `confirm_expense` | {category}, {amount} रुपये खर्च। सही? | {category} expense, Rs. {amount}. Correct? |
| `saved` | लिख लिया। | Saved. |
| `saved_with_balance` | लिख लिया। {name} का कुल बाकी {balance}। | Saved. {name}'s total due is {balance}. |
| `cancelled` | ठीक है, कैंसिल। | OK, cancelled. |
| `timeout_cancel` | कैंसिल कर दिया। | Cancelled. |
| `unclear` | आवाज़ साफ़ नहीं आई, दोबारा बोलिए। | I could not hear that clearly. Please say it again. |
| `ask_amount` | कितने रुपये? | How many rupees? |
| `ask_customer` | किसके नाम? | Whose name? |
| `disambiguate` | {a} जी या {b} जी? | {a} or {b}? |
| `new_customer` | नया ग्राहक {name}, जोड़ूँ? | New customer {name}. Add? |
| `new_item` | नया सामान {name}, जोड़ूँ? | New item {name}. Add? |
| `high_amount` | {amount_words} रुपये, सही? | {amount_words} rupees, correct? |
| `duplicate` | अभी ही लिखा था। दोबारा लिखूँ? | I just saved this. Save again? |
| `credit_warning` | {name} का {balance} पहले से बाकी है, {days} दिन से। फिर भी लिखूँ? | {name} already owes {balance}, for {days} days. Still save? |
| `undo_done` | वापस ले लिया। | Undone. |
| `reminders_confirm` | {count} लोगों को याद दिलाना है, भेजूँ? | {count} people to remind. Send? |
| `dayclose_cash` | आज का कैश कितना है? | How much cash do you have today? |
| `dayclose_upi` | UPI कितना आया? | How much UPI came in? |
| `dayclose_diff_cash` | कैश {diff} रुपये कम है। देखना चाहेंगे कहाँ गड़बड़ है? | Cash is Rs. {diff} short. Want to check where? |
| `dayclose_ok` | हिसाब बराबर है। | Everything matches. |
| `stock_short` | हिसाब से {expected} होना चाहिए था, {actual} हैं। | Expected {expected}, found {actual}. |
| `paise_aaya` | पैसा आ गया? | Did the money arrive? |

Keep the same keys for Tamil, Kannada and Marathi (flagged for native review).

### 15.2 Reminder templates (fixed templates, never LLM-written)

Variables: `{name}`, `{shop}`, `{amount}`, `{date}` (date of the oldest unpaid entry), `{dueBy}`. Optional line: the `upi://pay` link when the shop has a UPI ID.

| Language | Level 1 (friendly) |
|---|---|
| Hindi | नमस्ते {name} जी, {shop} से। आपका ₹{amount} का हिसाब {date} से बाकी है। सुविधा होने पर कृपया भेज दीजिए। धन्यवाद! 🙏 |
| English | Hello {name}, this is {shop}. A balance of ₹{amount} has been pending since {date}. Please pay when convenient. Thank you! |
| Tamil | வணக்கம் {name}, {shop} கடையிலிருந்து. உங்கள் ₹{amount} பாக்கி {date} முதல் நிலுவையில் உள்ளது. வசதிப்படும்போது செலுத்தவும். நன்றி! |
| Kannada | ನಮಸ್ಕಾರ {name}, {shop} ಅಂಗಡಿಯಿಂದ. ನಿಮ್ಮ ₹{amount} ಬಾಕಿ {date} ರಿಂದ ಉಳಿದಿದೆ. ಅನುಕೂಲವಾದಾಗ ದಯವಿಟ್ಟು ಪಾವತಿಸಿ. ಧನ್ಯವಾದಗಳು! |
| Marathi | नमस्कार {name}, {shop} कडून. तुमचे ₹{amount} {date} पासून बाकी आहेत. सोयीनुसार कृपया द्या. धन्यवाद! |

**Level 2 (firm but polite), Hindi:** नमस्ते {name} जी, {shop} से याद दिला रहे हैं। ₹{amount} {date} से बाकी है। कृपया {dueBy} तक चुका दीजिए। कोई दिक्कत हो तो बता दीजिए। धन्यवाद।
**Level 2, English:** Hello {name}, a gentle reminder from {shop}: ₹{amount}, pending since {date}, is still due. Please clear it by {dueBy}. If there is any difficulty, do let us know. Thank you.

Create Level 2 for Tamil, Kannada and Marathi in the same tone and flag them for native review. Never use threatening language, never mention other people, never send outside quiet hours.

---

## 16. Test plan

### 16.1 Golden utterances (`tests/golden-utterances.json`, minimum 40 cases)

Each case has a transcript, the expected intent and the expected slots. Run through `RuleParser` and assert; cases marked "LLM" run only when a key is present.

| # | Utterance | Expected |
|---|---|---|
| 1 | Sharma ji ke 350 udhaar likho | `ADD_CREDIT` Sharma ji, 35000 |
| 2 | sharma ji ke teen sau pachas rupaye udhaar | `ADD_CREDIT` Sharma ji, 35000 |
| 3 | Sharma ji ne 200 diye | `RECORD_PAYMENT` Sharma ji, 20000, cash |
| 4 | Verma ji ne 150 UPI se bheje | `RECORD_PAYMENT` Verma ji, 15000, upi |
| 5 | aaj 12 packet Maggi bika 168 cash | `RECORD_SALE` Maggi 12 packet, 16800, cash |
| 6 | do kilo cheeni 90 rupaye UPI | `RECORD_SALE` Cheeni 2 kg, 9000, upi |
| 7 | dedh kilo chawal aur ek packet namak total 100 | `RECORD_SALE` two lines (1.5 kg, 1 packet), 10000 |
| 8 | Gupta ji ko 2 kilo cheeni udhaar di 90 rupaye | `ADD_CREDIT` Gupta ji, 9000, line Cheeni 2 kg |
| 9 | bijli bill 1800 diya | `RECORD_EXPENSE` electricity, 180000 |
| 10 | ghar ke liye 500 nikale | `PERSONAL_WITHDRAWAL` 50000 |
| 11 | saadhe teen sau | number 350 (unit test) |
| 12 | Sharma ji ka kitna baaki hai | `QUERY_BALANCE` Sharma ji |
| 13 | kiska kitna baaki hai | `QUERY_PENDING` |
| 14 | Sarma ji ke 100 udhaar | resolves to Sharma ji (fuzzy) |
| 15 | Sarda ji ke 100 udhaar (fixture with Sharma ji and Sharda ji) | disambiguation |
| 16 | ke 100 udhaar likho | missing customer, asks `ask_customer` |
| 17 | Sharma ji ke udhaar likho | missing amount, asks `ask_amount` |
| 18 | 7 din se zyada baaki walon ko yaad dilao | `SEND_REMINDERS` min_days 7 |
| 19 | Verma ji ne kaha Friday ko denge | `PROMISE_TO_PAY` next Friday |
| 20 | Verma ji ko reminder mat bhejo | `OPT_OUT_REMINDERS` |
| 21 | Sharma ji ki limit 1000 rakho | `SET_CREDIT_LIMIT` 100000 |
| 22 | Gupta ji ka 300 write off karo | `WRITE_OFF` 30000 |
| 23 | atta ka stock 12 kg hai | `SET_STOCK` Atta 12 kg |
| 24 | Maggi khatam | `MARK_LOW_STOCK` Maggi |
| 25 | dahi ka expiry 28 tarikh | `SET_EXPIRY` Dahi, next 28th |
| 26 | ek customer Sunfeast maang raha tha | `LOG_MISSED_DEMAND` Sunfeast |
| 27 | atta kam hai Ramesh ko 5 bag ka order bhejo | `CREATE_SUPPLIER_ORDER` Ramesh, Atta 5 bag |
| 28 | order aa gaya 4 bag atta | `RECEIVE_DELIVERY` Atta 4 bag, mismatch against 5 |
| 29 | atta ka rate 42 se 45 hua Ramesh ke yahan | `UPDATE_PRICE` Atta cost 4500 per base unit, supplier Ramesh |
| 30 | Ramesh ki scheme 10 atta pe 1 free | `RECORD_SCHEME` buy 10, free 1 |
| 31 | Gupta ji ka order 2 kilo chawal ek Surf Excel 1 litre tel delivery karni hai | `CREATE_ORDER` 3 lines, delivery true |
| 32 | Gupta ji ka order nikal gaya | `UPDATE_ORDER_STATUS` OUT_FOR_DELIVERY |
| 33 | aaj ka profit kitna | `QUERY_PROFIT` today |
| 34 | is hafte sabse zyada kya bika | `QUERY_TOP_ITEMS` week, qty |
| 35 | din ka hisaab band karo cash 4200 UPI 6100 | `DAY_CLOSE` 420000 and 610000 |
| 36 | FSSAI renewal 15 March ko yaad dilana | `SET_LICENSE_REMINDER` FSSAI, 15 March |
| 37 | Raju ko 500 advance diya | `HELPER_EVENT` Raju, advance, 50000 |
| 38 | haan | `CONFIRM_YES` |
| 39 | nahi 300 (while a 350 entry awaits confirm) | amendment, amount 30000 |
| 40 | சர்மா ஜிக்கு 350 ரூபாய் கடன் எழுது (LLM) | `ADD_CREDIT` Sharma ji, 35000 |
| 41 | Sharma ji ke 15000 udhaar | `ADD_CREDIT`, triggers `high_amount` re-confirm |
| 42 | Sharma ji ke 0 udhaar | rejected, asks `ask_amount` |
| 43 | uh the aa (garbled) | `unclear`, no ledger write |
| 44 | Sharma ji ke 350 udhaar likho, twice within 30 s | second triggers `duplicate` |

### 16.2 Unit tests
Number words (Section 6.3), unit normalisation, fuzzy matching thresholds, FIFO ageing, trust score, balance, profit and expected-cash formulas (Section 8.1), reversal logic, reminder eligibility (opt-out, quiet hours, weekly cap, promise date), stock movements, order status transitions, template rendering in all five languages (no missing keys).

### 16.3 End-to-end tests (Playwright, using the debug input to feed transcripts)
1. Credit: speak, read-back, yes, entry appears, balance updates, stamp animation shown, undo works.
2. Payment with UPI and the "Paisa aa gaya?" follow-up.
3. Credit warning for Gupta ji (red) and a correction mid-confirmation.
4. Reminders: select overdue customers, preview in the right languages, Send opens the correct `wa.me` link, weekly cap respected on the second run.
5. Low stock to supplier order preview, then delivery mismatch.
6. Voice note to order to bill to delivered to credit ledger entry and stock reduced.
7. Public order page to owner inbox (using `LocalDemoInbox`).
8. Day close with a Rs. 150 cash mismatch.
9. Offline: go offline, add a quick entry, see the sync badge, go online, sync clears.
10. Language switch by voice to Tamil, check replies and a reminder render in Tamil.

---

## 17. Problem coverage matrix

Every problem from the problem list is mapped to a feature. "Partial" means the feature helps but does not fully solve it.

| # | Problem | Solved by |
|---|---|---|
| 1 | Udhaar lost or disputed | K1, K6, K8, K10 |
| 2 | Sales not recorded | K3, O8 |
| 3 | No profit visibility | H1, H2, H5 |
| 4 | Expenses mixed together | K4, H1 |
| 5 | Personal and shop money mixed | K5 |
| 6 | Apps too complex | Voice-only design, items created on the fly |
| 7 | Language barrier | 10.1, 6.3, 6.4 |
| 8 | Late repayment | V2, V3 |
| 9 | No reminder system | V2 to V5 |
| 10 | No credit scoring | V7, V8 |
| 11 | Disputes over amounts | K8, K10 |
| 12 | Bad debt | V1, V6, V7, V9 |
| 13 | Stock-outs | S3, S7 |
| 14 | Overstock and dead stock | S12, H5 |
| 15 | Expiry | S4 |
| 16 | No reorder system | S6, S7 |
| 17 | Theft and shrinkage | **Partial:** S2 detects count gaps, no prevention |
| 18 | Many SKUs, loose items | Items created on the fly, unit system |
| 19 | Price changes | S10 |
| 20 | Manual supplier ordering | S6 |
| 21 | Price comparison | S11 |
| 22 | Supplier credit | S9 |
| 23 | Wrong or delayed delivery | S8 |
| 24 | Scheme confusion | S10 |
| 25 | Minimum order quantity | **Not addressed** |
| 26 | Orders by phone and voice note | O1 to O4 |
| 27 | Home delivery | O6, O7, O8 |
| 28 | Quick commerce competition | **Partial:** O3, O10 |
| 29 | No customer data | O9, K10 |
| 30 | No loyalty or retention | O10, H9 |
| 31 | Missed demand | S5 |
| 32 | UPI reconciliation | H3, K2 |
| 33 | Change shortage | **Not addressed** |
| 34 | Fake payment screenshots | **Partial:** H4 (no bank verification) |
| 35 | Many UPI apps | **Partial:** H3 (one consolidated UPI total) |
| 36 | Day-end mismatch | H3 |
| 37 | GST confusion | **Partial:** H7 (summary only, no filing) |
| 38 | Invoices | H7 |
| 39 | Licence renewals | H10 |
| 40 | Tax-time chaos | H7, export |
| 41 | No financial identity | H8 |
| 42 | Loan access | **Partial:** H8 (supports applications, no approval) |
| 43 | Moneylenders | **Not addressed** |
| 44 | Working capital gaps | **Partial:** H8, H9 |
| 45 | No insurance | **Not addressed** |
| 46 | Busy hands | The whole voice pipeline |
| 47 | Long hours | 5-second entries, day close under a minute |
| 48 | Helper management | K11, K12, O7 |
| 49 | Knowledge in the owner's head | K9, items, customers, history |
| 50 | Constant interruptions | **Partial:** barge-in, undo, 8 s timeout, long-press keep listening |
| 51 | Low smartphone comfort | Voice UI, Help screen |
| 52 | Typing in Indic scripts | No typing anywhere |
| 53 | Trust | Read-back, voice log, export and delete, roles |
| 54 | Poor connectivity | 10.2 |
| 55 | Low-end devices | 10.4 |
| 56 | Switching cost | Voice onboarding, demo data, Help screen |
| 57 | No insights | H1, H5, H11 |
| 58 | Pricing guesswork | **Partial:** H6, S10 (margin-based, no competitor data) |
| 59 | Seasonal opportunities | H9 |
| 60 | No benchmarking | **Not addressed** |

**Summary:** 5 not addressed (25, 33, 43, 45, 60), 9 partial (17, 28, 34, 35, 37, 42, 44, 50, 58), 46 solved. (The earlier overview listed problem 17 as out of scope; S2 adds detection only.)

---

## 18. Build phases and definition of done

| Phase | Scope | Done when |
|---|---|---|
| **0. Scaffold** | Next.js PWA, Tailwind tokens (11.1), Dexie schema, i18n skeleton (hi, en first), provider interfaces, seed generator, `/api/health`, Vitest and Playwright set up | App runs, seeds load, tests run |
| **1. Voice core and Bol-Khata** | Mic controller, SttProvider, TtsProvider, normaliser, rule parser, resolver, dialogue manager, confirm sheet, stamp animation, undo, K1 to K12, debug input, Help screen, demo phrases | Golden cases 1 to 17, 38 to 44 pass. E2E 1 to 3 pass. |
| **2. Bol-Vasooli** | Trust score, customer page, V1 to V10, Reminder Preview with templates | Golden cases 18 to 22 pass. E2E 4 passes. |
| **3. Bol-Order** | O1 to O11, inbox, public page with `InboxStore`, QR poster, bills | E2E 6 and 7 pass |
| **4. Bol-Stock** | S1 to S13 | Golden cases 23 to 30 pass. E2E 5 passes. |
| **5. Bol-Hisaab** | H1 to H11 (build H1 and H3 first) | Golden cases 33 to 37 pass. E2E 8 passes. |
| **6. Hardening** | LLM route and Basic mode, offline and sync, language switching, performance and accessibility pass, polish | E2E 9 and 10 pass. Budgets in 10.4 met. |

**Definition of done for every phase:** unit and E2E tests green, no console errors, correct at 360 px width, all new strings present in all five languages (Tamil, Kannada and Marathi flagged), and `DECISIONS.md` updated.

**Minimum demo slice if time runs short:** Phases 0, 1, 2, then O2 and O3 (voice note and public link), H1 and H3 (profit query and day close), and S3 (low-stock alert). Cut from the end, never from Phases 1 and 2.

---

## 19. Honest limits and out of scope

State these plainly in the UI where relevant and in the README.

- **WhatsApp:** the prototype opens `wa.me` links with prefilled text. It does not send messages itself and cannot attach audio. Receiving customer voice notes automatically and sending real voice notes need the WhatsApp Business API (future work).
- **Payment verification:** real verification of UPI or bank credits needs an Android notification listener or a bank API (future work). H4 only prompts the owner and records their confirmation.
- **Offline speech recognition:** the browser speech API needs internet. Offline audio is queued and processed later (10.2). On-device STT is a stretch goal.
- **Accuracy:** speech recognition of strong accents and noisy shops will not be perfect. The design answer is read-back, undo, fuzzy matching and clear retry prompts, not a claim of perfect accuracy.
- **Browser support:** Web Speech works best in Chrome on Android. iOS Safari support is limited, so the audio-file STT route and the debug input are the fallback.
- **Translations:** Tamil, Kannada and Marathi text is machine-drafted and needs native speaker review.
- **Festival dates:** must be verified against an official calendar before use.
- **Tax and credit:** reports are summaries of shop-reported data. They are not tax advice, not a credit rating and not a loan approval.
- **Not addressed:** minimum order quantities, change shortage, moneylender dependence, insurance, benchmarking against nearby shops, theft prevention (only count-gap detection).
- **Wispr Flow:** the team uses it to dictate prompts and work hands-free while building. The product itself uses the browser speech API and the providers in Section 4.

---

## 20. Demo script (about 3 minutes)

1. **Open on Home** with seeded data. Say: "Sharma ji ke 350 udhaar likho." Show the transcript, the read-back, say "haan", and watch the entry write itself into the ledger with the stamp.
2. **Credit warning:** "Gupta ji ke 200 udhaar." The app warns Gupta ji already owes Rs. 300 for 25 days. Say yes.
3. **Collections:** "7 din se zyada baaki walon ko yaad dilao." Open the Reminder Preview: Hindi, Tamil and Marathi messages, trust colours, Send opens WhatsApp.
4. **Customer voice order:** open the Order inbox, play Mrs. Iyer's Tamil voice note, and watch it become a priced order. Then show the public order link and QR poster.
5. **Stock:** "Maggi khatam." Show the low-stock strip, then "Ramesh ko 5 bag atta ka order bhejo" with the scheme hint, then the delivery mismatch (4 arrive).
6. **Insight:** "Aaj ka profit kitna?" Spoken answer with the note about items missing a cost.
7. **Day close:** "Din ka hisaab band karo. Cash 4200, UPI 6100." The app flags the cash mismatch.
8. **Close with the passport:** open the Financial passport and say "Yeh sab bolke bana."

**Pitch line:** One shared voice ledger runs credit, collections, stock, orders and accounts for the shopkeeper who cannot type, in the language they already speak.
