import type {
  Customer,
  Item,
  Lang,
  LedgerEntry,
  LicenseReminder,
  StockBatch,
  StockMovement,
} from '@/db/types';
import type { BolMunimDB } from '@/db/schema';
import { t } from '@/i18n';
import { computeVasooliMetrics } from './vasooli';
import { computeItemStockStatuses } from './stock';

/**
 * Morning briefing ("Aaj ka hisaab shuru"): what is owed, what is running
 * out, what is about to expire and which licence is due. Pure functions;
 * speech comes from i18n templates like every other reply.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/** Expiry alerts are spoken from 2 days before (S4); shown on Home from 7. */
const EXPIRY_SPEAK_DAYS = 2;
const MAX_NAMES = 3;

export function istDateString(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(date);
}

export function daysBetweenIstDates(fromIst: string, toIst: string): number {
  return Math.round((Date.parse(toIst) - Date.parse(fromIst)) / DAY_MS);
}

export interface DailyBriefing {
  date: string;
  pendingPaise: number;
  overdueCustomers: number;
  overdueAfterDays: number;
  lowStock: string[];
  expiring: { name: string; daysLeft: number }[];
  licences: { type: LicenseReminder['type']; daysLeft: number }[];
}

export function buildDailyBriefing(input: {
  customers: Customer[];
  entries: LedgerEntry[];
  items: Item[];
  movements: StockMovement[];
  batches: StockBatch[];
  licences: LicenseReminder[];
  nowDate: Date;
  overdueAfterDays: number;
}): DailyBriefing {
  const today = istDateString(input.nowDate);
  const metrics = computeVasooliMetrics(
    input.customers,
    input.entries,
    input.nowDate,
    input.overdueAfterDays
  );
  const itemsById = new Map(input.items.map((i) => [i.id, i]));

  const lowStock = computeItemStockStatuses(input.items, input.movements, input.nowDate)
    .filter((s) => s.isLow)
    .sort((a, b) => (a.stock ?? 0) - (b.stock ?? 0))
    .map((s) => s.item.name);

  // One line per item: its soonest batch that still has stock.
  const soonest = new Map<string, number>();
  for (const b of input.batches) {
    if (b.qty <= 0) continue;
    const name = itemsById.get(b.itemId)?.name;
    if (!name) continue;
    const daysLeft = daysBetweenIstDates(today, b.expiryDate.slice(0, 10));
    if (daysLeft > EXPIRY_SPEAK_DAYS) continue;
    soonest.set(name, Math.min(daysLeft, soonest.get(name) ?? Infinity));
  }
  const expiring = Array.from(soonest, ([name, daysLeft]) => ({ name, daysLeft })).sort(
    (a, b) => a.daysLeft - b.daysLeft
  );

  // Licences: every day in the last week, and on each configured reminder day.
  const licences = input.licences
    .map((l) => ({ type: l.type, daysLeft: daysBetweenIstDates(today, l.dueDate.slice(0, 10)), l }))
    .filter(({ daysLeft, l }) => daysLeft <= 7 || l.remindDaysBefore.includes(daysLeft))
    .sort((a, b) => a.daysLeft - b.daysLeft)
    .map(({ type, daysLeft }) => ({ type, daysLeft }));

  return {
    date: today,
    pendingPaise: metrics.totalReceivablePaise,
    overdueCustomers: metrics.allDebtors.filter((d) => d.overduePaise > 0).length,
    overdueAfterDays: input.overdueAfterDays,
    lowStock,
    expiring,
    licences,
  };
}

function rupees(paise: number): string {
  return new Intl.NumberFormat('en-IN').format(Math.round(paise / 100));
}

function expiryPhrase(lang: Lang, e: { name: string; daysLeft: number }): string {
  if (e.daysLeft < 0) return t(lang, 'briefing.expired', { name: e.name });
  if (e.daysLeft === 0) return t(lang, 'briefing.expires_today', { name: e.name });
  if (e.daysLeft === 1) return t(lang, 'briefing.expires_tomorrow', { name: e.name });
  return t(lang, 'briefing.expires_in', { name: e.name, days: e.daysLeft });
}

function licencePhrase(lang: Lang, l: { type: string; daysLeft: number }): string {
  if (l.daysLeft < 0) return t(lang, 'briefing.licence_overdue', { type: l.type });
  if (l.daysLeft === 0) return t(lang, 'briefing.licence_today', { type: l.type });
  return t(lang, 'briefing.licence_in', { type: l.type, days: l.daysLeft });
}

/** The urgent part only: expiry and licences. Empty string when nothing is urgent. */
export function renderUrgentAlert(lang: Lang, b: DailyBriefing): string {
  const parts: string[] = [];
  if (b.expiring.length > 0) {
    parts.push(
      t(lang, 'briefing.expiry_line', {
        list: b.expiring.slice(0, MAX_NAMES).map((e) => expiryPhrase(lang, e)).join(', '),
      })
    );
  }
  for (const l of b.licences.slice(0, 2)) parts.push(licencePhrase(lang, l));
  return parts.length > 0 ? `${t(lang, 'briefing.reminder_prefix')} ${parts.join(' ')}` : '';
}

/** Full spoken briefing, kept to a few short sentences. */
export function renderBriefing(lang: Lang, b: DailyBriefing): string {
  const parts = [t(lang, 'briefing.greeting')];
  parts.push(
    b.pendingPaise > 0
      ? t(lang, 'briefing.pending', {
          amount: rupees(b.pendingPaise),
          count: b.overdueCustomers,
          days: b.overdueAfterDays,
        })
      : t(lang, 'briefing.no_pending')
  );
  if (b.lowStock.length > 0) {
    parts.push(t(lang, 'briefing.low_stock', { names: b.lowStock.slice(0, MAX_NAMES).join(', ') }));
  }
  const urgent = renderUrgentAlert(lang, b);
  if (urgent) parts.push(urgent.replace(`${t(lang, 'briefing.reminder_prefix')} `, ''));
  if (b.lowStock.length === 0 && !urgent) parts.push(t(lang, 'briefing.all_clear'));
  return parts.join(' ');
}

/**
 * The once-a-day spoken alert (S4 expiry, H10 licences). Returns the alert
 * the first time it is asked for on a given IST day, then '' until tomorrow.
 * The caller appends it to the reply of a finished turn, so it never delays
 * the owner's first entry of the day.
 */
export async function consumeDailyUrgentAlert(
  db: BolMunimDB,
  lang: Lang,
  nowDate = new Date()
): Promise<string> {
  const today = istDateString(nowDate);
  const seen = await db.appMeta.get('dailyAlertDate');
  if (seen?.value === today) return '';
  const shop = (await db.shops.toArray())[0];
  if (!shop) return '';
  const [customers, entries, items, movements, batches, licences] = await Promise.all([
    db.customers.toArray(),
    db.ledgerEntries.toArray(),
    db.items.toArray(),
    db.stockMovements.toArray(),
    db.stockBatches.toArray(),
    db.licenseReminders.toArray(),
  ]);
  const briefing = buildDailyBriefing({
    customers,
    entries,
    items,
    movements,
    batches,
    licences,
    nowDate,
    overdueAfterDays: shop.settings.overdueAfterDays,
  });
  await db.appMeta.put({ key: 'dailyAlertDate', value: today });
  return renderUrgentAlert(lang, briefing);
}
