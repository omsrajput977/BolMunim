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
