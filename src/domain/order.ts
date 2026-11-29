import { ulid } from 'ulid';
import type { BolMunimDB } from '@/db/schema';
import { appendLedgerEntries, putWithOutbox } from '@/db/outbox';
import type {
  Customer,
  CustomerOrder,
  CustomerOrderLine,
  CustomerOrderStatus,
  Item,
  Lang,
  LedgerEntry,
  StockMovement,
  Unit,
} from '@/db/types';
import { getStockOnHand, toBaseUnitQty } from './ledger';
import { resolveItem } from '@/nlu/resolver';
import { formatPaise } from '@/i18n/format';
import festivalsData from '@/data/festivals.json';

export interface RawOrderLineInput {
  name: string;
  qty: number;
  unit: Unit;
  /** Known catalogue item (e.g. when repeating an order); skips fuzzy matching. */
  itemId?: string;
}

/**
 * O4: Resolves raw lines against local Items catalog and computes prices + stock availability.
 */
export function resolveAndPriceOrderLines(
  rawLines: RawOrderLineInput[],
  items: Item[],
  movements: StockMovement[]
): { lines: CustomerOrderLine[]; totalPaise: number } {
  const lines: CustomerOrderLine[] = [];
  let totalPaise = 0;

  for (const raw of rawLines) {
    const known = raw.itemId ? items.find((i) => i.id === raw.itemId) : undefined;
    const res = known
      ? ({ status: 'matched', entity: known } as const)
      : resolveItem(raw.name, items);
    if (res.status !== 'matched') {
      lines.push({
        rawName: raw.name,
        qty: raw.qty,
        unit: raw.unit,
        status: 'unknown_item',
      });
      continue;
    }

    const item = res.entity;
    const baseQty = toBaseUnitQty(raw.qty, raw.unit, item);
    const stock = getStockOnHand(movements, item.id);

    if (item.trackStock && stock !== null && stock < baseQty) {
      const pricePaise = item.sellingPaise
        ? Math.round(item.sellingPaise * baseQty)
        : undefined;
      if (pricePaise) totalPaise += pricePaise;
      lines.push({
        itemId: item.id,
        rawName: item.name,
        qty: raw.qty,
        unit: raw.unit,
        pricePaise,
        status: 'out_of_stock',
      });
      continue;
    }

    if (item.sellingPaise === undefined) {
      lines.push({
        itemId: item.id,
        rawName: item.name,
        qty: raw.qty,
        unit: raw.unit,
        status: 'needs_price',
      });
      continue;
    }

    const pricePaise = Math.round(item.sellingPaise * baseQty);
    totalPaise += pricePaise;
    lines.push({
      itemId: item.id,
      rawName: item.name,
      qty: raw.qty,
      unit: raw.unit,
      pricePaise,
      status: 'matched',
    });
  }

  return { lines, totalPaise };
}

/**
 * O1 / O2: Create a CustomerOrder from voice/transcript.
 */
export async function createCustomerOrder(
  db: BolMunimDB,
  params: {
    customerId?: string;
    customerNameRaw: string;
    source: CustomerOrder['source'];
    transcript: string;
    rawLines: RawOrderLineInput[];
    deliveryRequired?: boolean;
    enteredBy: string;
    nowIso?: string;
  }
): Promise<CustomerOrder> {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const [items, movements] = await Promise.all([
    db.items.toArray(),
    db.stockMovements.toArray(),
  ]);

  const { lines, totalPaise } = resolveAndPriceOrderLines(
    params.rawLines,
    items,
    movements
  );

  const order: CustomerOrder = {
    id: ulid(),
    customerId: params.customerId,
    customerNameRaw: params.customerNameRaw,
    source: params.source,
    transcript: params.transcript,
    lines,
    deliveryRequired: params.deliveryRequired ?? true,
    deliveryChargePaise: 0,
    totalPaise,
    paymentMode: 'pending',
    status: 'NEW',
    statusHistory: [{ status: 'NEW', at: nowIso, by: params.enteredBy }],
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  await putWithOutbox(db, 'customerOrders', order);
  return order;
}

/**
 * O4 inline pricing helper: updates item sellingPaise & refreshes line price on order.
 */
export async function setOrderLinePrice(
  db: BolMunimDB,
  orderId: string,
  lineIdx: number,
  unitPricePaise: number
): Promise<CustomerOrder | null> {
  const order = await db.customerOrders.get(orderId);
  if (!order || !order.lines[lineIdx]) return null;

  const targetLine = order.lines[lineIdx];
  const nowIso = new Date().toISOString();

  if (targetLine.itemId) {
    const item = await db.items.get(targetLine.itemId);
    if (item) {
      await putWithOutbox(db, 'items', {
        ...item,
        sellingPaise: unitPricePaise,
        updatedAt: nowIso,
      });
    }
  }

  const updatedLines = order.lines.map((l, idx) => {
    if (idx !== lineIdx) return l;
    const pricePaise = Math.round(unitPricePaise * l.qty);
    return {
      ...l,
      pricePaise,
      status: 'matched' as const,
    };
  });

  const totalPaise = updatedLines.reduce((acc, l) => acc + (l.pricePaise ?? 0), 0);
  const updated: CustomerOrder = {
    ...order,
    lines: updatedLines,
    totalPaise,
    updatedAt: nowIso,
  };
  await putWithOutbox(db, 'customerOrders', updated);
  return updated;
}

/**
 * O5: Confirm order -> reserve stock (ORDER movements) + move status to CONFIRMED.
 */
export async function confirmCustomerOrder(
  db: BolMunimDB,
  orderId: string,
  enteredBy: string,
  nowIso = new Date().toISOString()
): Promise<CustomerOrder | null> {
  const order = await db.customerOrders.get(orderId);
  if (!order) return null;
  if (order.status !== 'NEW') return order;

  const [items, movements] = await Promise.all([
    db.items.toArray(),
    db.stockMovements.toArray(),
  ]);
  const itemsById = new Map(items.map((it) => [it.id, it]));

  const reservations: StockMovement[] = [];
  for (const line of order.lines) {
    if (!line.itemId) continue;
    const item = itemsById.get(line.itemId);
    if (!item || !item.trackStock) continue;
    const curStock = getStockOnHand(movements, item.id);
    if (curStock === null) continue;
    const baseQty = toBaseUnitQty(line.qty, line.unit, item);
    const reserveQty = Math.min(Math.max(0, curStock), baseQty);
    if (reserveQty > 0) {
      reservations.push({
        id: ulid(),
        itemId: item.id,
        qtyDelta: -reserveQty,
        reason: 'ORDER',
        refId: order.id,
        at: nowIso,
      });
    }
  }

  const updated: CustomerOrder = {
    ...order,
    status: 'CONFIRMED',
    statusHistory: [
      ...order.statusHistory,
      { status: 'CONFIRMED', at: nowIso, by: enteredBy },
    ],
    updatedAt: nowIso,
  };

  await db.transaction(
    'rw',
    [db.customerOrders, db.stockMovements, db.syncOutbox],
    async () => {
      await putWithOutbox(db, 'customerOrders', updated);
      for (const m of reservations) {
        await putWithOutbox(db, 'stockMovements', m);
      }
    }
  );

  return updated;
}

/**
 * O6: Transition order status; cancelling restores reserved stock.
 */
export async function transitionCustomerOrderStatus(
  db: BolMunimDB,
  orderId: string,
  nextStatus: CustomerOrderStatus,
  enteredBy: string,
  nowIso = new Date().toISOString()
): Promise<CustomerOrder | null> {
  const order = await db.customerOrders.get(orderId);
  if (!order) return null;

  const returnMovements: StockMovement[] = [];
  if (nextStatus === 'CANCELLED' && order.status !== 'CANCELLED') {
    const existingReserved = await db.stockMovements
      .where('refId')
      .equals(order.id)
      .toArray();
    for (const m of existingReserved) {
      if (m.reason === 'ORDER' && m.qtyDelta < 0) {
        returnMovements.push({
          id: ulid(),
          itemId: m.itemId,
          qtyDelta: -m.qtyDelta,
          reason: 'RETURN',
          refId: order.id,
          at: nowIso,
        });
      }
    }
  }

  const updated: CustomerOrder = {
    ...order,
    status: nextStatus,
    statusHistory: [
      ...order.statusHistory,
      { status: nextStatus, at: nowIso, by: enteredBy },
    ],
    updatedAt: nowIso,
  };

  await db.transaction(
    'rw',
    [db.customerOrders, db.stockMovements, db.syncOutbox],
    async () => {
      await putWithOutbox(db, 'customerOrders', updated);
      for (const m of returnMovements) {
        await putWithOutbox(db, 'stockMovements', m);
      }
    }
  );

  return updated;
}

export async function assignCustomerOrderHelper(
  db: BolMunimDB,
  orderId: string,
  helperId: string
): Promise<void> {
  const order = await db.customerOrders.get(orderId);
  if (!order) return;
  await putWithOutbox(db, 'customerOrders', {
    ...order,
    assignedHelperId: helperId,
    updatedAt: new Date().toISOString(),
  });
}

/**
 * O8: Settle a delivered order to the shared ledger (SALE for cash/upi, CREDIT_GIVEN for udhaar).
 */
export async function settleCustomerOrderPayment(
  db: BolMunimDB,
  params: {
    orderId: string;
    paymentMode: 'cash' | 'upi' | 'credit';
    enteredBy: string;
    nowIso?: string;
  }
): Promise<{ groupId: string; order: CustomerOrder } | null> {
  const order = await db.customerOrders.get(params.orderId);
  if (!order) return null;

  const nowIso = params.nowIso ?? new Date().toISOString();
  const groupId = ulid();

  // Ensure stock is reserved if order wasn't previously confirmed
  const existingMovs = await db.stockMovements
    .where('refId')
    .equals(order.id)
    .toArray();
  const alreadyReserved = existingMovs.some((m) => m.reason === 'ORDER');

  const items = await db.items.toArray();
  const itemsById = new Map(items.map((it) => [it.id, it]));
  const allMovements = await db.stockMovements.toArray();

  const extraMovements: StockMovement[] = [];
  if (!alreadyReserved) {
    for (const line of order.lines) {
      if (!line.itemId) continue;
      const item = itemsById.get(line.itemId);
      if (!item || !item.trackStock) continue;
      const curStock = getStockOnHand(allMovements, item.id);
      if (curStock === null) continue;
      const baseQty = toBaseUnitQty(line.qty, line.unit, item);
      const deduct = Math.min(Math.max(0, curStock), baseQty);
      if (deduct > 0) {
        extraMovements.push({
          id: ulid(),
          itemId: item.id,
          qtyDelta: -deduct,
          reason: 'SALE',
          refId: order.id,
          at: nowIso,
        });
      }
    }
  }

  const ledgerLines = order.lines
    .filter((l) => Boolean(l.itemId))
    .map((l) => ({
      itemId: l.itemId!,
      qty: l.qty,
      unit: l.unit,
      linePaise: l.pricePaise ?? 0,
    }));

  const isCredit = params.paymentMode === 'credit';
  const entry: LedgerEntry = {
    id: ulid(),
    groupId,
    type: isCredit ? 'CREDIT_GIVEN' : 'SALE',
    amountPaise: order.totalPaise,
    mode: params.paymentMode,
    customerId: order.customerId,
    upiVerified: params.paymentMode === 'upi' ? true : undefined,
    lines: ledgerLines.length > 0 ? ledgerLines : undefined,
    note: `Order: ${order.customerNameRaw}`,
    at: nowIso,
    enteredBy: params.enteredBy,
  };

  const nextStatus: CustomerOrderStatus = isCredit ? 'DELIVERED' : 'PAID';
  const updatedOrder: CustomerOrder = {
    ...order,
    paymentMode: params.paymentMode,
    status: nextStatus,
    statusHistory: [
      ...order.statusHistory,
      { status: nextStatus, at: nowIso, by: params.enteredBy },
    ],
    updatedAt: nowIso,
  };

  await db.transaction(
    'rw',
    [db.ledgerEntries, db.customerOrders, db.stockMovements, db.syncOutbox],
    async () => {
      await appendLedgerEntries(db, [entry]);
      await putWithOutbox(db, 'customerOrders', updatedOrder);
      for (const m of extraMovements) {
        await putWithOutbox(db, 'stockMovements', m);
      }
    }
  );

  return { groupId, order: updatedOrder };
}

/**
 * O9: Repeat a customer's most recent order into a NEW draft.
 */
export async function repeatCustomerOrder(
  db: BolMunimDB,
  customer: Customer,
  enteredBy: string,
  nowIso = new Date().toISOString()
): Promise<CustomerOrder | null> {
  const orders = await db.customerOrders
    .where('customerId')
    .equals(customer.id)
    .toArray();
  // "Pichla order" means the last order the customer actually kept. Cancelled
  // orders are skipped, and ties on createdAt fall back to the ULID id, which
  // is monotonic, so the most recently created order always wins.
  const latest = orders
    .filter((o) => o.status !== 'CANCELLED')
    .sort((a, b) => {
      const byTime = new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      return byTime !== 0 ? byTime : b.id.localeCompare(a.id);
    })[0];
  if (!latest) return null;

  // Re-price against today's catalogue and stock instead of copying old prices.
  return createCustomerOrder(db, {
    customerId: customer.id,
    customerNameRaw: latest.customerNameRaw,
    source: 'owner_voice',
    transcript: latest.transcript,
    rawLines: latest.lines.map((l) => ({
      name: l.rawName,
      qty: l.qty,
      unit: l.unit,
      itemId: l.itemId,
    })),
    deliveryRequired: latest.deliveryRequired,
    enteredBy,
    nowIso,
  });
}

/**
 * O5: Build itemised WhatsApp bill preview text.
 */
export function buildOrderBillText(params: {
  shopName: string;
  order: CustomerOrder;
  upiId?: string;
}): string {
  const itemLines = params.order.lines.map(
    (l) =>
      `• ${l.rawName} (${l.qty} ${l.unit}): ${
        l.pricePaise ? formatPaise(l.pricePaise) : 'TBD'
      }`
  );
  const upi =
    params.upiId && params.order.totalPaise > 0
      ? `\nUPI: upi://pay?pa=${encodeURIComponent(params.upiId)}&pn=${encodeURIComponent(params.shopName)}&am=${Math.round(params.order.totalPaise / 100)}&cu=INR`
      : '';

  return [
    `${params.shopName} — Bill`,
    `Customer: ${params.order.customerNameRaw}`,
    '',
    ...itemLines,
    '',
    `Total: ${formatPaise(params.order.totalPaise)}`,
    upi,
  ]
    .filter(Boolean)
    .join('\n');
}

export interface RetentionNudge {
  customer: Customer;
  item: Item;
  daysSinceLast: number;
  typicalGapDays: number;
  messageText: string;
}

/**
 * O10: Reorder nudges + seasonal festival message previews.
 */
export function computeRetentionNudges(
  customers: Customer[],
  items: Item[],
  entries: LedgerEntry[],
  shopName: string,
  nowDate = new Date()
): {
  reorderNudges: RetentionNudge[];
  festivalNudges: { name: string; text: string; todoNote: string }[];
} {
  const itemsById = new Map(items.map((it) => [it.id, it]));
  const custById = new Map(customers.map((c) => [c.id, c]));
  const reorderNudges: RetentionNudge[] = [];

  // Map (customerId + itemId) -> sorted purchase timestamps
  const historyMap = new Map<string, number[]>();
  for (const e of entries) {
    if (e.reversedBy || e.reversalOf || !e.customerId || !e.lines) continue;
    const ts = new Date(e.at).getTime();
    for (const l of e.lines) {
      const key = `${e.customerId}::${l.itemId}`;
      const list = historyMap.get(key) ?? [];
      list.push(ts);
      historyMap.set(key, list);
    }
  }

  for (const [key, timestamps] of historyMap.entries()) {
    if (timestamps.length < 2) continue;
    timestamps.sort((a, b) => a - b);
    const [custId, itemId] = key.split('::');
    const customer = custById.get(custId);
    const item = itemsById.get(itemId);
    if (!customer || !item || customer.archived) continue;

    const gaps: number[] = [];
    for (let i = 1; i < timestamps.length; i++) {
      gaps.push((timestamps[i] - timestamps[i - 1]) / 86400000);
    }
    const avgGap = Math.max(3, Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length));
    const daysSinceLast = Math.floor(
      (nowDate.getTime() - timestamps[timestamps.length - 1]) / 86400000
    );

    if (daysSinceLast >= Math.max(2, avgGap - 3)) {
      const lang: Lang = customer.language ?? 'hi';
      const msg =
        lang === 'en'
          ? `Hello ${customer.name}, ${shopName}: fresh ${item.name} is in stock. Reply or speak to reorder!`
          : `नमस्ते ${customer.name} जी, ${shopName} से: ताज़ा ${item.name} स्टॉक में है। ऑर्डर भेजना हो तो बोल दीजिए!`;
      reorderNudges.push({
        customer,
        item,
        daysSinceLast,
        typicalGapDays: avgGap,
        messageText: msg,
      });
    }
  }

  const festivalNudges = festivalsData.festivals.slice(0, 3).map((f) => ({
    name: f.name,
    text: f.sampleNudge.hi,
    todoNote: f.todo,
  }));

  return {
    reorderNudges: reorderNudges.slice(0, 6),
    festivalNudges,
  };
}
