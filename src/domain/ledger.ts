import type {
  Item,
  LedgerEntry,
  StockMovement,
  Unit,
} from '@/db/types';

const DAY_MS = 24 * 60 * 60 * 1000;

export function isActiveEntry(entry: LedgerEntry): boolean {
  return !entry.reversedBy && !entry.reversalOf;
}

export function getActiveLedgerEntries(entries: LedgerEntry[]): LedgerEntry[] {
  return entries.filter(isActiveEntry);
}

export function getCustomerBalancePaise(
  entries: LedgerEntry[],
  customerId: string
): number {
  let balance = 0;
  for (const entry of entries) {
    if (!isActiveEntry(entry) || entry.customerId !== customerId) continue;
    if (entry.type === 'CREDIT_GIVEN') {
      balance += entry.amountPaise;
    } else if (
      entry.type === 'PAYMENT_RECEIVED' ||
      entry.type === 'WRITE_OFF'
    ) {
      balance -= entry.amountPaise;
    }
  }
  return balance;
}

export interface UnpaidCreditSlice {
  entryId: string;
  at: string;
  originalPaise: number;
  remainingPaise: number;
  ageDays: number;
  isOverdue: boolean;
}

export interface CustomerAgeingResult {
  balancePaise: number;
  creditCount: number;
  unpaidSlices: UnpaidCreditSlice[];
  oldestUnpaidAt: string | null;
  oldestUnpaidDays: number;
  overduePaise: number;
  averageDaysToRepay: number;
  clearedWithin14DaysShare: number;
  clearedCreditsCount: number;
}

export type TrustTier = 'green' | 'amber' | 'red' | 'new';

export interface TrustScoreResult {
  score: number;
  tier: TrustTier;
  creditCount: number;
  averageDaysToRepay: number;
  overdueShare: number;
}

function diffDaysFloor(laterIso: string, earlierIso: string): number {
  const diff = new Date(laterIso).getTime() - new Date(earlierIso).getTime();
  return Math.max(0, Math.floor(diff / DAY_MS));
}

/**
 * FIFO ageing: apply active PAYMENT_RECEIVED and WRITE_OFF entries to the oldest CREDIT_GIVEN entries first.
 */
export function computeCustomerFifoAgeing(
  entries: LedgerEntry[],
  customerId: string,
  asOfIso: string,
  overdueAfterDays = 7
): CustomerAgeingResult {
  const relevant = entries
    .filter((e) => isActiveEntry(e) && e.customerId === customerId)
    .sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());

  interface CreditState {
    entry: LedgerEntry;
    remainingPaise: number;
    clearedAt?: string;
  }

  const credits: CreditState[] = [];
  const payments: LedgerEntry[] = [];

  for (const entry of relevant) {
    if (entry.type === 'CREDIT_GIVEN' && entry.amountPaise > 0) {
      credits.push({ entry, remainingPaise: entry.amountPaise });
    } else if (
      (entry.type === 'PAYMENT_RECEIVED' || entry.type === 'WRITE_OFF') &&
      entry.amountPaise > 0
    ) {
      payments.push(entry);
    }
  }

  let creditIdx = 0;
  for (const payment of payments) {
    let remainingPay = payment.amountPaise;
    while (remainingPay > 0 && creditIdx < credits.length) {
      const target = credits[creditIdx];
      const applied = Math.min(remainingPay, target.remainingPaise);
      target.remainingPaise -= applied;
      remainingPay -= applied;
      if (target.remainingPaise === 0) {
        target.clearedAt = payment.at;
        creditIdx++;
      }
    }
  }

  const unpaidSlices: UnpaidCreditSlice[] = [];
  let overduePaise = 0;
  let balancePaise = 0;

  let clearedCount = 0;
  let clearedWithin14 = 0;
  let totalDaysToRepay = 0;

  for (const c of credits) {
    if (c.remainingPaise > 0) {
      const ageDays = diffDaysFloor(asOfIso, c.entry.at);
      const isOverdue = ageDays >= overdueAfterDays;
      if (isOverdue) {
        overduePaise += c.remainingPaise;
      }
      balancePaise += c.remainingPaise;
      unpaidSlices.push({
        entryId: c.entry.id,
        at: c.entry.at,
        originalPaise: c.entry.amountPaise,
        remainingPaise: c.remainingPaise,
        ageDays,
        isOverdue,
      });
    } else if (c.clearedAt) {
      clearedCount++;
      const days = diffDaysFloor(c.clearedAt, c.entry.at);
      totalDaysToRepay += days;
      if (days <= 14) {
        clearedWithin14++;
      }
    }
  }

  // Account for any advance payment exceeding credits
  const netBalance = getCustomerBalancePaise(entries, customerId);
  const oldestSlice = unpaidSlices[0] ?? null;

  return {
    balancePaise: netBalance,
    creditCount: credits.length,
    unpaidSlices,
    oldestUnpaidAt: oldestSlice ? oldestSlice.at : null,
    oldestUnpaidDays: oldestSlice ? oldestSlice.ageDays : 0,
    overduePaise,
    averageDaysToRepay: clearedCount > 0 ? totalDaysToRepay / clearedCount : 0,
    clearedWithin14DaysShare:
      clearedCount > 0 ? clearedWithin14 / clearedCount : 1,
    clearedCreditsCount: clearedCount,
  };
}

/**
 * Trust score (0..100) per Section 8.1:
 * Start at 100.
 * - min(40, averageDaysToRepay * 1.5)
 * - 40 * (share of outstanding credit that is overdue)
 * - 20 if fewer than half of past credits were cleared within 14 days
 * Green >= 70, Amber 40..69, Red < 40. Customers with < 3 credits get tier 'new'.
 */
export function computeTrustScore(
  entries: LedgerEntry[],
  customerId: string,
  asOfIso: string,
  overdueAfterDays = 7
): TrustScoreResult {
  const ageing = computeCustomerFifoAgeing(
    entries,
    customerId,
    asOfIso,
    overdueAfterDays
  );

  if (ageing.creditCount < 3) {
    return {
      score: 100,
      tier: 'new',
      creditCount: ageing.creditCount,
      averageDaysToRepay: ageing.averageDaysToRepay,
      overdueShare: 0,
    };
  }

  const outstandingPositive = Math.max(0, ageing.balancePaise);
  const overdueShare =
    outstandingPositive > 0
      ? Math.min(1, ageing.overduePaise / outstandingPositive)
      : 0;

  // If no credits have been cleared yet and unpaid credit is old, include oldest age as proxy
  const effectiveAvgDays =
    ageing.clearedCreditsCount > 0
      ? ageing.averageDaysToRepay
      : ageing.oldestUnpaidDays;

  let score = 100;
  score -= Math.min(40, effectiveAvgDays * 1.5);
  score -= 40 * overdueShare;
  if (
    ageing.clearedCreditsCount > 0 &&
    ageing.clearedWithin14DaysShare < 0.5
  ) {
    score -= 20;
  }

  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const tier: TrustTier =
    clamped >= 70 ? 'green' : clamped >= 40 ? 'amber' : 'red';

  return {
    score: clamped,
    tier,
    creditCount: ageing.creditCount,
    averageDaysToRepay: ageing.averageDaysToRepay,
    overdueShare,
  };
}

/**
 * Accrual revenue: SALE + CREDIT_GIVEN. Payments received are not revenue.
 */
export function getRevenuePaise(entries: LedgerEntry[]): number {
  let total = 0;
  for (const entry of entries) {
    if (!isActiveEntry(entry)) continue;
    if (entry.type === 'SALE' || entry.type === 'CREDIT_GIVEN') {
      total += entry.amountPaise;
    }
  }
  return total;
}

/**
 * Converts quantity in `fromUnit` into `item.unit` (base unit).
 */
export function toBaseUnitQty(
  qty: number,
  fromUnit: Unit,
  item?: Pick<Item, 'unit' | 'unitConversions'>
): number {
  if (!item || fromUnit === item.unit) return qty;
  const customFactor = item.unitConversions?.[fromUnit];
  if (customFactor && customFactor > 0) {
    return qty * customFactor;
  }
  if (item.unit === 'kg' && fromUnit === 'g') return qty / 1000;
  if (item.unit === 'g' && fromUnit === 'kg') return qty * 1000;
  if (item.unit === 'l' && fromUnit === 'ml') return qty / 1000;
  if (item.unit === 'ml' && fromUnit === 'l') return qty * 1000;
  if (item.unit === 'pcs' && fromUnit === 'dozen') return qty * 12;
  if (item.unit === 'dozen' && fromUnit === 'pcs') return qty / 12;
  return qty;
}

export interface GrossProfitSummary {
  knownProfitPaise: number;
  knownCostSalesPaise: number;
  totalSalesPaise: number;
  unknownCostSalesPaise: number;
  unknownCostSalesPct: number;
  itemsMissingCostIds: string[];
}

/**
 * Gross profit over SALE (and itemized CREDIT_GIVEN) lines where item costPaise is known.
 */
export function getGrossProfitSummary(
  entries: LedgerEntry[],
  itemsById: Map<string, Item>
): GrossProfitSummary {
  let knownProfitPaise = 0;
  let knownCostSalesPaise = 0;
  let totalSalesPaise = 0;
  const missingCostSet = new Set<string>();

  for (const entry of entries) {
    if (!isActiveEntry(entry)) continue;
    if (entry.type !== 'SALE' && entry.type !== 'CREDIT_GIVEN') continue;

    if (entry.lines && entry.lines.length > 0) {
      let linesTotal = 0;
      for (const line of entry.lines) {
        linesTotal += line.linePaise;
        totalSalesPaise += line.linePaise;
        const item = itemsById.get(line.itemId);
        if (item && typeof item.costPaise === 'number') {
          const baseQty = toBaseUnitQty(line.qty, line.unit, item);
          const costTotal = Math.round(item.costPaise * baseQty);
          knownCostSalesPaise += line.linePaise;
          knownProfitPaise += line.linePaise - costTotal;
        } else if (item) {
          missingCostSet.add(item.id);
        }
      }
      if (entry.amountPaise > linesTotal) {
        totalSalesPaise += entry.amountPaise - linesTotal;
      }
    } else {
      totalSalesPaise += entry.amountPaise;
    }
  }

  const unknownCostSalesPaise = Math.max(0, totalSalesPaise - knownCostSalesPaise);
  const unknownCostSalesPct =
    totalSalesPaise > 0
      ? Math.round((unknownCostSalesPaise / totalSalesPaise) * 100)
      : 0;

  return {
    knownProfitPaise,
    knownCostSalesPaise,
    totalSalesPaise,
    unknownCostSalesPaise,
    unknownCostSalesPct,
    itemsMissingCostIds: Array.from(missingCostSet),
  };
}

/**
 * Net profit = gross profit - EXPENSE - WRITE_OFF.
 * PERSONAL_WITHDRAWAL and SUPPLIER_PURCHASE are excluded.
 */
export function getNetProfitPaise(
  grossProfitPaise: number,
  entries: LedgerEntry[]
): number {
  let deductions = 0;
  for (const entry of entries) {
    if (!isActiveEntry(entry)) continue;
    if (entry.type === 'EXPENSE' || entry.type === 'WRITE_OFF') {
      deductions += entry.amountPaise;
    }
  }
  return grossProfitPaise - deductions;
}

/**
 * Expected cash:
 * openingCash + cash SALE + cash PAYMENT_RECEIVED
 * - cash EXPENSE - PERSONAL_WITHDRAWAL - cash SUPPLIER_PURCHASE - cash SUPPLIER_PAYMENT
 */
export function getExpectedCashPaise(
  openingCashPaise: number,
  entries: LedgerEntry[]
): number {
  let cash = openingCashPaise;
  for (const entry of entries) {
    if (!isActiveEntry(entry)) continue;
    const isCash = !entry.mode || entry.mode === 'cash';
    if (entry.type === 'SALE' && entry.mode === 'cash') {
      cash += entry.amountPaise;
    } else if (entry.type === 'PAYMENT_RECEIVED' && isCash) {
      cash += entry.amountPaise;
    } else if (entry.type === 'EXPENSE' && isCash) {
      cash -= entry.amountPaise;
    } else if (entry.type === 'PERSONAL_WITHDRAWAL') {
      cash -= entry.amountPaise;
    } else if (
      (entry.type === 'SUPPLIER_PURCHASE' || entry.type === 'SUPPLIER_PAYMENT') &&
      isCash
    ) {
      cash -= entry.amountPaise;
    }
  }
  return cash;
}

/**
 * Expected UPI:
 * upi SALE + upi PAYMENT_RECEIVED - upi EXPENSE - upi SUPPLIER_PURCHASE - upi SUPPLIER_PAYMENT
 */
export function getExpectedUpiPaise(entries: LedgerEntry[]): number {
  let upi = 0;
  for (const entry of entries) {
    if (!isActiveEntry(entry)) continue;
    if (entry.mode !== 'upi') continue;
    if (entry.type === 'SALE' || entry.type === 'PAYMENT_RECEIVED') {
      upi += entry.amountPaise;
    } else if (
      entry.type === 'EXPENSE' ||
      entry.type === 'SUPPLIER_PURCHASE' ||
      entry.type === 'SUPPLIER_PAYMENT'
    ) {
      upi -= entry.amountPaise;
    }
  }
  return upi;
}

/**
 * Supplier payable: credit SUPPLIER_PURCHASE minus SUPPLIER_PAYMENT.
 */
export function getSupplierPayablePaise(
  entries: LedgerEntry[],
  supplierId: string
): number {
  let payable = 0;
  for (const entry of entries) {
    if (!isActiveEntry(entry) || entry.supplierId !== supplierId) continue;
    if (entry.type === 'SUPPLIER_PURCHASE' && entry.mode === 'credit') {
      payable += entry.amountPaise;
    } else if (entry.type === 'SUPPLIER_PAYMENT') {
      payable -= entry.amountPaise;
    }
  }
  return payable;
}

/**
 * Stock on hand: sum of StockMovement.qtyDelta per item.
 * Returns null if item has no movement at all ("unknown" — never shown as zero).
 */
export function getStockOnHand(
  movements: StockMovement[],
  itemId: string
): number | null {
  let seen = false;
  let total = 0;
  for (const m of movements) {
    if (m.itemId === itemId) {
      seen = true;
      total += m.qtyDelta;
    }
  }
  return seen ? total : null;
}
