import { ulid } from 'ulid';
import type { BolMunimDB } from '@/db/schema';
import { appendLedgerEntries, putWithOutbox } from '@/db/outbox';
import type {
  Customer,
  ExpenseCategory,
  HelperEvent,
  Item,
  Lang,
  LedgerEntry,
  LedgerLine,
  StockMovement,
  Unit,
} from '@/db/types';
import {
  computeCustomerFifoAgeing,
  computeTrustScore,
  getCustomerBalancePaise,
  getStockOnHand,
  toBaseUnitQty,
  type TrustScoreResult,
} from './ledger';
import { formatLocalDate, formatLocalTime, formatPaise } from '@/i18n/format';
import { t } from '@/i18n';

export interface KhataWriteResult {
  groupId: string;
  entries: LedgerEntry[];
  stockMovements: StockMovement[];
  replyKey: string;
  replyParams: Record<string, string | number>;
  askUpiVerify?: boolean;
  upiEntryId?: string;
}

export interface ResolvedLineInput {
  item: Item;
  qty: number;
  unit: Unit;
  linePaise?: number;
}

/**
 * K1: Add credit (udhaar) with optional item lines + stock reduction.
 */
export async function commitAddCredit(
  db: BolMunimDB,
  params: {
    customerId: string;
    customerName: string;
    amountPaise: number;
    lines?: ResolvedLineInput[];
    note?: string;
    enteredBy: string;
    voiceLogId?: string;
    nowIso?: string;
  }
): Promise<KhataWriteResult> {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const groupId = ulid();
  const entryId = ulid();

  const existingMovements = await db.stockMovements.toArray();
  const stockMovements: StockMovement[] = [];
  const ledgerLines: LedgerLine[] | undefined = params.lines?.map((l) => {
    const baseQty = toBaseUnitQty(l.qty, l.unit, l.item);
    const computedLine =
      l.linePaise ??
      (l.item.sellingPaise ? Math.round(l.item.sellingPaise * baseQty) : 0);
    return {
      itemId: l.item.id,
      qty: l.qty,
      unit: l.unit,
      linePaise: computedLine,
    };
  });

  if (params.lines) {
    for (const l of params.lines) {
      const currentStock = getStockOnHand(existingMovements, l.item.id);
      if (l.item.trackStock && currentStock !== null) {
        const baseQty = toBaseUnitQty(l.qty, l.unit, l.item);
        const deduct = Math.min(Math.max(0, currentStock), baseQty);
        if (deduct > 0) {
          stockMovements.push({
            id: ulid(),
            itemId: l.item.id,
            qtyDelta: -deduct,
            reason: 'SALE',
            refId: entryId,
            at: nowIso,
          });
        }
      }
    }
  }

  const entry: LedgerEntry = {
    id: entryId,
    groupId,
    type: 'CREDIT_GIVEN',
    amountPaise: params.amountPaise,
    mode: 'credit',
    customerId: params.customerId,
    lines: ledgerLines && ledgerLines.length > 0 ? ledgerLines : undefined,
    note: params.note,
    at: nowIso,
    enteredBy: params.enteredBy,
    voiceLogId: params.voiceLogId,
  };

  await db.transaction('rw', [db.ledgerEntries, db.stockMovements, db.syncOutbox], async () => {
    await appendLedgerEntries(db, [entry]);
    for (const mov of stockMovements) {
      await putWithOutbox(db, 'stockMovements', mov);
    }
  });

  const allEntries = await db.ledgerEntries.toArray();
  const newBalance = getCustomerBalancePaise(allEntries, params.customerId);

  return {
    groupId,
    entries: [entry],
    stockMovements,
    replyKey: 'replies.saved_with_balance',
    replyParams: {
      name: params.customerName,
      balance: Math.round(newBalance / 100),
    },
  };
}

/**
 * K2: Record customer payment (cash or UPI).
 */
export async function commitRecordPayment(
  db: BolMunimDB,
  params: {
    customerId: string;
    customerName: string;
    amountPaise: number;
    mode: 'cash' | 'upi';
    note?: string;
    enteredBy: string;
    voiceLogId?: string;
    nowIso?: string;
  }
): Promise<KhataWriteResult> {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const groupId = ulid();
  const entryId = ulid();

  const entry: LedgerEntry = {
    id: entryId,
    groupId,
    type: 'PAYMENT_RECEIVED',
    amountPaise: params.amountPaise,
    mode: params.mode,
    customerId: params.customerId,
    upiVerified: params.mode === 'upi' ? false : undefined,
    note: params.note,
    at: nowIso,
    enteredBy: params.enteredBy,
    voiceLogId: params.voiceLogId,
  };

  await db.transaction('rw', [db.ledgerEntries, db.syncOutbox], async () => {
    await appendLedgerEntries(db, [entry]);
  });

  const allEntries = await db.ledgerEntries.toArray();
  const newBalance = getCustomerBalancePaise(allEntries, params.customerId);

  return {
    groupId,
    entries: [entry],
    stockMovements: [],
    replyKey: 'replies.saved_with_balance',
    replyParams: {
      name: params.customerName,
      balance: Math.round(newBalance / 100),
    },
    askUpiVerify: params.mode === 'upi',
    upiEntryId: params.mode === 'upi' ? entryId : undefined,
  };
}

export async function markUpiVerified(
  db: BolMunimDB,
  entryId: string,
  verified: boolean
): Promise<void> {
  const existing = await db.ledgerEntries.get(entryId);
  if (!existing) return;
  await putWithOutbox(db, 'ledgerEntries', {
    ...existing,
    upiVerified: verified,
  });
}

/**
 * K3: Record cash/UPI sale (itemized or anonymous).
 */
export async function commitRecordSale(
  db: BolMunimDB,
  params: {
    amountPaise: number;
    mode: 'cash' | 'upi';
    customerId?: string;
    lines?: ResolvedLineInput[];
    note?: string;
    enteredBy: string;
    voiceLogId?: string;
    nowIso?: string;
  }
): Promise<KhataWriteResult> {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const groupId = ulid();
  const entryId = ulid();

  const existingMovements = await db.stockMovements.toArray();
  const stockMovements: StockMovement[] = [];
  const ledgerLines: LedgerLine[] | undefined = params.lines?.map((l) => {
    const baseQty = toBaseUnitQty(l.qty, l.unit, l.item);
    const computedLine =
      l.linePaise ??
      (l.item.sellingPaise ? Math.round(l.item.sellingPaise * baseQty) : 0);
    return {
      itemId: l.item.id,
      qty: l.qty,
      unit: l.unit,
      linePaise: computedLine,
    };
  });

  if (params.lines) {
    for (const l of params.lines) {
      const currentStock = getStockOnHand(existingMovements, l.item.id);
      if (l.item.trackStock && currentStock !== null) {
        const baseQty = toBaseUnitQty(l.qty, l.unit, l.item);
        const deduct = Math.min(Math.max(0, currentStock), baseQty);
        if (deduct > 0) {
          stockMovements.push({
            id: ulid(),
            itemId: l.item.id,
            qtyDelta: -deduct,
            reason: 'SALE',
            refId: entryId,
            at: nowIso,
          });
        }
      }
    }
  }

  const entry: LedgerEntry = {
    id: entryId,
    groupId,
    type: 'SALE',
    amountPaise: params.amountPaise,
    mode: params.mode,
    customerId: params.customerId,
    upiVerified: params.mode === 'upi' ? false : undefined,
    lines: ledgerLines && ledgerLines.length > 0 ? ledgerLines : undefined,
    note: params.note,
    at: nowIso,
    enteredBy: params.enteredBy,
    voiceLogId: params.voiceLogId,
  };

  await db.transaction('rw', [db.ledgerEntries, db.stockMovements, db.syncOutbox], async () => {
    await appendLedgerEntries(db, [entry]);
    for (const mov of stockMovements) {
      await putWithOutbox(db, 'stockMovements', mov);
    }
  });

  return {
    groupId,
    entries: [entry],
    stockMovements,
    replyKey: 'replies.saved',
    replyParams: {},
    askUpiVerify: params.mode === 'upi',
    upiEntryId: params.mode === 'upi' ? entryId : undefined,
  };
}

/**
 * K4: Record shop expense.
 */
export async function commitRecordExpense(
  db: BolMunimDB,
  params: {
    category: ExpenseCategory;
    amountPaise: number;
    mode: 'cash' | 'upi';
    note?: string;
    enteredBy: string;
    voiceLogId?: string;
    nowIso?: string;
  }
): Promise<KhataWriteResult> {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const groupId = ulid();
  const entry: LedgerEntry = {
    id: ulid(),
    groupId,
    type: 'EXPENSE',
    amountPaise: params.amountPaise,
    mode: params.mode,
    category: params.category,
    note: params.note,
    at: nowIso,
    enteredBy: params.enteredBy,
    voiceLogId: params.voiceLogId,
  };

  await db.transaction('rw', [db.ledgerEntries, db.syncOutbox], async () => {
    await appendLedgerEntries(db, [entry]);
  });

  return {
    groupId,
    entries: [entry],
    stockMovements: [],
    replyKey: 'replies.saved',
    replyParams: {},
  };
}

/**
 * K5: Personal withdrawal (kept separate from shop expenses).
 */
export async function commitPersonalWithdrawal(
  db: BolMunimDB,
  params: {
    amountPaise: number;
    note?: string;
    enteredBy: string;
    voiceLogId?: string;
    nowIso?: string;
  }
): Promise<KhataWriteResult> {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const groupId = ulid();
  const entry: LedgerEntry = {
    id: ulid(),
    groupId,
    type: 'PERSONAL_WITHDRAWAL',
    amountPaise: params.amountPaise,
    mode: 'cash',
    note: params.note,
    at: nowIso,
    enteredBy: params.enteredBy,
    voiceLogId: params.voiceLogId,
  };

  await db.transaction('rw', [db.ledgerEntries, db.syncOutbox], async () => {
    await appendLedgerEntries(db, [entry]);
  });

  return {
    groupId,
    entries: [entry],
    stockMovements: [],
    replyKey: 'replies.saved',
    replyParams: {},
  };
}

/**
 * K11: Helper advance / absence / attendance + summary query.
 */
export async function commitHelperEvent(
  db: BolMunimDB,
  params: {
    helperId: string;
    helperName: string;
    type: 'ADVANCE' | 'ABSENT' | 'PRESENT';
    amountPaise?: number;
    date?: string;
    enteredBy: string;
    voiceLogId?: string;
    nowIso?: string;
  }
): Promise<KhataWriteResult> {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const dateStr = params.date ?? nowIso.slice(0, 10);
  const groupId = ulid();
  const entries: LedgerEntry[] = [];

  const event: HelperEvent = {
    id: ulid(),
    helperId: params.helperId,
    type: params.type,
    amountPaise: params.amountPaise,
    date: dateStr,
  };

  if (params.type === 'ADVANCE' && params.amountPaise && params.amountPaise > 0) {
    entries.push({
      id: ulid(),
      groupId,
      type: 'HELPER_ADVANCE',
      amountPaise: params.amountPaise,
      mode: 'cash',
      helperId: params.helperId,
      note: `${params.helperName} advance`,
      at: nowIso,
      enteredBy: params.enteredBy,
      voiceLogId: params.voiceLogId,
    });
  }

  await db.transaction('rw', [db.helperEvents, db.ledgerEntries, db.syncOutbox], async () => {
    await putWithOutbox(db, 'helperEvents', event);
    if (entries.length > 0) {
      await appendLedgerEntries(db, entries);
    }
  });

  return {
    groupId,
    entries,
    stockMovements: [],
    replyKey: 'replies.saved',
    replyParams: {},
  };
}

export async function getHelperSummary(db: BolMunimDB, helperId: string) {
  const helper = await db.helpers.get(helperId);
  const events = await db.helperEvents
    .where('helperId')
    .equals(helperId)
    .toArray();
  const advancesPaise = events
    .filter((e) => e.type === 'ADVANCE')
    .reduce((acc, e) => acc + (e.amountPaise ?? 0), 0);
  const absentDays = events.filter((e) => e.type === 'ABSENT').length;
  const salaryPaise = helper?.monthlySalaryPaise ?? 0;
  const netSalaryPaise = Math.max(0, salaryPaise - advancesPaise);
  return {
    helper,
    events,
    advancesPaise,
    absentDays,
    netSalaryPaise,
  };
}

/**
 * K6 & K7: Query customer balance and full pending debtors list.
 */
export interface PendingDebtorRow {
  customer: Customer;
  balancePaise: number;
  oldestUnpaidDays: number;
  trust: TrustScoreResult;
}

export function getPendingDebtors(
  customers: Customer[],
  entries: LedgerEntry[],
  asOfIso: string,
  overdueAfterDays = 7
): PendingDebtorRow[] {
  return customers
    .filter((c) => !c.archived)
    .map((c) => {
      const ageing = computeCustomerFifoAgeing(
        entries,
        c.id,
        asOfIso,
        overdueAfterDays
      );
      const trust = computeTrustScore(entries, c.id, asOfIso, overdueAfterDays);
      return {
        customer: c,
        balancePaise: ageing.balancePaise,
        oldestUnpaidDays: ageing.oldestUnpaidDays,
        trust,
      };
    })
    .filter((row) => row.balancePaise > 0)
    .sort((a, b) => {
      if (b.balancePaise !== a.balancePaise) {
        return b.balancePaise - a.balancePaise;
      }
      return b.oldestUnpaidDays - a.oldestUnpaidDays;
    });
}

/**
 * K10: Build WhatsApp statement preview text for dispute proof.
 */
export function buildCustomerStatementText(params: {
  shopName: string;
  customer: Customer;
  entries: LedgerEntry[];
  lang: Lang;
  upiId?: string;
}): string {
  const custEntries = params.entries
    .filter(
      (e) =>
        !e.reversedBy &&
        !e.reversalOf &&
        e.customerId === params.customer.id &&
        (e.type === 'CREDIT_GIVEN' ||
          e.type === 'PAYMENT_RECEIVED' ||
          e.type === 'WRITE_OFF')
    )
    .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
    .slice(0, 10);

  const balancePaise = getCustomerBalancePaise(params.entries, params.customer.id);
  const lines = custEntries.map((e) => {
    const sign = e.type === 'CREDIT_GIVEN' ? '+' : '-';
    const label =
      e.type === 'CREDIT_GIVEN'
        ? 'Udhaar'
        : e.type === 'PAYMENT_RECEIVED'
          ? 'Jama'
          : 'Write-off';
    return `• ${formatLocalDate(e.at, params.lang)} ${formatLocalTime(e.at, params.lang)} — ${label}: ${sign}${formatPaise(e.amountPaise)}`;
  });

  const header = `${params.shopName} — ${params.customer.name}`;
  const balLine = `Total baaki: ${formatPaise(balancePaise)}`;
  const upiLine =
    params.upiId && balancePaise > 0
      ? `\n${t(params.lang, 'reminders.upi_line', {
          upiLink: `upi://pay?pa=${encodeURIComponent(params.upiId)}&pn=${encodeURIComponent(params.shopName)}&am=${Math.round(balancePaise / 100)}&cu=INR`,
        })}`
      : '';

  return [header, balLine, '', ...lines, upiLine].filter(Boolean).join('\n');
}
