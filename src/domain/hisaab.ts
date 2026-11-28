import { ulid } from 'ulid';
import type { BolMunimDB } from '@/db/schema';
import { putWithOutbox } from '@/db/outbox';
import type {
  Customer,
  DayClose,
  ExpenseCategory,
  Item,
  LedgerEntry,
  LicenseReminder,
  Shop,
} from '@/db/types';
import {
  getActiveLedgerEntries,
  getExpectedCashPaise,
  getExpectedUpiPaise,
  getGrossProfitSummary,
  getNetProfitPaise,
  getRevenuePaise,
  type GrossProfitSummary,
} from './ledger';
import { computeVasooliMetrics } from './vasooli';

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

export type HisaabPeriod = 'today' | 'yesterday' | 'week' | 'month';

function getIstDateStr(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d);
}

function getIstHour(d: Date): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    hour12: false,
  }).formatToParts(d);
  return Number(parts.find((p) => p.type === 'hour')?.value ?? '12') % 24;
}

export function filterEntriesByPeriod(
  entries: LedgerEntry[],
  period: HisaabPeriod,
  nowDate = new Date()
): LedgerEntry[] {
  const active = getActiveLedgerEntries(entries);
  const todayStr = getIstDateStr(nowDate);
  const yesterdayStr = getIstDateStr(new Date(nowDate.getTime() - DAY_MS));
  const weekStartStr = getIstDateStr(new Date(nowDate.getTime() - 6 * DAY_MS));
  const monthPrefix = todayStr.slice(0, 7);

  return active.filter((e) => {
    const dStr = getIstDateStr(new Date(e.at));
    if (period === 'today') return dStr === todayStr;
    if (period === 'yesterday') return dStr === yesterdayStr;
    if (period === 'week') return dStr >= weekStartStr && dStr <= todayStr;
    return dStr.startsWith(monthPrefix);
  });
}

export interface TopItemStat {
  itemId: string;
  name: string;
  qty: number;
  revenuePaise: number;
  profitPaise: number;
}

export interface HisaabPeriodReport {
  period: HisaabPeriod;
  revenuePaise: number;
  cashAndUpiSalesPaise: number;
  creditGivenPaise: number;
  grossProfit: GrossProfitSummary;
  netProfitPaise: number;
  expensesPaise: number;
  expenseByCategory: Record<ExpenseCategory, number>;
  topItemsByQty: TopItemStat[];
  topItemsByRevenue: TopItemStat[];
  topItemsByProfit: TopItemStat[];
  peakHours: number[]; // length 24
  weeklyTrend: { date: string; label: string; revenuePaise: number }[];
}

export function computeHisaabReport(
  entries: LedgerEntry[],
  items: Item[],
  period: HisaabPeriod,
  nowDate = new Date()
): HisaabPeriodReport {
  const itemsById = new Map(items.map((it) => [it.id, it]));
  const periodEntries = filterEntriesByPeriod(entries, period, nowDate);

  const revenuePaise = getRevenuePaise(periodEntries);
  const grossProfit = getGrossProfitSummary(periodEntries, itemsById);
  const netProfitPaise = getNetProfitPaise(grossProfit.knownProfitPaise, periodEntries);

  let cashAndUpiSalesPaise = 0;
  let creditGivenPaise = 0;
  let expensesPaise = 0;
  const expenseByCategory: Record<ExpenseCategory, number> = {
    rent: 0,
    electricity: 0,
    salary: 0,
    transport: 0,
    other: 0,
  };

  const itemStatMap = new Map<string, TopItemStat>();
  const peakHours = new Array<number>(24).fill(0);

  for (const e of periodEntries) {
    if (e.type === 'SALE') cashAndUpiSalesPaise += e.amountPaise;
    if (e.type === 'CREDIT_GIVEN') creditGivenPaise += e.amountPaise;
    if (e.type === 'EXPENSE') {
      expensesPaise += e.amountPaise;
      const cat = e.category ?? 'other';
      expenseByCategory[cat] = (expenseByCategory[cat] ?? 0) + e.amountPaise;
    }
    if (e.type === 'SALE' || e.type === 'CREDIT_GIVEN') {
      const hr = getIstHour(new Date(e.at));
      peakHours[hr] = (peakHours[hr] ?? 0) + 1;
      for (const l of e.lines ?? []) {
        const item = itemsById.get(l.itemId);
        if (!item) continue;
        const cur = itemStatMap.get(item.id) ?? {
          itemId: item.id,
          name: item.name,
          qty: 0,
          revenuePaise: 0,
          profitPaise: 0,
        };
        cur.qty += l.qty;
        cur.revenuePaise += l.linePaise;
        if (item.costPaise !== undefined) {
          cur.profitPaise += l.linePaise - Math.round(item.costPaise * l.qty);
        }
        itemStatMap.set(item.id, cur);
      }
    }
  }

  const allStats = Array.from(itemStatMap.values());
  const topItemsByQty = [...allStats].sort((a, b) => b.qty - a.qty).slice(0, 5);
  const topItemsByRevenue = [...allStats]
    .sort((a, b) => b.revenuePaise - a.revenuePaise)
    .slice(0, 5);
  const topItemsByProfit = [...allStats]
    .sort((a, b) => b.profitPaise - a.profitPaise)
    .slice(0, 5);

  // 7-day trend ending today
  const activeAll = getActiveLedgerEntries(entries);
  const weeklyTrend: { date: string; label: string; revenuePaise: number }[] = [];
  for (let dAgo = 6; dAgo >= 0; dAgo--) {
    const dt = new Date(nowDate.getTime() - dAgo * DAY_MS);
    const dStr = getIstDateStr(dt);
    const dayRev = activeAll
      .filter(
        (e) =>
          (e.type === 'SALE' || e.type === 'CREDIT_GIVEN') &&
          getIstDateStr(new Date(e.at)) === dStr
      )
      .reduce((acc, e) => acc + e.amountPaise, 0);
    weeklyTrend.push({
      date: dStr,
      label: dStr.slice(5),
      revenuePaise: dayRev,
    });
  }

  return {
    period,
    revenuePaise,
    cashAndUpiSalesPaise,
    creditGivenPaise,
    grossProfit,
    netProfitPaise,
    expensesPaise,
    expenseByCategory,
    topItemsByQty,
    topItemsByRevenue,
    topItemsByProfit,
    peakHours,
    weeklyTrend,
  };
}

/**
 * H2: Progressive cost capture queue (items sold without known cost).
 */
export function getItemsNeedingCost(items: Item[], entries: LedgerEntry[]): Item[] {
  const soldIds = new Set<string>();
  for (const e of getActiveLedgerEntries(entries)) {
    if (e.type !== 'SALE' && e.type !== 'CREDIT_GIVEN') continue;
    for (const l of e.lines ?? []) soldIds.add(l.itemId);
  }
  return items.filter(
    (it) => it.costPaise === undefined && (soldIds.has(it.id) || it.sellingPaise !== undefined)
  );
}

/**
 * H3 & H4: Day Close expected cash/UPI & unverified UPI safeguard.
 */
export interface DayClosePreview {
  dateStr: string;
  openingCashPaise: number;
  expectedCashPaise: number;
  expectedUpiPaise: number;
  todayCashEntries: LedgerEntry[];
  unverifiedUpiEntries: LedgerEntry[];
  todayPersonalWithdrawalsPaise: number;
}

export function computeDayClosePreview(
  shop: Shop,
  entries: LedgerEntry[],
  nowDate = new Date()
): DayClosePreview {
  const todayStr = getIstDateStr(nowDate);
  const todayActive = filterEntriesByPeriod(entries, 'today', nowDate);

  const expectedCashPaise = getExpectedCashPaise(shop.openingCashPaise, todayActive);
  const expectedUpiPaise = getExpectedUpiPaise(todayActive);

  const todayCashEntries = todayActive
    .filter((e) => !e.mode || e.mode === 'cash' || e.type === 'PERSONAL_WITHDRAWAL')
    .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());

  const unverifiedUpiEntries = getActiveLedgerEntries(entries)
    .filter(
      (e) =>
        e.mode === 'upi' &&
        (e.type === 'SALE' || e.type === 'PAYMENT_RECEIVED') &&
        e.upiVerified === false
    )
    .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());

  const todayPersonalWithdrawalsPaise = todayActive
    .filter((e) => e.type === 'PERSONAL_WITHDRAWAL')
    .reduce((acc, e) => acc + e.amountPaise, 0);

  return {
    dateStr: todayStr,
    openingCashPaise: shop.openingCashPaise,
    expectedCashPaise,
    expectedUpiPaise,
    todayCashEntries,
    unverifiedUpiEntries,
    todayPersonalWithdrawalsPaise,
  };
}

export async function commitDayClose(
  db: BolMunimDB,
  params: {
    shop: Shop;
    countedCashPaise: number;
    reportedUpiPaise: number;
    nextOpeningCashPaise?: number;
    note?: string;
    nowDate?: Date;
  }
): Promise<DayClose> {
  const nowDate = params.nowDate ?? new Date();
  const entries = await db.ledgerEntries.toArray();
  const preview = computeDayClosePreview(params.shop, entries, nowDate);

  const dayClose: DayClose = {
    id: ulid(),
    date: preview.dateStr,
    openingCashPaise: preview.openingCashPaise,
    expectedCashPaise: preview.expectedCashPaise,
    countedCashPaise: params.countedCashPaise,
    expectedUpiPaise: preview.expectedUpiPaise,
    reportedUpiPaise: params.reportedUpiPaise,
    diffCashPaise: params.countedCashPaise - preview.expectedCashPaise,
    diffUpiPaise: params.reportedUpiPaise - preview.expectedUpiPaise,
    note: params.note,
    closedAt: nowDate.toISOString(),
  };

  const nextOpening =
    params.nextOpeningCashPaise ??
    Math.max(0, params.countedCashPaise - preview.todayPersonalWithdrawalsPaise);

  await db.transaction('rw', [db.dayCloses, db.shops, db.syncOutbox], async () => {
    await putWithOutbox(db, 'dayCloses', dayClose);
    await putWithOutbox(db, 'shops', {
      ...params.shop,
      openingCashPaise: nextOpening,
      updatedAt: nowDate.toISOString(),
    });
  });

  return dayClose;
}

/**
 * H6: Pricing guidance (items with selling < cost or margin < 5%).
 */
export interface PricingGuidanceRow {
  item: Item;
  costPaise: number;
  sellingPaise: number;
  marginPct: number;
  suggestedSellingPaise: number;
}

export function getPricingGuidance(
  items: Item[],
  targetMarginPct = 15
): PricingGuidanceRow[] {
  const rows: PricingGuidanceRow[] = [];
  for (const item of items) {
    if (item.costPaise === undefined || item.sellingPaise === undefined || item.sellingPaise <= 0) {
      continue;
    }
    const marginPct = Math.round(((item.sellingPaise - item.costPaise) / item.sellingPaise) * 100);
    if (item.sellingPaise < item.costPaise || marginPct < 5) {
      const suggestedSellingPaise = Math.round(item.costPaise * (1 + targetMarginPct / 100));
      rows.push({
        item,
        costPaise: item.costPaise,
        sellingPaise: item.sellingPaise,
        marginPct,
        suggestedSellingPaise,
      });
    }
  }
  return rows;
}

/**
 * H10: Licence reminders.
 */
export async function addLicenseReminder(
  db: BolMunimDB,
  type: LicenseReminder['type'],
  dueDate: string
): Promise<LicenseReminder> {
  const reminder: LicenseReminder = {
    id: ulid(),
    type,
    dueDate,
    remindDaysBefore: [30, 7, 1],
    updatedAt: new Date().toISOString(),
  };
  await putWithOutbox(db, 'licenseReminders', reminder);
  return reminder;
}

export function getDueLicenseAlerts(
  reminders: LicenseReminder[],
  nowDate = new Date()
): { reminder: LicenseReminder; daysLeft: number }[] {
  const todayMs = new Date(getIstDateStr(nowDate)).getTime();
  return reminders
    .map((r) => {
      const dueMs = new Date(r.dueDate).getTime();
      const daysLeft = Math.ceil((dueMs - todayMs) / DAY_MS);
      return { reminder: r, daysLeft };
    })
    .filter((x) => x.daysLeft <= 30)
    .sort((a, b) => a.daysLeft - b.daysLeft);
}

/**
 * H11: Weekly spoken summary helper.
 */
export function buildWeeklySummaryStats(
  customers: Customer[],
  items: Item[],
  entries: LedgerEntry[],
  nowDate = new Date(),
  overdueAfterDays = 7
) {
  const weekReport = computeHisaabReport(entries, items, 'week', nowDate);
  const vasooli = computeVasooliMetrics(customers, entries, nowDate, overdueAfterDays);

  let topExpenseCat: ExpenseCategory = 'other';
  let topExpenseAmt = 0;
  for (const [cat, amt] of Object.entries(weekReport.expenseByCategory)) {
    if (amt > topExpenseAmt) {
      topExpenseAmt = amt;
      topExpenseCat = cat as ExpenseCategory;
    }
  }

  return {
    salesPaise: weekReport.revenuePaise,
    profitPaise: weekReport.netProfitPaise,
    biggestExpenseCategory: topExpenseCat,
    biggestExpensePaise: topExpenseAmt,
    overduePaise: vasooli.overduePaise,
    topItemName: weekReport.topItemsByQty[0]?.name ?? '-',
  };
}

export function getPeakHourRangeLabel(peakHours: number[]): string {
  let maxH = 0;
  let maxVal = -1;
  peakHours.forEach((v, h) => {
    if (v > maxVal) {
      maxVal = v;
      maxH = h;
    }
  });
  const nextH = (maxH + 1) % 24;
  return `${String(maxH).padStart(2, '0')}:00–${String(nextH).padStart(2, '0')}:00`;
}

export { HOUR_MS };
