import { ulid } from 'ulid';
import type { BolMunimDB } from './schema';
import type { LedgerEntry, SyncOutbox } from './types';

export async function enqueueOutbox(
  db: BolMunimDB,
  table: string,
  op: 'put' | 'delete',
  payload: unknown
): Promise<SyncOutbox> {
  const item: SyncOutbox = {
    id: ulid(),
    table,
    op,
    payload,
    createdAt: new Date().toISOString(),
    attempts: 0,
  };
  await db.syncOutbox.put(item);
  return item;
}

export async function putWithOutbox<T>(
  db: BolMunimDB,
  table: keyof BolMunimDB & string,
  record: T
): Promise<T> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (db[table] as any).put(record);
  await enqueueOutbox(db, table, 'put', record);
  return record;
}

/**
 * Append-only ledger write. Never edits or deletes existing ledger rows.
 */
export async function appendLedgerEntries(
  db: BolMunimDB,
  entries: LedgerEntry[]
): Promise<LedgerEntry[]> {
  if (entries.length === 0) return [];
  await db.ledgerEntries.bulkPut(entries);
  const now = new Date().toISOString();
  const outboxRows: SyncOutbox[] = entries.map((entry) => ({
    id: ulid(),
    table: 'ledgerEntries',
    op: 'put',
    payload: entry,
    createdAt: now,
    attempts: 0,
  }));
  await db.syncOutbox.bulkPut(outboxRows);
  return entries;
}

/**
 * Append-only reversal of a groupId or a specific entry id.
 * Creates reversal entries and links `reversedBy` on originals without deleting anything.
 */
export async function reverseLedgerGroup(
  db: BolMunimDB,
  groupId: string,
  enteredBy: string,
  note = 'Reversed'
): Promise<LedgerEntry[]> {
  const targets = await db.ledgerEntries
    .where('groupId')
    .equals(groupId)
    .toArray();
  const activeTargets = targets.filter((e) => !e.reversedBy && !e.reversalOf);
  if (activeTargets.length === 0) return [];

  const reversalGroupId = ulid();
  const now = new Date().toISOString();
  const reversals: LedgerEntry[] = [];

  for (const original of activeTargets) {
    const reversalId = ulid();
    const reversal: LedgerEntry = {
      id: reversalId,
      groupId: reversalGroupId,
      type: original.type,
      amountPaise: -original.amountPaise,
      mode: original.mode,
      customerId: original.customerId,
      supplierId: original.supplierId,
      helperId: original.helperId,
      category: original.category,
      lines: original.lines?.map((l) => ({
        ...l,
        qty: -l.qty,
        linePaise: -l.linePaise,
      })),
      note,
      at: now,
      enteredBy,
      reversalOf: original.id,
    };
    reversals.push(reversal);
    const updatedOriginal: LedgerEntry = {
      ...original,
      reversedBy: reversalId,
    };
    await putWithOutbox(db, 'ledgerEntries', updatedOriginal);
  }

  await appendLedgerEntries(db, reversals);

  // Also reverse any stock movements tied to the reversed entry ids
  for (const original of activeTargets) {
    const movements = await db.stockMovements
      .where('refId')
      .equals(original.id)
      .toArray();
    for (const m of movements) {
      await putWithOutbox(db, 'stockMovements', {
        id: ulid(),
        itemId: m.itemId,
        qtyDelta: -m.qtyDelta,
        reason: 'RETURN' as const,
        refId: reversalGroupId,
        at: now,
      });
    }
  }

  return reversals;
}
