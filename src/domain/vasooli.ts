import { ulid } from 'ulid';
import type { BolMunimDB } from '@/db/schema';
import { appendLedgerEntries, putWithOutbox } from '@/db/outbox';
import type {
  Customer,
  Lang,
  LedgerEntry,
  Reminder,
  Shop,
} from '@/db/types';
import {
  computeCustomerFifoAgeing,
  computeTrustScore,
  getActiveLedgerEntries,
  type TrustScoreResult,
} from './ledger';
import { formatLocalDate, formatRupeesNumber } from '@/i18n/format';
import { loadLanguages, t } from '@/i18n';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface CustomerCollectionItem {
  customer: Customer;
  balancePaise: number;
  overduePaise: number;
  oldestUnpaidAt: string | null;
  oldestUnpaidDays: number;
  trust: TrustScoreResult;
  promiseBroken: boolean;
}

export interface VasooliDashboardMetrics {
  totalReceivablePaise: number;
  overduePaise: number;
  promisedThisWeekPaise: number;
  recoveredThisMonthPaise: number;
  topOverdue: CustomerCollectionItem[];
  allDebtors: CustomerCollectionItem[];
  promisedCustomers: CustomerCollectionItem[];
}

function getIstDateStr(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(date);
}

function getIstMinutesOfDay(date: Date): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '12');
  const min = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  return hour * 60 + min;
}

export function isQuietHours(
  date: Date,
  quiet: { from: string; to: string } = { from: '21:00', to: '08:00' }
): boolean {
  const [fromH, fromM] = quiet.from.split(':').map(Number);
  const [toH, toM] = quiet.to.split(':').map(Number);
  const fromMin = fromH * 60 + fromM;
  const toMin = toH * 60 + toM;
  const curMin = getIstMinutesOfDay(date);

  if (fromMin > toMin) {
    // Spans midnight (e.g. 21:00 -> 08:00)
    return curMin >= fromMin || curMin < toMin;
  }
  return curMin >= fromMin && curMin < toMin;
}

/**
 * V1: Collections dashboard metrics.
 */
export function computeVasooliMetrics(
  customers: Customer[],
  entries: LedgerEntry[],
  nowDate = new Date(),
  overdueAfterDays = 7
): VasooliDashboardMetrics {
  const nowIso = nowDate.toISOString();
  const todayStr = getIstDateStr(nowDate);
  const weekAheadStr = getIstDateStr(new Date(nowDate.getTime() + 7 * DAY_MS));
  const currentMonthPrefix = todayStr.slice(0, 7);

  let totalReceivablePaise = 0;
  let overduePaise = 0;
  let promisedThisWeekPaise = 0;

  const allDebtors: CustomerCollectionItem[] = [];
  const promisedCustomers: CustomerCollectionItem[] = [];

  for (const customer of customers) {
    if (customer.archived) continue;
    const ageing = computeCustomerFifoAgeing(
      entries,
      customer.id,
      nowIso,
      overdueAfterDays
    );
    if (ageing.balancePaise <= 0) continue;

    const trust = computeTrustScore(entries, customer.id, nowIso, overdueAfterDays);
    const promiseDate = customer.promiseToPay?.date;
    const promiseBroken = Boolean(promiseDate && promiseDate < todayStr);

    const item: CustomerCollectionItem = {
      customer,
      balancePaise: ageing.balancePaise,
      overduePaise: ageing.overduePaise,
      oldestUnpaidAt: ageing.oldestUnpaidAt,
      oldestUnpaidDays: ageing.oldestUnpaidDays,
      trust,
      promiseBroken,
    };

    allDebtors.push(item);
    totalReceivablePaise += ageing.balancePaise;
    overduePaise += ageing.overduePaise;

    if (promiseDate) {
      promisedCustomers.push(item);
      if (promiseDate >= todayStr && promiseDate <= weekAheadStr) {
        promisedThisWeekPaise += ageing.balancePaise;
      }
    }
  }

  let recoveredThisMonthPaise = 0;
  for (const e of getActiveLedgerEntries(entries)) {
    if (e.type !== 'PAYMENT_RECEIVED') continue;
    const dStr = getIstDateStr(new Date(e.at));
    if (dStr.startsWith(currentMonthPrefix)) {
      recoveredThisMonthPaise += e.amountPaise;
    }
  }

  const topOverdue = [...allDebtors]
    .filter((d) => d.overduePaise > 0 || d.promiseBroken)
    .sort((a, b) => {
      if (a.promiseBroken !== b.promiseBroken) return a.promiseBroken ? -1 : 1;
      if (b.overduePaise !== a.overduePaise) return b.overduePaise - a.overduePaise;
      return b.oldestUnpaidDays - a.oldestUnpaidDays;
    })
    .slice(0, 5);

  allDebtors.sort((a, b) => b.balancePaise - a.balancePaise);

  return {
    totalReceivablePaise,
    overduePaise,
    promisedThisWeekPaise,
    recoveredThisMonthPaise,
    topOverdue,
    allDebtors,
    promisedCustomers,
  };
}

/**
 * V2 & V5: Check which customers are eligible for a reminder right now.
 */
export function getEligibleReminderCustomers(params: {
  customers: Customer[];
  entries: LedgerEntry[];
  reminders: Reminder[];
  nowDate?: Date;
  overdueAfterDays?: number;
  maxRemindersPerWeek?: number;
  minDays?: number;
  specificCustomerId?: string;
}): CustomerCollectionItem[] {
  const nowDate = params.nowDate ?? new Date();
  const nowIso = nowDate.toISOString();
  const todayStr = getIstDateStr(nowDate);
  const overdueAfterDays = params.overdueAfterDays ?? 7;
  const maxPerWeek = params.maxRemindersPerWeek ?? 1;
  const minDays = params.minDays ?? 0;
  const sevenDaysAgoMs = nowDate.getTime() - 7 * DAY_MS;

  const eligible: CustomerCollectionItem[] = [];

  for (const customer of params.customers) {
    if (customer.archived) continue;
    if (params.specificCustomerId && customer.id !== params.specificCustomerId) {
      continue;
    }
    if (customer.remindersOptOut) continue;

    // Pause reminders until the day after a promise-to-pay date
    if (customer.promiseToPay && todayStr <= customer.promiseToPay.date) {
      continue;
    }

    const ageing = computeCustomerFifoAgeing(
      params.entries,
      customer.id,
      nowIso,
      overdueAfterDays
    );
    if (ageing.balancePaise <= 0) continue;

    if (!params.specificCustomerId && ageing.oldestUnpaidDays < minDays) {
      continue;
    }

    // Weekly frequency cap (count SENT_MARKED in last 7 days)
    const sentThisWeek = params.reminders.filter(
      (r) =>
        r.customerId === customer.id &&
        r.status === 'SENT_MARKED' &&
        new Date(r.createdAt).getTime() >= sevenDaysAgoMs
    ).length;

    if (sentThisWeek >= maxPerWeek) {
      continue;
    }

    const trust = computeTrustScore(
      params.entries,
      customer.id,
      nowIso,
      overdueAfterDays
    );

    eligible.push({
      customer,
      balancePaise: ageing.balancePaise,
      overduePaise: ageing.overduePaise,
      oldestUnpaidAt: ageing.oldestUnpaidAt,
      oldestUnpaidDays: ageing.oldestUnpaidDays,
      trust,
      promiseBroken: Boolean(
        customer.promiseToPay && customer.promiseToPay.date < todayStr
      ),
    });
  }

  return eligible.sort((a, b) => b.balancePaise - a.balancePaise);
}

/**
 * V4: Level 1 friendly; Level 2 only if >=7 days after a prior SENT_MARKED reminder.
 */
export function determineReminderTone(
  customerId: string,
  reminders: Reminder[],
  nowDate = new Date()
): 1 | 2 {
  const sevenDaysAgoMs = nowDate.getTime() - 7 * DAY_MS;
  const hasOlderSent = reminders.some(
    (r) =>
      r.customerId === customerId &&
      r.status === 'SENT_MARKED' &&
      new Date(r.createdAt).getTime() <= sevenDaysAgoMs
  );
  return hasOlderSent ? 2 : 1;
}

/**
 * V3: Fixed i18n template renderer (never LLM-generated).
 */
export function renderReminderMessage(params: {
  shop: Pick<Shop, 'name' | 'upiId'>;
  customer: Customer;
  amountPaise: number;
  oldestUnpaidAt: string;
  tone: 1 | 2;
  nowDate?: Date;
}): string {
  const lang: Lang = params.customer.language ?? 'hi';
  const nowDate = params.nowDate ?? new Date();
  const amount = formatRupeesNumber(params.amountPaise, { lang });
  const date = formatLocalDate(params.oldestUnpaidAt, lang);
  const dueBy = formatLocalDate(
    new Date(nowDate.getTime() + 3 * DAY_MS).toISOString(),
    lang
  );

  const key = params.tone === 2 ? 'reminders.level2' : 'reminders.level1';
  const baseText = t(lang, key, {
    name: params.customer.name,
    shop: params.shop.name,
    amount,
    date,
    dueBy,
  });

  if (params.shop.upiId) {
    const rupeesExact = Math.round(params.amountPaise / 100);
    const upiLink = `upi://pay?pa=${encodeURIComponent(params.shop.upiId)}&pn=${encodeURIComponent(params.shop.name)}&am=${rupeesExact}&cu=INR`;
    const upiLine = t(lang, 'reminders.upi_line', { upiLink });
    return `${baseText}\n${upiLine}`;
  }

  return baseText;
}

export async function generateReminderDrafts(
  db: BolMunimDB,
  params: {
    minDays?: number;
    specificCustomerId?: string;
    nowDate?: Date;
  } = {}
): Promise<{ drafts: Reminder[]; quietHoursActive: boolean }> {
  const nowDate = params.nowDate ?? new Date();
  const nowIso = nowDate.toISOString();
  const shop = (await db.shops.toArray())[0];
  if (!shop) return { drafts: [], quietHoursActive: false };
  // Reminders go out in each customer's own language.
  await loadLanguages((await db.customers.toArray()).map((c) => c.language ?? 'hi'));

  const [customers, entries, reminders] = await Promise.all([
    db.customers.toArray(),
    db.ledgerEntries.toArray(),
    db.reminders.toArray(),
  ]);

  const eligible = getEligibleReminderCustomers({
    customers,
    entries,
    reminders,
    nowDate,
    overdueAfterDays: shop.settings.overdueAfterDays,
    maxRemindersPerWeek: shop.settings.maxRemindersPerWeek,
    minDays: params.minDays,
    specificCustomerId: params.specificCustomerId,
  });

  const quietHoursActive = isQuietHours(nowDate, shop.settings.reminderQuietHours);

  // Replace stale un-sent DRAFTs so re-running never duplicates draft cards
  const staleDrafts = reminders.filter((r) => r.status === 'DRAFT');
  for (const stale of staleDrafts) {
    await db.reminders.delete(stale.id);
  }

  const drafts: Reminder[] = [];
  for (const item of eligible) {
    const tone = determineReminderTone(item.customer.id, reminders, nowDate);
    const text = renderReminderMessage({
      shop,
      customer: item.customer,
      amountPaise: item.balancePaise,
      oldestUnpaidAt: item.oldestUnpaidAt ?? nowIso,
      tone,
      nowDate,
    });
    const draft: Reminder = {
      id: ulid(),
      customerId: item.customer.id,
      amountPaise: item.balancePaise,
      asOf: nowIso,
      tone,
      language: item.customer.language,
      text,
      status: 'DRAFT',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await putWithOutbox(db, 'reminders', draft);
    drafts.push(draft);
  }

  return { drafts, quietHoursActive };
}

export async function updateReminderStatus(
  db: BolMunimDB,
  reminderId: string,
  status: 'SENT_MARKED' | 'SKIPPED'
): Promise<void> {
  const existing = await db.reminders.get(reminderId);
  if (!existing) return;
  await putWithOutbox(db, 'reminders', {
    ...existing,
    status,
    updatedAt: new Date().toISOString(),
  });
}

export async function commitWriteOff(
  db: BolMunimDB,
  params: {
    customerId: string;
    amountPaise: number;
    note?: string;
    enteredBy: string;
    voiceLogId?: string;
    nowIso?: string;
  }
): Promise<string> {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const groupId = ulid();
  const entry: LedgerEntry = {
    id: ulid(),
    groupId,
    type: 'WRITE_OFF',
    amountPaise: params.amountPaise,
    customerId: params.customerId,
    note: params.note ?? 'Write off',
    at: nowIso,
    enteredBy: params.enteredBy,
    voiceLogId: params.voiceLogId,
  };
  await appendLedgerEntries(db, [entry]);
  return groupId;
}

export async function setCustomerPromiseToPay(
  db: BolMunimDB,
  customerId: string,
  date: string,
  amountPaise?: number
): Promise<void> {
  const c = await db.customers.get(customerId);
  if (!c) return;
  await putWithOutbox(db, 'customers', {
    ...c,
    promiseToPay: { date, amountPaise },
    updatedAt: new Date().toISOString(),
  });
}

export async function setCustomerCreditLimit(
  db: BolMunimDB,
  customerId: string,
  creditLimitPaise: number
): Promise<void> {
  const c = await db.customers.get(customerId);
  if (!c) return;
  await putWithOutbox(db, 'customers', {
    ...c,
    creditLimitPaise,
    updatedAt: new Date().toISOString(),
  });
}

export async function setCustomerReminderOptOut(
  db: BolMunimDB,
  customerId: string,
  optOut = true
): Promise<void> {
  const c = await db.customers.get(customerId);
  if (!c) return;
  await putWithOutbox(db, 'customers', {
    ...c,
    remindersOptOut: optOut,
    updatedAt: new Date().toISOString(),
  });
}
