import type { Customer, Item, LedgerEntry, Shop } from '@/db/types';
import {
  getActiveLedgerEntries,
  getCustomerBalancePaise,
  getGrossProfitSummary,
  getNetProfitPaise,
  getRevenuePaise,
} from '@/domain/ledger';

export interface FinancialPassport {
  shopName: string;
  ownerName: string;
  generatedOn: string;
  monthsOfData: number;
  avgMonthlySalesPaise: number;
  avgMonthlyExpensesPaise: number;
  estimatedNetProfitPaise: number;
  totalReceivablePaise: number;
  creditRecoveryRatePct: number;
  recordConsistencyPct: number;
  voiceCapturedNote: string;
  disclaimer: string;
}

export function buildFinancialPassport(params: {
  shop: Shop;
  customers: Customer[];
  items: Item[];
  entries: LedgerEntry[];
  nowDate?: Date;
}): FinancialPassport {
  const nowDate = params.nowDate ?? new Date();
  const active = getActiveLedgerEntries(params.entries);
  const itemsById = new Map(params.items.map((it) => [it.id, it]));

  const timestamps = active.map((e) => new Date(e.at).getTime());
  const minTs = timestamps.length > 0 ? Math.min(...timestamps) : nowDate.getTime();
  const spanDays = Math.max(1, Math.ceil((nowDate.getTime() - minTs) / 86400000));
  const monthsOfData = Math.max(1, Number((spanDays / 30).toFixed(1)));

  const totalRevenue = getRevenuePaise(active);
  const totalExpenses = active
    .filter((e) => e.type === 'EXPENSE')
    .reduce((acc, e) => acc + e.amountPaise, 0);
  const gross = getGrossProfitSummary(active, itemsById);
  const netProfit = getNetProfitPaise(gross.knownProfitPaise, active);

  const totalCreditGiven = active
    .filter((e) => e.type === 'CREDIT_GIVEN')
    .reduce((acc, e) => acc + e.amountPaise, 0);
  const totalPaymentsReceived = active
    .filter((e) => e.type === 'PAYMENT_RECEIVED')
    .reduce((acc, e) => acc + e.amountPaise, 0);

  const creditRecoveryRatePct =
    totalCreditGiven > 0
      ? Math.min(100, Math.round((totalPaymentsReceived / totalCreditGiven) * 100))
      : 100;

  const totalReceivablePaise = params.customers.reduce(
    (acc, c) => acc + Math.max(0, getCustomerBalancePaise(active, c.id)),
    0
  );

  // Record consistency: share of calendar days in span with at least 1 entry
  const uniqueDays = new Set(
    active.map((e) =>
      new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(
        new Date(e.at)
      )
    )
  );
  const recordConsistencyPct = Math.min(
    100,
    Math.round((uniqueDays.size / spanDays) * 100)
  );

  return {
    shopName: params.shop.name,
    ownerName: params.shop.ownerName,
    generatedOn: nowDate.toISOString().slice(0, 10),
    monthsOfData,
    avgMonthlySalesPaise: Math.round(totalRevenue / monthsOfData),
    avgMonthlyExpensesPaise: Math.round(totalExpenses / monthsOfData),
    estimatedNetProfitPaise: netProfit,
    totalReceivablePaise,
    creditRecoveryRatePct,
    recordConsistencyPct,
    voiceCapturedNote:
      'All entries are voice-captured and timestamped in the local append-only ledger.',
    disclaimer:
      'Shop-reported data only; not a credit rating, audit report, or loan approval.',
  };
}
