# Post-Audit Bug Fix Plan

Status: **In Progress**

This document tracks the implementation and verification plan for 5 bugs identified during the end-to-end codebase and workflow audit of BolMunim. Each bug is fixed in its own focused commit with a descriptive commit message and verified before moving to the next item.

---

## 1. Post-Onboarding Public Order Inbox Subscription

- **Root cause:** `VoiceProvider` in `src/ui/VoiceContext.tsx` queries `db.shops.toArray()` once inside a mount `useEffect`. When a brand-new user completes onboarding in `AppShell`, `shops` was empty at mount time, so BroadcastChannel subscription and 10-second `/api/inbox/[slug]` polling return early and stay inactive until a full browser reload.
- **Fix:**
  - Observe `shops` reactively in `VoiceContext.tsx` using `useLiveQuery(() => db.shops.toArray(), [], [])` and extract `activeSlug = shops[0]?.slug ?? ''`.
  - Split inbox subscription and polling into a dedicated `useEffect` keyed on `[db, activeSlug]` so navigating from onboarding into the app immediately subscribes and polls without requiring a reload.
- **Files:** `src/ui/VoiceContext.tsx`, `tests/e2e/phase3-order.spec.ts`
- **Verification:** Add a Playwright E2E regression test completing onboarding, submitting a public order for the newly onboarded slug without reloading, and verifying the order appears in `/order`. Run `npm run check` and Playwright `phase3-order.spec.ts`.

---

## 2. Cloud Backup Restore Pushing Dummy Shop & Duplicating `Shop` Rows

- **Root cause:**
  - `handleRestore` in `app/(shell)/settings/page.tsx` calls `enableCloudSync(db, code)` before pulling from Supabase. `enableCloudSync` snapshots all local Dexie tables (including a new device's dummy `Shop`) into `syncOutbox` and resets the cursor, so `runSyncCycle` pushes the dummy shop into the existing cloud vault and merges the restored shop alongside it, creating duplicate `Shop` rows.
  - First-run onboarding in `src/ui/AppShell.tsx` only offers creating a new shop rather than restoring an existing vault code.
- **Fix:**
  - Add `restoreFromVault(db, restoreKey)` in `src/db/sync.ts`: validate the vault key, fetch all pages from `/api/sync/pull` into memory first (preserving local data if the code is invalid, the network fails, or the vault is empty), atomically clear and bulk-insert `SYNC_TABLES`, preserve a single `Shop` marked with `cloudSyncConsent: true`, clear `syncOutbox`, and store `vaultKey` + new cursor.
  - Update `handleRestore` in `app/(shell)/settings/page.tsx` to invoke `restoreFromVault`.
  - Add an optional "Restore existing vault" panel inside first-run onboarding in `src/ui/AppShell.tsx`.
  - Add localized `sync` messages (`restore_empty`, `restore_error`, onboarding restore labels) across `en`, `hi`, `ta`, `kn`, and `mr`.
- **Files:** `src/db/sync.ts`, `app/(shell)/settings/page.tsx`, `src/ui/AppShell.tsx`, `src/i18n/{en,hi,ta,kn,mr}.json`, `tests/unit/api-security.test.ts`
- **Verification:** Add unit tests covering vault restore ordering (pull before clear, no dummy push, single `Shop` row, empty/failed pull rollback safety). Run `npm run check`.

---

## 3. Free-Text & Regional-Unit Public Orders Failing Silently With HTTP 400

- **Root cause:**
  - `PublicOrderBodySchema` in `app/api/inbox/[slug]/route.ts` enforces `lines.min(1)`, rejecting valid free-text orders (`lines: []` with non-empty `transcript`) with HTTP 400.
  - `src/db/inboxStore.ts` swallows non-2xx responses from `fetch('/api/inbox/[slug]')`, causing `app/order/[slug]/page.tsx` to display a fake confirmation even when the server rejected the order.
  - `src/nlu/unitMap.ts` lacks regional unit synonyms from `src/data/synonyms.json`, and `extractItemLines` in `src/nlu/ruleParser.ts` drops non-Latin item words, preventing Tamil/Kannada lines such as `"2 கிலோ அரிசி"` from parsing into structured order lines (while full voice commands in Tamil/Kannada must continue routing cleanly to `/api/parse`).
- **Fix:**
  - Make `lines` default to `[]` in `PublicOrderBodySchema` with `.refine((d) => d.lines.length > 0 || (d.transcript?.trim().length ?? 0) > 0)` so free-text public orders succeed while completely empty payloads still return 400.
  - Inspect `!res.ok` in `src/db/inboxStore.ts` (`POST /api/inbox/[slug]`), parse `{ error }`, and throw on HTTP failure; catch and display the error in `app/order/[slug]/page.tsx` instead of fake confirmation (with localized error text across all 5 locales).
  - Index `synonyms.units` into `src/nlu/unitMap.ts` and preserve Unicode letter sequences in `extractItemLines` (`src/nlu/ruleParser.ts`) for `/order/[slug]` item extraction without altering `parseWithRules`'s Golden Utterance LLM routing guard.
- **Files:** `app/api/inbox/[slug]/route.ts`, `src/db/inboxStore.ts`, `app/order/[slug]/page.tsx`, `src/nlu/unitMap.ts`, `src/nlu/ruleParser.ts`, `src/i18n/{en,hi,ta,kn,mr}.json`, `tests/unit/api-security.test.ts`, `tests/unit/phase3-order.test.ts`
- **Verification:** Unit tests for free-text public order schema acceptance, `inboxStore` non-2xx error propagation, and regional unit/item line extraction. Run `npm run check`.

---

## 4. Reorder Nudge `wa.me` Phone Stripping & Shared WhatsApp URL Helper

- **Root cause:** `app/(shell)/order/page.tsx` constructs reorder nudge `https://wa.me/...` links using `n.customer.phone.slice(-10)` without stripping non-digit characters (`+91`, spaces, hyphens), while similar phone normalization logic is duplicated across `waNumberForOrder`, `customers/[id]/page.tsx`, `vasooli/page.tsx`, and `stock/page.tsx`.
- **Fix:**
  - Add a shared `normalizeWhatsAppDigits` / `formatWhatsAppUrl(phone, text?)` helper in `src/i18n/format.ts`.
  - Replace the unstripped nudge expression and duplicated inline `wa.me` phone normalization sites in `order/page.tsx`, `vasooli/page.tsx`, `customers/[id]/page.tsx`, and `stock/page.tsx` with the shared helper.
- **Files:** `src/i18n/format.ts`, `app/(shell)/order/page.tsx`, `app/(shell)/vasooli/page.tsx`, `app/(shell)/customers/[id]/page.tsx`, `app/(shell)/stock/page.tsx`, unit tests
- **Verification:** Unit tests verifying normalization of `+91 98765-43210`, `09876543210`, hyphens/spaces, and invalid short inputs. Run `npm run check`.

---

## 5. Hisaab Licence `daysLeft` IST Timezone & Settings `/api/health` Diagnostics

- **Root cause:**
  - `app/(shell)/hisaab/page.tsx` calculates licence expiry `daysLeft` and `<input type="date" min={...}>` using UTC `now.toISOString().slice(0, 10)` instead of IST (`Asia/Kolkata`), causing off-by-one day errors between 00:00 and 05:30 IST.
  - `app/(shell)/settings/page.tsx` only surfaces `!health.llm`, hiding the active `llmProvider`, audio `sttFile` capability, and `supabase` cloud backup status returned by `/api/health`.
- **Fix:**
  - Replace `now.toISOString().slice(0, 10)` in `app/(shell)/hisaab/page.tsx` with `istDateString(now)` from `@/domain/briefing`.
  - Update `/api/health` state in `app/(shell)/settings/page.tsx` to display concise status badges for `llm`/`llmProvider`, `sttFile`/`sttFileProvider`, and `supabase`, adding localized strings across all 5 locales.
  - Update `DECISIONS.md` and mark this plan complete.
- **Files:** `app/(shell)/hisaab/page.tsx`, `app/(shell)/settings/page.tsx`, `src/i18n/{en,hi,ta,kn,mr}.json`, `DECISIONS.md`, `tests/unit/briefing.test.ts`
- **Verification:** IST unit test in `tests/unit/briefing.test.ts` verifying late-night UTC boundary behavior, followed by full `npm run check`, `npm run build`, and Playwright E2E suite (`E2E_PORT=3109 E2E_PROD=1 npx playwright test`).
