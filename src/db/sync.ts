import { ulid } from 'ulid';
import type { BolMunimDB } from '@/db/schema';
import type { LedgerEntry, SyncOutbox } from '@/db/types';
import { SYNC_TABLES, VAULT_HEADER, isSyncTable } from './syncTables';

export interface PulledSyncChange {
  id: string;
  table: string;
  op: 'put' | 'delete';
  payload: unknown;
  syncedAt: string;
}

const META_VAULT_KEY = 'syncVaultKey';
const META_CURSOR = 'syncCursor';
const PUSH_BATCH = 500;
const MAX_PUSH_BATCHES_PER_CYCLE = 20;
const MAX_PULL_PAGES_PER_CYCLE = 20;

/**
 * Pure merge rule per Section 10.2:
 * - Ledger entries are immutable/insert-only, with `reversedBy` merged by union.
 * - Non-ledger tables use last-write-wins by `updatedAt`.
 */
export function mergeLedgerEntryRecord(
  local: LedgerEntry | undefined,
  incoming: LedgerEntry
): LedgerEntry {
  if (!local) return incoming;
  return {
    ...local,
    reversedBy: local.reversedBy ?? incoming.reversedBy,
    upiVerified: local.upiVerified || incoming.upiVerified ? true : local.upiVerified,
  };
}

export function shouldOverwriteByUpdatedAt(
  local: { updatedAt?: string } | undefined,
  incoming: { updatedAt?: string }
): boolean {
  if (!local) return true;
  if (!incoming.updatedAt) return false;
  if (!local.updatedAt) return true;
  return incoming.updatedAt > local.updatedAt;
}

/** 32 random bytes as base64url (43 chars). This is the shop's backup code. */
export function generateVaultKey(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function isValidVaultKey(key: string): boolean {
  return /^[A-Za-z0-9_-]{32,128}$/.test(key.trim());
}

export async function getVaultKey(db: BolMunimDB): Promise<string | null> {
  const meta = await db.appMeta.get(META_VAULT_KEY);
  return typeof meta?.value === 'string' && isValidVaultKey(meta.value) ? meta.value : null;
}

/**
 * The shop's private key for reading its public-order inbox on the server.
 * Created on first use and kept on this phone only.
 */
export async function getOrCreateInboxKey(db: BolMunimDB): Promise<string> {
  const meta = await db.appMeta.get('inboxKey');
  if (typeof meta?.value === 'string' && isValidVaultKey(meta.value)) return meta.value;
  const key = generateVaultKey();
  await db.appMeta.put({ key: 'inboxKey', value: key });
  return key;
}

/**
 * Public id for this device's inbox: the first 128 bits of sha256(inbox key),
 * hex. It goes in the shareable order link and QR; the key itself never does.
 * Must match inboxIdFromKey() in src/server/security.ts.
 */
export async function computeInboxId(inboxKey: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(inboxKey));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 32);
}

/** Path customers use to order from this shop, e.g. /order/sai-kirana?to=… */
export async function getPublicOrderPath(db: BolMunimDB, slug: string): Promise<string> {
  const inboxId = await computeInboxId(await getOrCreateInboxKey(db));
  return `/order/${encodeURIComponent(slug)}?to=${inboxId}`;
}

async function setConsent(db: BolMunimDB, consent: boolean): Promise<void> {
  const shop = (await db.shops.toArray())[0];
  if (!shop) return;
  await db.shops.put({
    ...shop,
    settings: { ...shop.settings, cloudSyncConsent: consent },
    updatedAt: new Date().toISOString(),
  });
}

/**
 * Opt in to cloud backup. Creates (or, when restoring on a new phone, reuses)
 * the backup code and queues a full snapshot of every syncable table, because
 * nothing was sent while backup was off.
 */
export async function enableCloudSync(db: BolMunimDB, restoreKey?: string): Promise<string> {
  const key = restoreKey?.trim() || (await getVaultKey(db)) || generateVaultKey();
  if (!isValidVaultKey(key)) throw new Error('Invalid backup code');

  await setConsent(db, true);
  const now = new Date().toISOString();
  const snapshot: SyncOutbox[] = [];
  for (const table of SYNC_TABLES) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rows = (await (db as any)[table].toArray()) as { id: string }[];
    for (const row of rows) {
      snapshot.push({ id: ulid(), table, op: 'put', payload: row, createdAt: now, attempts: 0 });
    }
  }
  await db.transaction('rw', [db.syncOutbox, db.appMeta], async () => {
    await db.syncOutbox.clear();
    await db.syncOutbox.bulkPut(snapshot);
    await db.appMeta.put({ key: META_VAULT_KEY, value: key });
    await db.appMeta.delete(META_CURSOR);
  });
  return key;
}

/** Opt out. Pending changes are dropped; the data itself stays on the phone. */
export async function disableCloudSync(db: BolMunimDB): Promise<void> {
  await setConsent(db, false);
  await db.syncOutbox.clear();
}

async function isConsented(db: BolMunimDB): Promise<boolean> {
  const shop = (await db.shops.toArray())[0];
  return Boolean(shop?.settings.cloudSyncConsent);
}

async function applyPulledChange(db: BolMunimDB, ch: PulledSyncChange): Promise<boolean> {
  if (ch.op !== 'put' || !isSyncTable(ch.table)) return false;
  if (!ch.payload || typeof ch.payload !== 'object') return false;
  const rec = ch.payload as { id?: unknown; updatedAt?: string };
  if (typeof rec.id !== 'string' || rec.id.length === 0) return false;

  if (ch.table === 'ledgerEntries') {
    const incoming = ch.payload as LedgerEntry;
    const local = await db.ledgerEntries.get(incoming.id);
    await db.ledgerEntries.put(mergeLedgerEntryRecord(local, incoming));
    return true;
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const table = (db as any)[ch.table];
  const local = await table.get(rec.id);
  if (!shouldOverwriteByUpdatedAt(local, rec)) return false;
  await table.put(ch.payload);
  return true;
}

/**
 * One sync pass. Does nothing unless the owner opted in: without consent no
 * shop data leaves the phone, and the outbox is emptied so it cannot pile up.
 */
export async function runSyncCycle(db: BolMunimDB): Promise<{ pushed: number; pulled: number }> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { pushed: 0, pulled: 0 };
  }
  if (!(await isConsented(db))) {
    await db.syncOutbox.clear();
    return { pushed: 0, pulled: 0 };
  }
  const key = (await getVaultKey(db)) ?? (await enableCloudSync(db));
  const headers = { 'Content-Type': 'application/json', [VAULT_HEADER]: key };

  let pushed = 0;
  for (let i = 0; i < MAX_PUSH_BATCHES_PER_CYCLE; i++) {
    const batch = await db.syncOutbox.orderBy('createdAt').limit(PUSH_BATCH).toArray();
    if (batch.length === 0) break;
    try {
      const res = await fetch('/api/sync/push', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          items: batch.map((it) => ({
            id: it.id,
            table: it.table,
            op: it.op,
            payload: it.payload,
            createdAt: it.createdAt,
          })),
        }),
      });
      const json = (await res.json()) as { ok: boolean; data?: { syncedIds: string[] } };
      if (!json.ok || !json.data?.syncedIds?.length) break;
      await db.syncOutbox.bulkDelete(json.data.syncedIds);
      pushed += json.data.syncedIds.length;
    } catch {
      return { pushed, pulled: 0 };
    }
  }

  let pulled = 0;
  try {
    for (let page = 0; page < MAX_PULL_PAGES_PER_CYCLE; page++) {
      const cursorMeta = await db.appMeta.get(META_CURSOR);
      const cursor = (cursorMeta?.value ?? {}) as { since?: string; after?: string };
      const qs = new URLSearchParams();
      if (cursor.since) qs.set('since', cursor.since);
      if (cursor.after) qs.set('after', cursor.after);
      const res = await fetch(`/api/sync/pull?${qs.toString()}`, { headers: { [VAULT_HEADER]: key } });
      const json = (await res.json()) as {
        ok: boolean;
        data?: {
          changes: PulledSyncChange[];
          cursor: { since: string; after: string };
          hasMore: boolean;
        };
      };
      if (!json.ok || !json.data) break;
      for (const ch of json.data.changes) {
        if (await applyPulledChange(db, ch)) pulled++;
      }
      await db.appMeta.put({ key: META_CURSOR, value: json.data.cursor });
      if (!json.data.hasMore) break;
    }
  } catch {
    // Network error while pulling; the cursor only advances after a page is applied.
  }

  return { pushed, pulled };
}
