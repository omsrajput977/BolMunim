import type { BolMunimDB } from '@/db/schema';
import type { LedgerEntry } from '@/db/types';

export interface PulledSyncChange {
  id: string;
  table: string;
  op: 'put' | 'delete';
  payload: unknown;
  syncedAt: string;
}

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

export async function runSyncCycle(db: BolMunimDB): Promise<{
  pushed: number;
  pulled: number;
}> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { pushed: 0, pulled: 0 };
  }

  const outboxItems = await db.syncOutbox.orderBy('createdAt').toArray();
  let pushed = 0;

  if (outboxItems.length > 0) {
    try {
      const res = await fetch('/api/sync/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: outboxItems.map((it) => ({
            id: it.id,
            table: it.table,
            op: it.op,
            payload: it.payload,
            createdAt: it.createdAt,
          })),
        }),
      });
      const json = (await res.json()) as {
        ok: boolean;
        data?: { syncedIds: string[] };
      };
      if (json.ok && json.data?.syncedIds) {
        await db.syncOutbox.bulkDelete(json.data.syncedIds);
        pushed = json.data.syncedIds.length;
      }
    } catch {
      return { pushed: 0, pulled: 0 };
    }
  }

  // Pull remote changes since lastSyncAt when cloudSyncConsent is opted-in
  const shops = await db.shops.toArray();
  const consent = Boolean(shops[0]?.settings.cloudSyncConsent);
  if (!consent) {
    return { pushed, pulled: 0 };
  }

  let pulled = 0;
  try {
    const lastSyncMeta = await db.appMeta.get('lastSyncAt');
    const since = typeof lastSyncMeta?.value === 'string' ? lastSyncMeta.value : '';
    const res = await fetch(
      `/api/sync/pull${since ? `?since=${encodeURIComponent(since)}` : ''}`
    );
    const json = (await res.json()) as {
      ok: boolean;
      data?: { changes: PulledSyncChange[]; serverTime: string };
    };
    if (json.ok && json.data) {
      for (const ch of json.data.changes) {
        if (ch.op !== 'put' || !ch.payload || typeof ch.payload !== 'object') continue;
        if (ch.table === 'ledgerEntries') {
          const incoming = ch.payload as LedgerEntry;
          const local = await db.ledgerEntries.get(incoming.id);
          await db.ledgerEntries.put(mergeLedgerEntryRecord(local, incoming));
          pulled++;
        } else if (ch.table in db) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const tableRef = (db as any)[ch.table];
          if (tableRef && typeof tableRef.get === 'function') {
            const rec = ch.payload as { id: string; updatedAt?: string };
            const local = await tableRef.get(rec.id);
            if (shouldOverwriteByUpdatedAt(local, rec)) {
              await tableRef.put(rec);
              pulled++;
            }
          }
        }
      }
      await db.appMeta.put({ key: 'lastSyncAt', value: json.data.serverTime });
    }
  } catch {
    // ignore pull network errors
  }

  return { pushed, pulled };
}
