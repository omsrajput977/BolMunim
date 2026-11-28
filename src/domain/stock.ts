import { ulid } from 'ulid';
import type { BolMunimDB } from '@/db/schema';
import { appendLedgerEntries, putWithOutbox } from '@/db/outbox';
import type {
  Item,
  LedgerEntry,
  MissedDemand,
  Scheme,
  StockBatch,
  StockMovement,
  Supplier,
  SupplierOrder,
  SupplierQuote,
  Unit,
} from '@/db/types';
import { getStockOnHand, getSupplierPayablePaise, toBaseUnitQty } from './ledger';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface ItemStockStatus {
  item: Item;
  stock: number | null;
  threshold: number | null;
  isLow: boolean;
}

export function computeItemStockStatuses(
  items: Item[],
  movements: StockMovement[],
  nowDate = new Date()
): ItemStockStatus[] {
  const sevenDaysAgoMs = nowDate.getTime() - 7 * DAY_MS;

  return items.map((item) => {
    const stock = getStockOnHand(movements, item.id);
    let threshold = item.lowStockLevel ?? null;

    if (threshold === null && movements.length > 0) {
      const oldestMoveMs = Math.min(...movements.map((m) => new Date(m.at).getTime()));
      if (nowDate.getTime() - oldestMoveMs >= 7 * DAY_MS) {
        const weekSold = movements
          .filter(
            (m) =>
              m.itemId === item.id &&
              (m.reason === 'SALE' || m.reason === 'ORDER') &&
              m.qtyDelta < 0 &&
              new Date(m.at).getTime() >= sevenDaysAgoMs
          )
          .reduce((acc, m) => acc + Math.abs(m.qtyDelta), 0);
        const avgDaily = weekSold / 7;
        if (avgDaily > 0) {
          threshold = Math.ceil(avgDaily * 3);
        }
      }
    }

    const isLow = stock !== null && threshold !== null && stock <= threshold;
    return { item, stock, threshold, isLow };
  });
}

/**
 * S2: Set stock count by voice; logs SHRINKAGE when actual < computed expected.
 */
export async function setItemStockCount(
  db: BolMunimDB,
  params: {
    item: Item;
    qty: number;
    unit?: Unit;
    nowIso?: string;
  }
): Promise<{ expected: number | null; actualBase: number; shortage: number }> {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const movements = await db.stockMovements.toArray();
  const expected = getStockOnHand(movements, params.item.id);
  const actualBase = toBaseUnitQty(
    params.qty,
    params.unit ?? params.item.unit,
    params.item
  );

  if (expected === null) {
    await putWithOutbox(db, 'stockMovements', {
      id: ulid(),
      itemId: params.item.id,
      qtyDelta: actualBase,
      reason: 'OPENING',
      at: nowIso,
    });
    return { expected: null, actualBase, shortage: 0 };
  }

  const diff = actualBase - expected;
  if (diff !== 0) {
    await putWithOutbox(db, 'stockMovements', {
      id: ulid(),
      itemId: params.item.id,
      qtyDelta: diff,
      reason: diff < 0 ? 'SHRINKAGE' : 'COUNT_ADJUST',
      at: nowIso,
    });
  }

  return {
    expected,
    actualBase,
    shortage: diff < 0 ? Math.abs(diff) : 0,
  };
}

export async function markItemOutOfStock(
  db: BolMunimDB,
  item: Item,
  nowIso = new Date().toISOString()
): Promise<void> {
  const movements = await db.stockMovements.toArray();
  const current = getStockOnHand(movements, item.id);
  if (current === null) {
    await putWithOutbox(db, 'stockMovements', {
      id: ulid(),
      itemId: item.id,
      qtyDelta: 0,
      reason: 'COUNT_ADJUST',
      at: nowIso,
    });
    return;
  }
  if (current !== 0) {
    await putWithOutbox(db, 'stockMovements', {
      id: ulid(),
      itemId: item.id,
      qtyDelta: -current,
      reason: 'COUNT_ADJUST',
      at: nowIso,
    });
  }
}

export async function setItemLowStockLevel(
  db: BolMunimDB,
  item: Item,
  lowStockLevel: number
): Promise<void> {
  await putWithOutbox(db, 'items', {
    ...item,
    lowStockLevel,
    updatedAt: new Date().toISOString(),
  });
}

/**
 * S4: Expiry batches.
 */
export async function addStockBatch(
  db: BolMunimDB,
  params: {
    itemId: string;
    qty?: number;
    expiryDate: string;
    nowIso?: string;
  }
): Promise<StockBatch> {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const batch: StockBatch = {
    id: ulid(),
    itemId: params.itemId,
    qty: params.qty ?? 1,
    expiryDate: params.expiryDate,
    receivedAt: nowIso,
    updatedAt: nowIso,
  };
  await putWithOutbox(db, 'stockBatches', batch);
  return batch;
}

export function getExpiringBatches(
  batches: StockBatch[],
  items: Item[],
  nowDate = new Date(),
  withinDays = 7
): { batch: StockBatch; item: Item; daysLeft: number }[] {
  const itemsById = new Map(items.map((it) => [it.id, it]));
  const todayStr = nowDate.toISOString().slice(0, 10);
  const cutoffStr = new Date(nowDate.getTime() + withinDays * DAY_MS)
    .toISOString()
    .slice(0, 10);

  return batches
    .filter((b) => b.qty > 0 && b.expiryDate <= cutoffStr)
    .map((batch) => {
      const item = itemsById.get(batch.itemId);
      const daysLeft = Math.ceil(
        (new Date(batch.expiryDate).getTime() - new Date(todayStr).getTime()) / DAY_MS
      );
      return item ? { batch, item, daysLeft } : null;
    })
    .filter((x): x is { batch: StockBatch; item: Item; daysLeft: number } => x !== null)
    .sort((a, b) => a.daysLeft - b.daysLeft);
}

/**
 * S5: Missed demand logging & weekly ranking.
 */
export async function logMissedDemand(
  db: BolMunimDB,
  rawName: string,
  itemId?: string,
  customerId?: string,
  nowIso = new Date().toISOString()
): Promise<MissedDemand> {
  const record: MissedDemand = {
    id: ulid(),
    rawName: rawName.trim(),
    itemId,
    customerId,
    at: nowIso,
  };
  await putWithOutbox(db, 'missedDemands', record);
  return record;
}

export function getWeeklyMissedDemandRanking(
  missedDemands: MissedDemand[],
  nowDate = new Date()
): { name: string; count: number; suggestStocking: boolean }[] {
  const weekAgoMs = nowDate.getTime() - 7 * DAY_MS;
  const counts = new Map<string, { displayName: string; count: number }>();

  for (const m of missedDemands) {
    if (new Date(m.at).getTime() < weekAgoMs) continue;
    const key = m.rawName.toLowerCase().trim();
    const existing = counts.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      counts.set(key, { displayName: m.rawName, count: 1 });
    }
  }

  return Array.from(counts.values())
    .map((v) => ({
      name: v.displayName,
      count: v.count,
      suggestStocking: v.count >= 3,
    }))
    .sort((a, b) => b.count - a.count);
}

/**
 * S6 & S7: Supplier orders & Reorder All.
 */
export async function createSupplierOrder(
  db: BolMunimDB,
  params: {
    supplierId: string;
    lines: { itemId: string; qty: number; unit: Unit }[];
    nowIso?: string;
  }
): Promise<SupplierOrder> {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const order: SupplierOrder = {
    id: ulid(),
    supplierId: params.supplierId,
    lines: params.lines,
    status: 'DRAFT',
    createdAt: nowIso,
    receipts: [],
    updatedAt: nowIso,
  };
  await putWithOutbox(db, 'supplierOrders', order);
  return order;
}

export async function markSupplierOrderSent(
  db: BolMunimDB,
  orderId: string
): Promise<void> {
  const order = await db.supplierOrders.get(orderId);
  if (!order) return;
  const nowIso = new Date().toISOString();
  await putWithOutbox(db, 'supplierOrders', {
    ...order,
    status: 'SENT',
    sentAt: nowIso,
    updatedAt: nowIso,
  });
}

export async function reorderAllLowStock(
  db: BolMunimDB,
  nowDate = new Date()
): Promise<SupplierOrder[]> {
  const [items, movements, suppliers] = await Promise.all([
    db.items.toArray(),
    db.stockMovements.toArray(),
    db.suppliers.toArray(),
  ]);
  const statuses = computeItemStockStatuses(items, movements, nowDate);
  const lowItems = statuses.filter((s) => s.isLow);
  const fallbackSupplierId = suppliers[0]?.id;
  if (!fallbackSupplierId || lowItems.length === 0) return [];

  const grouped = new Map<string, { itemId: string; qty: number; unit: Unit }[]>();
  for (const s of lowItems) {
    const supId = s.item.preferredSupplierId ?? fallbackSupplierId;
    const list = grouped.get(supId) ?? [];
    const targetQty = Math.max(1, (s.threshold ?? 5) * 2 - (s.stock ?? 0));
    list.push({ itemId: s.item.id, qty: targetQty, unit: s.item.unit });
    grouped.set(supId, list);
  }

  const created: SupplierOrder[] = [];
  for (const [supplierId, lines] of grouped.entries()) {
    created.push(
      await createSupplierOrder(db, {
        supplierId,
        lines,
        nowIso: nowDate.toISOString(),
      })
    );
  }
  return created;
}

export function buildSupplierOrderText(params: {
  shopName: string;
  supplier: Supplier;
  order: SupplierOrder;
  itemsById: Map<string, Item>;
}): string {
  const lines = params.order.lines.map((l) => {
    const item = params.itemsById.get(l.itemId);
    return `• ${item?.name ?? l.itemId}: ${l.qty} ${l.unit}`;
  });
  return [
    `Order from ${params.shopName} to ${params.supplier.name}`,
    '',
    ...lines,
    '',
    'Please confirm availability and dispatch.',
  ].join('\n');
}

/**
 * S8: Receive delivery, compare against open order, log mismatches & stock movements.
 */
export async function receiveSupplierDelivery(
  db: BolMunimDB,
  params: {
    supplierId?: string;
    lines: { item: Item; qty: number; unit: Unit }[];
    amountPaise?: number;
    mode?: 'cash' | 'upi' | 'credit';
    enteredBy: string;
    nowIso?: string;
  }
): Promise<{
  orderUpdated?: SupplierOrder;
  mismatches: { itemId: string; itemName: string; ordered: number; received: number }[];
}> {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const supplierOrders = await db.supplierOrders.toArray();
  const itemIds = new Set(params.lines.map((l) => l.item.id));

  // Find matching open SENT / PARTIALLY_RECEIVED supplier order
  const openOrder = supplierOrders
    .filter((o) => {
      if (o.status !== 'SENT' && o.status !== 'PARTIALLY_RECEIVED') return false;
      if (params.supplierId && o.supplierId !== params.supplierId) return false;
      return o.lines.some((ol) => itemIds.has(ol.itemId));
    })
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0];

  const mismatches: {
    itemId: string;
    itemName: string;
    ordered: number;
    received: number;
  }[] = [];

  for (const rec of params.lines) {
    const baseDelta = toBaseUnitQty(rec.qty, rec.unit, rec.item);
    await putWithOutbox(db, 'stockMovements', {
      id: ulid(),
      itemId: rec.item.id,
      qtyDelta: baseDelta,
      reason: 'PURCHASE',
      refId: openOrder?.id,
      at: nowIso,
    });
  }

  let orderUpdated: SupplierOrder | undefined;
  if (openOrder) {
    const receivedMap = new Map<string, number>();
    for (const r of openOrder.receipts) {
      for (const l of r.lines) {
        receivedMap.set(l.itemId, (receivedMap.get(l.itemId) ?? 0) + l.qty);
      }
    }
    const newReceiptLines: { itemId: string; qty: number }[] = [];
    for (const rec of params.lines) {
      receivedMap.set(rec.item.id, (receivedMap.get(rec.item.id) ?? 0) + rec.qty);
      newReceiptLines.push({ itemId: rec.item.id, qty: rec.qty });
    }

    let allFulfilled = true;
    for (const ol of openOrder.lines) {
      const totalRec = receivedMap.get(ol.itemId) ?? 0;
      if (totalRec < ol.qty) {
        allFulfilled = false;
        const matchedInput = params.lines.find((l) => l.item.id === ol.itemId);
        mismatches.push({
          itemId: ol.itemId,
          itemName: matchedInput?.item.name ?? ol.itemId,
          ordered: ol.qty,
          received: totalRec,
        });
      }
    }

    orderUpdated = {
      ...openOrder,
      status: allFulfilled ? 'RECEIVED' : 'PARTIALLY_RECEIVED',
      receipts: [
        ...openOrder.receipts,
        {
          at: nowIso,
          lines: newReceiptLines,
          mismatches: mismatches.map((m) => ({
            itemId: m.itemId,
            ordered: m.ordered,
            received: m.received,
          })),
        },
      ],
      updatedAt: nowIso,
    };
    await putWithOutbox(db, 'supplierOrders', orderUpdated);
  }

  if (params.amountPaise && params.amountPaise > 0) {
    const supId = params.supplierId ?? openOrder?.supplierId;
    const entry: LedgerEntry = {
      id: ulid(),
      groupId: ulid(),
      type: 'SUPPLIER_PURCHASE',
      amountPaise: params.amountPaise,
      mode: params.mode ?? 'credit',
      supplierId: supId,
      note: 'Supplier delivery',
      at: nowIso,
      enteredBy: params.enteredBy,
    };
    await appendLedgerEntries(db, [entry]);
  }

  return { orderUpdated, mismatches };
}

/**
 * S9: Supplier payment.
 */
export async function commitSupplierPayment(
  db: BolMunimDB,
  params: {
    supplierId: string;
    supplierName: string;
    amountPaise: number;
    mode: 'cash' | 'upi';
    enteredBy: string;
    voiceLogId?: string;
    nowIso?: string;
  }
): Promise<{ groupId: string; newPayablePaise: number }> {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const groupId = ulid();
  const entry: LedgerEntry = {
    id: ulid(),
    groupId,
    type: 'SUPPLIER_PAYMENT',
    amountPaise: params.amountPaise,
    mode: params.mode,
    supplierId: params.supplierId,
    note: `Paid to ${params.supplierName}`,
    at: nowIso,
    enteredBy: params.enteredBy,
    voiceLogId: params.voiceLogId,
  };
  await appendLedgerEntries(db, [entry]);
  const entries = await db.ledgerEntries.toArray();
  return {
    groupId,
    newPayablePaise: getSupplierPayablePaise(entries, params.supplierId),
  };
}

/**
 * S10: Update item cost/selling price + supplier quote; returns margin% warning if < 5%.
 */
export async function updateItemPriceAndQuote(
  db: BolMunimDB,
  params: {
    item: Item;
    costPaise?: number;
    sellingPaise?: number;
    supplierId?: string;
    nowIso?: string;
  }
): Promise<{ marginPct: number | null; lowMarginWarning: boolean }> {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const nextCost = params.costPaise ?? params.item.costPaise;
  const nextSelling = params.sellingPaise ?? params.item.sellingPaise;

  await putWithOutbox(db, 'items', {
    ...params.item,
    costPaise: nextCost,
    sellingPaise: nextSelling,
    updatedAt: nowIso,
  });

  if (params.supplierId && params.costPaise !== undefined) {
    const quote: SupplierQuote = {
      id: ulid(),
      supplierId: params.supplierId,
      itemId: params.item.id,
      ratePaise: params.costPaise,
      unit: params.item.unit,
      quotedAt: nowIso,
    };
    await putWithOutbox(db, 'supplierQuotes', quote);
  }

  let marginPct: number | null = null;
  let lowMarginWarning = false;
  if (nextCost !== undefined && nextSelling !== undefined && nextSelling > 0) {
    marginPct = Math.round(((nextSelling - nextCost) / nextSelling) * 100);
    lowMarginWarning = marginPct < 5;
  }

  return { marginPct, lowMarginWarning };
}

export async function recordSupplierScheme(
  db: BolMunimDB,
  params: {
    supplierId: string;
    itemId: string;
    buyQty: number;
    freeQty: number;
    validTill?: string;
  }
): Promise<Scheme> {
  const scheme: Scheme = {
    id: ulid(),
    supplierId: params.supplierId,
    itemId: params.itemId,
    buyQty: params.buyQty,
    freeQty: params.freeQty,
    validTill: params.validTill,
    updatedAt: new Date().toISOString(),
  };
  await putWithOutbox(db, 'schemes', scheme);
  return scheme;
}

/**
 * S11: Compare latest quotes per supplier for an item.
 */
export function compareSupplierPrices(
  itemId: string,
  quotes: SupplierQuote[],
  suppliers: Supplier[]
): { supplier: Supplier; ratePaise: number; unit: Unit; quotedAt: string }[] {
  const supById = new Map(suppliers.map((s) => [s.id, s]));
  const latestBySup = new Map<string, SupplierQuote>();

  for (const q of quotes) {
    if (q.itemId !== itemId) continue;
    const prev = latestBySup.get(q.supplierId);
    if (!prev || new Date(q.quotedAt).getTime() > new Date(prev.quotedAt).getTime()) {
      latestBySup.set(q.supplierId, q);
    }
  }

  return Array.from(latestBySup.values())
    .map((q) => {
      const sup = supById.get(q.supplierId);
      return sup
        ? {
            supplier: sup,
            ratePaise: q.ratePaise,
            unit: q.unit,
            quotedAt: q.quotedAt,
          }
        : null;
    })
    .filter(
      (x): x is { supplier: Supplier; ratePaise: number; unit: Unit; quotedAt: string } =>
        x !== null
    )
    .sort((a, b) => a.ratePaise - b.ratePaise);
}

/**
 * S12: Dead stock (stock > 0 and no sale for >= 30 days).
 */
export function getDeadStockItems(
  items: Item[],
  movements: StockMovement[],
  nowDate = new Date(),
  minDays = 30
): { item: Item; stock: number; daysSinceLastSale: number; lockedValuePaise: number }[] {
  const result: {
    item: Item;
    stock: number;
    daysSinceLastSale: number;
    lockedValuePaise: number;
  }[] = [];

  for (const item of items) {
    const stock = getStockOnHand(movements, item.id);
    if (stock === null || stock <= 0) continue;

    const sales = movements.filter(
      (m) => m.itemId === item.id && m.reason === 'SALE' && m.qtyDelta < 0
    );
    const lastSaleMs =
      sales.length > 0
        ? Math.max(...sales.map((s) => new Date(s.at).getTime()))
        : new Date(item.createdAt).getTime();

    const days = Math.floor((nowDate.getTime() - lastSaleMs) / DAY_MS);
    if (days >= minDays) {
      const unitVal = item.costPaise ?? item.sellingPaise ?? 0;
      result.push({
        item,
        stock,
        daysSinceLastSale: days,
        lockedValuePaise: Math.round(stock * unitVal),
      });
    }
  }

  return result.sort((a, b) => b.lockedValuePaise - a.lockedValuePaise);
}
