'use client';

import React, { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { getDb } from '@/db/schema';
import { putWithOutbox } from '@/db/outbox';
import { markUpiVerified } from '@/domain/khata';
import {
  addLicenseReminder,
  commitDayClose,
  computeDayClosePreview,
  computeHisaabReport,
  getItemsNeedingCost,
  getPricingGuidance,
  type HisaabPeriod,
} from '@/domain/hisaab';
import { buildGstSummaryReport, formatGstSummaryText } from '@/reports/gstSummary';
import { buildB2BInvoice, formatInvoiceText } from '@/reports/invoice';
import { buildFinancialPassport } from '@/reports/passport';
import { getUpcomingFestivals, listFestivals } from '@/domain/festivals';
import { daysBetweenIstDates, istDateString } from '@/domain/briefing';
import { getStockOnHand } from '@/domain/ledger';
import { formatLocalDate, formatLocalTime, formatPaise } from '@/i18n/format';
import { t } from '@/i18n';
import type { Lang, LicenseReminder } from '@/db/types';

export default function HisaabPage() {
  const db = getDb();

  const shops = useLiveQuery(() => db.shops.toArray(), [], undefined);
  const profiles = useLiveQuery(() => db.profiles.toArray(), [], []);
  const activeProfileMeta = useLiveQuery(() => db.appMeta.get('activeProfileId'), [], undefined);
  const customers = useLiveQuery(() => db.customers.toArray(), [], []);
  const items = useLiveQuery(() => db.items.toArray(), [], []);
  const entries = useLiveQuery(() => db.ledgerEntries.toArray(), [], undefined);
  const dayCloses = useLiveQuery(() => db.dayCloses.toArray(), [], []);
  const licenses = useLiveQuery(() => db.licenseReminders.toArray(), [], []);

  const [period, setPeriod] = useState<HisaabPeriod>('today');
  const [costInputs, setCostInputs] = useState<Record<string, string>>({});
  const [cashInput, setCashInput] = useState('');
  const [upiInput, setUpiInput] = useState('');
  const [dayCloseNote, setDayCloseNote] = useState('');
  const [lastDayCloseDiff, setLastDayCloseDiff] = useState<{
    diffCashPaise: number;
    diffUpiPaise: number;
  } | null>(null);
  const [reportModal, setReportModal] = useState<'gst' | 'passport' | 'invoice' | null>(null);
  const [invoiceCustomerId, setInvoiceCustomerId] = useState('');
  const [invoiceGstin, setInvoiceGstin] = useState('');
  const [licenceType, setLicenceType] = useState<LicenseReminder['type']>('FSSAI');
  const [licenceDate, setLicenceDate] = useState('');
  const movements = useLiveQuery(() => db.stockMovements.toArray(), [], []);

  const shop = shops?.[0];
  const lang: Lang = shop?.language ?? 'hi';
  const nativeDigits = Boolean(shop?.settings.nativeDigits);

  const activeProfile =
    profiles.find((p) => p.id === activeProfileMeta?.value) ?? profiles[0];

  // Role guard: Helper cannot open profit, passport, exports (Section 10.3)
  if (activeProfile?.role === 'helper') {
    return (
      <div className="p-4 space-y-3" data-testid="hisaab-helper-blocked">
        <h2 className="text-[28px] font-bold">{t(lang, 'tabs.hisaab')}</h2>
        <div className="p-4 rounded-bahi border-2 border-warn bg-amber-50 text-warn font-bold">
          {t(lang, 'hisaab.owner_only', { name: activeProfile.name })}
        </div>
      </div>
    );
  }

  if (!shop || entries === undefined) {
    return (
      <div className="p-4 text-ink/75">{t(lang, 'common.loading')}</div>
    );
  }

  const now = new Date();
  const todayIst = istDateString(now);
  const report = computeHisaabReport(entries, items, period, now);
  const dayClosePreview = computeDayClosePreview(shop, entries, now);
  const itemsNeedingCost = getItemsNeedingCost(items, entries);
  const pricingGuidance = getPricingGuidance(items, shop.settings.targetMarginPct);
  const upcomingFestivals = getUpcomingFestivals(now, shop?.settings.festivalDates);

  const maxPeak = Math.max(1, ...report.peakHours);
  const maxTrend = Math.max(1, ...report.weeklyTrend.map((d) => d.revenuePaise));
  const maxExpense = Math.max(1, ...Object.values(report.expenseByCategory));

  const latestDayClose = [...dayCloses].sort(
    (a, b) => new Date(b.closedAt).getTime() - new Date(a.closedAt).getTime()
  )[0];

  const handleSaveCost = async (itemId: string) => {
    const val = Number(costInputs[itemId]);
    const item = items.find((i) => i.id === itemId);
    if (!item || !val || val <= 0) return;
    await putWithOutbox(db, 'items', {
      ...item,
      costPaise: Math.round(val * 100),
      updatedAt: new Date().toISOString(),
    });
    setCostInputs((prev) => ({ ...prev, [itemId]: '' }));
  };

  const handleDayCloseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const countedCashPaise = Math.round(Number(cashInput || 0) * 100);
    const reportedUpiPaise = Math.round(Number(upiInput || 0) * 100);
    const saved = await commitDayClose(db, {
      shop,
      countedCashPaise,
      reportedUpiPaise,
      note: dayCloseNote.trim() || undefined,
      nowDate: new Date(),
    });
    setLastDayCloseDiff({
      diffCashPaise: saved.diffCashPaise,
      diffUpiPaise: saved.diffUpiPaise,
    });
    setDayCloseNote('');
  };

  const gstReport = buildGstSummaryReport(shop, entries, items, 'month', now);
  const passport = buildFinancialPassport({ shop, customers, items, entries, nowDate: now });
  const chosenCust =
    customers.find((c) => c.id === invoiceCustomerId) ?? customers[0];
  const sampleInvoice = chosenCust
    ? buildB2BInvoice({
        seq: dayCloses.length + 1,
        shop,
        customer: chosenCust,
        customerGstin: invoiceGstin || undefined,
        lines: items.slice(0, 2).map((it) => ({ item: it, qty: 2, unit: it.unit })),
      })
    : null;

  return (
    <div className="p-4 space-y-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[28px] font-bold">{t(lang, 'tabs.hisaab')}</h2>
        <div className="flex gap-1.5">
          <button
            type="button"
            data-testid="open-gst-report-btn"
            onClick={() => setReportModal('gst')}
            className="min-h-[44px] px-2.5 rounded-bahi border border-ink text-xs font-bold"
          >
            GST
          </button>
          <button
            type="button"
            data-testid="open-invoice-btn"
            onClick={() => setReportModal('invoice')}
            className="min-h-[44px] px-2.5 rounded-bahi border border-ink text-xs font-bold"
          >
            Invoice
          </button>
          <button
            type="button"
            data-testid="open-passport-btn"
            onClick={() => setReportModal('passport')}
            className="min-h-[44px] px-2.5 rounded-bahi bg-ink text-paper text-xs font-bold"
          >
            Passport
          </button>
        </div>
      </div>

      {/* Period selector */}
      <div className="grid grid-cols-4 gap-1.5">
        {(
          [
            ['today', t(lang, 'common.today')],
            ['yesterday', t(lang, 'common.yesterday')],
            ['week', t(lang, 'common.this_week')],
            ['month', t(lang, 'common.this_month')],
          ] as [HisaabPeriod, string][]
        ).map(([p, label]) => (
          <button
            key={p}
            type="button"
            onClick={() => setPeriod(p)}
            className={`min-h-[44px] rounded-bahi border text-xs font-bold ${
              period === p ? 'bg-ink text-paper border-ink' : 'bg-white border-rule'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Summary Cards */}
      <section className="grid grid-cols-2 gap-2.5">
        <div className="p-3 rounded-bahi border border-rule bg-white">
          <div className="text-xs text-ink/75">{t(lang, 'hisaab.revenue')}</div>
          <div className="text-2xl font-bold tnum mt-0.5">
            {formatPaise(report.revenuePaise, { lang, nativeDigits })}
          </div>
        </div>
        <div className="p-3 rounded-bahi border border-rule bg-white">
          <div className="text-xs text-ink/75">{t(lang, 'hisaab.net_profit')}</div>
          <div
            className={`text-2xl font-bold tnum mt-0.5 ${
              report.netProfitPaise >= 0 ? 'text-ok' : 'text-bad'
            }`}
          >
            {formatPaise(report.netProfitPaise, { lang, nativeDigits })}
          </div>
          {report.grossProfit.unknownCostSalesPct > 0 && (
            <div className="text-xs text-warn">
              {t(lang, 'hisaab.missing_cost_pct', { pct: report.grossProfit.unknownCostSalesPct })}
            </div>
          )}
        </div>
        <div className="p-3 rounded-bahi border border-rule bg-white">
          <div className="text-xs text-ink/75">{t(lang, 'hisaab.gross_profit')}</div>
          <div className="text-xl font-bold tnum text-ok mt-0.5">
            {formatPaise(report.grossProfit.knownProfitPaise, { lang, nativeDigits })}
          </div>
        </div>
        <div className="p-3 rounded-bahi border border-rule bg-white">
          <div className="text-xs text-ink/75">{t(lang, 'hisaab.expenses')}</div>
          <div className="text-xl font-bold tnum text-bad mt-0.5">
            {formatPaise(report.expensesPaise, { lang, nativeDigits })}
          </div>
        </div>
      </section>

      {/* H2: Progressive Cost Capture */}
      {itemsNeedingCost.length > 0 && (
        <section className="p-3.5 rounded-bahi border border-warn bg-amber-50/50 space-y-2.5">
          <h3 className="text-lg font-bold text-warn">{t(lang, 'hisaab.cost_missing_title')}</h3>
          {itemsNeedingCost.slice(0, 3).map((item) => (
            <div key={item.id} className="flex items-center gap-2">
              <span className="font-bold text-sm flex-1">{item.name}</span>
              <input
                type="number"
                placeholder={t(lang, 'hisaab.cost_placeholder')}
                value={costInputs[item.id] ?? ''}
                onChange={(e) =>
                  setCostInputs((prev) => ({ ...prev, [item.id]: e.target.value }))
                }
                className="w-24 min-h-[44px] px-2 rounded-bahi border border-ink bg-white text-base"
              />
              <button
                type="button"
                onClick={() => handleSaveCost(item.id)}
                className="min-h-[44px] px-3 rounded-bahi bg-ink text-paper text-sm font-bold"
              >
                {t(lang, 'common.save')}
              </button>
            </div>
          ))}
        </section>
      )}

      {/* H3 & H4: Day Close + Unverified UPI "Check karo" */}
      <section
        id="day-close"
        data-testid="day-close-section"
        className="p-4 rounded-bahi border-2 border-bahi-red bg-white space-y-3"
      >
        <h3 className="text-[22px] font-bold text-bahi-red">{t(lang, 'hisaab.day_close_title')}</h3>
        <div className="grid grid-cols-2 gap-2 text-sm">
          <div className="p-2.5 rounded-bahi bg-paper border border-rule">
            <div className="text-xs text-ink/75">{t(lang, 'hisaab.expected_cash')}</div>
            <div className="text-lg font-bold tnum" data-testid="expected-cash-value">
              {formatPaise(dayClosePreview.expectedCashPaise, { lang, nativeDigits })}
            </div>
          </div>
          <div className="p-2.5 rounded-bahi bg-paper border border-rule">
            <div className="text-xs text-ink/75">{t(lang, 'hisaab.expected_upi')}</div>
            <div className="text-lg font-bold tnum" data-testid="expected-upi-value">
              {formatPaise(dayClosePreview.expectedUpiPaise, { lang, nativeDigits })}
            </div>
          </div>
        </div>

        <form onSubmit={handleDayCloseSubmit} className="space-y-2.5">
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="text-xs font-bold">{t(lang, 'hisaab.counted_cash')}</span>
              <input
                type="number"
                data-testid="dayclose-cash-input"
                value={cashInput}
                onChange={(e) => setCashInput(e.target.value)}
                placeholder="4200"
                className="w-full min-h-[48px] px-3 mt-1 rounded-bahi border border-ink text-lg"
              />
            </label>
            <label className="block">
              <span className="text-xs font-bold">{t(lang, 'hisaab.upi_received')}</span>
              <input
                type="number"
                data-testid="dayclose-upi-input"
                value={upiInput}
                onChange={(e) => setUpiInput(e.target.value)}
                placeholder="6100"
                className="w-full min-h-[48px] px-3 mt-1 rounded-bahi border border-ink text-lg"
              />
            </label>
          </div>
          <input
            type="text"
            value={dayCloseNote}
            onChange={(e) => setDayCloseNote(e.target.value)}
            placeholder={t(lang, 'hisaab.note_optional')}
            className="w-full min-h-[44px] px-3 rounded-bahi border border-rule text-sm"
          />
          <button
            type="submit"
            data-testid="dayclose-submit-btn"
            className="w-full min-h-[56px] rounded-bahi bg-bahi-red text-paper font-bold text-lg"
          >
            {t(lang, 'hisaab.close_day')}
          </button>
        </form>

        {(lastDayCloseDiff || latestDayClose) && (
          <div
            data-testid="dayclose-result-banner"
            className={`p-3 rounded-bahi border text-sm font-bold ${
              (lastDayCloseDiff?.diffCashPaise ?? latestDayClose?.diffCashPaise ?? 0) === 0
                ? 'bg-emerald-50 border-ok text-ok'
                : 'bg-red-50 border-bad text-bad'
            }`}
          >
            {(() => {
              const diffCash =
                lastDayCloseDiff?.diffCashPaise ?? latestDayClose?.diffCashPaise ?? 0;
              if (diffCash === 0) return t(lang, 'replies.dayclose_ok');
              if (diffCash < 0) {
                return t(lang, 'replies.dayclose_diff_cash', {
                  diff: Math.round(Math.abs(diffCash) / 100),
                });
              }
              return t(lang, 'hisaab.cash_surplus', { amount: formatPaise(diffCash, { lang, nativeDigits }) });
            })()}
          </div>
        )}

        {/* Unverified UPI entries ("Check karo", H4) */}
        {dayClosePreview.unverifiedUpiEntries.length > 0 && (
          <div className="pt-2 border-t border-rule space-y-2">
            <div className="text-sm font-bold text-warn">
              {t(lang, 'hisaab.check_upi', { count: dayClosePreview.unverifiedUpiEntries.length })}
            </div>
            <p className="text-xs text-ink/75">{t(lang, 'honest_limits.upi')}</p>
            {dayClosePreview.unverifiedUpiEntries.slice(0, 5).map((u) => (
              <div
                key={u.id}
                className="flex items-center justify-between gap-2 p-2 rounded-bahi bg-paper border border-rule text-sm"
              >
                <span>
                  {formatLocalTime(u.at, lang)} · {formatPaise(u.amountPaise)}
                </span>
                <button
                  type="button"
                  onClick={() => markUpiVerified(db, u.id, true)}
                  className="min-h-[38px] px-3 rounded-bahi bg-ok text-paper text-xs font-bold"
                >
                  {t(lang, 'confirm.yes_received')} ✓
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* H5: Hand-drawn SVG Insight Charts */}
      <section className="p-4 rounded-bahi border border-rule bg-white space-y-4">
        <h3 className="text-[22px] font-bold">{t(lang, 'hisaab.insights')}</h3>

        {/* 24-bar Peak Hours SVG */}
        <div>
          <div className="text-sm font-bold mb-1">{t(lang, 'hisaab.peak_hours')}</div>
          <svg viewBox="0 0 240 60" className="w-full h-20" role="img" aria-label="Peak hours bar chart">
            {report.peakHours.map((val, hr) => {
              const h = Math.max(2, Math.round((val / maxPeak) * 48));
              return (
                <rect
                  key={hr}
                  x={hr * 10 + 1}
                  y={54 - h}
                  width={7}
                  height={h}
                  rx={1}
                  fill={val === maxPeak && val > 0 ? '#8C1C2B' : '#1B2340'}
                />
              );
            })}
          </svg>
          <div className="flex justify-between text-[11px] text-ink/70">
            <span>0h</span>
            <span>6h</span>
            <span>12h</span>
            <span>18h</span>
            <span>23h</span>
          </div>
        </div>

        {/* 7-day Weekly Trend SVG Line */}
        <div>
          <div className="text-sm font-bold mb-1">{t(lang, 'hisaab.week_trend')}</div>
          <svg viewBox="0 0 210 60" className="w-full h-20" role="img" aria-label="Weekly sales trend chart">
            <polyline
              fill="none"
              stroke="#8C1C2B"
              strokeWidth="2.5"
              points={report.weeklyTrend
                .map((pt, i) => {
                  const x = i * 32 + 9;
                  const y = 52 - Math.round((pt.revenuePaise / maxTrend) * 44);
                  return `${x},${y}`;
                })
                .join(' ')}
            />
            {report.weeklyTrend.map((pt, i) => {
              const x = i * 32 + 9;
              const y = 52 - Math.round((pt.revenuePaise / maxTrend) * 44);
              return <circle key={pt.date} cx={x} cy={y} r="3" fill="#1B2340" />;
            })}
          </svg>
        </div>

        {/* Best sellers */}
        <div>
          <div className="text-sm font-bold mb-1">{t(lang, 'hisaab.best_sellers')}</div>
          <div className="space-y-1 text-sm">
            {report.topItemsByQty.map((it) => (
              <div key={it.itemId} className="flex justify-between">
                <span>{it.name}</span>
                <span className="font-bold tnum">
                  {it.qty} · {formatPaise(it.revenuePaise, { lang, nativeDigits })}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Expense breakdown */}
        <div>
          <div className="text-sm font-bold mb-1">{t(lang, 'hisaab.expense_breakdown')}</div>
          <div className="space-y-1.5 text-xs">
            {Object.entries(report.expenseByCategory).map(([cat, amt]) => (
              <div key={cat} className="space-y-0.5">
                <div className="flex justify-between">
                  <span>{t(lang, `labels.category.${cat}`)}</span>
                  <span className="tnum font-bold">{formatPaise(amt, { lang, nativeDigits })}</span>
                </div>
                <div className="h-2 bg-paper rounded-full overflow-hidden border border-rule">
                  <div
                    className="h-full bg-bahi-red"
                    style={{ width: `${Math.round((amt / maxExpense) * 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* H6: Pricing guidance */}
      {pricingGuidance.length > 0 && (
        <section className="p-4 rounded-bahi border border-rule bg-white space-y-2">
          <h3 className="text-[22px] font-bold">{t(lang, 'hisaab.pricing_title')}</h3>
          {pricingGuidance.map((row) => (
            <div key={row.item.id} className="p-2.5 rounded-bahi bg-paper border border-rule text-sm flex justify-between">
              <div>
                <div className="font-bold">{row.item.name}</div>
                <div className="text-xs text-warn">{t(lang, 'hisaab.margin', { pct: row.marginPct })}</div>
              </div>
              <div className="text-right">
                <div className="font-bold tnum">
                  {t(lang, 'hisaab.suggest', { amount: formatPaise(row.suggestedSellingPaise, { lang, nativeDigits }) })}
                </div>
                <div className="text-xs text-ink/70">{t(lang, 'hisaab.by_margin')}</div>
              </div>
            </div>
          ))}
        </section>
      )}

      {/* H10: Licences (all of them, soonest first) */}
      <section className="p-4 rounded-bahi border border-rule bg-white space-y-3" data-testid="licence-section">
        <h3 className="text-[22px] font-bold">{t(lang, 'hisaab.licences')}</h3>
        {licenses.length === 0 && <p className="text-sm text-ink/75">{t(lang, 'hisaab.no_licences')}</p>}
        {licenses
          .map((reminder) => ({
            reminder,
            daysLeft: daysBetweenIstDates(todayIst, reminder.dueDate),
          }))
          .sort((a, b) => a.daysLeft - b.daysLeft)
          .map(({ reminder, daysLeft }) => (
            <div key={reminder.id} className="flex justify-between gap-2 text-sm p-2 rounded-bahi bg-paper border border-rule">
              <span className="font-bold">{t(lang, 'hisaab.renewal', { type: t(lang, `hisaab.licence_type.${reminder.type}`) })}</span>
              <span className={daysLeft <= 7 ? 'text-bad font-bold' : daysLeft <= 30 ? 'text-warn font-bold' : 'text-ink/75'}>
                {daysLeft < 0
                  ? t(lang, 'hisaab.overdue_since', { date: formatLocalDate(reminder.dueDate, lang) })
                  : t(lang, 'hisaab.due_in', { days: daysLeft, date: formatLocalDate(reminder.dueDate, lang) })}
              </span>
            </div>
          ))}
        <form
          data-testid="add-licence-form"
          className="grid grid-cols-2 gap-2 items-end pt-2 border-t border-rule"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!/^\d{4}-\d{2}-\d{2}$/.test(licenceDate)) return;
            await addLicenseReminder(db, licenceType, licenceDate);
            setLicenceDate('');
          }}
        >
          <label className="block">
            <span className="block text-xs font-bold mb-1">{t(lang, 'hisaab.licence')}</span>
            <select
              value={licenceType}
              onChange={(e) => setLicenceType(e.target.value as LicenseReminder['type'])}
              className="w-full min-h-[48px] px-2 rounded-bahi border border-rule bg-white"
            >
              {(['FSSAI', 'SHOP_ACT', 'TRADE', 'GST', 'OTHER'] as const).map((type) => (
                <option key={type} value={type}>
                  {t(lang, `hisaab.licence_type.${type}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="block text-xs font-bold mb-1">{t(lang, 'hisaab.renewal_date')}</span>
            <input
              type="date"
              value={licenceDate}
              min={todayIst}
              onChange={(e) => setLicenceDate(e.target.value)}
              className="w-full min-h-[48px] px-2 rounded-bahi border border-rule bg-white"
            />
          </label>
          <button
            type="submit"
            disabled={!licenceDate}
            className="col-span-2 min-h-[48px] px-3 rounded-bahi bg-ink text-paper font-bold disabled:opacity-50"
          >
            {t(lang, 'hisaab.add')}
          </button>
        </form>
      </section>

      {/* H9: Festivals. Dates move every year, so the owner confirms them; nothing is guessed. */}
      <section className="p-4 rounded-bahi border border-rule bg-white space-y-3" data-testid="festival-section">
        <h3 className="text-[22px] font-bold">{t(lang, 'festival.title')}</h3>
        {upcomingFestivals.length === 0 ? (
          <p className="text-sm text-ink/75">{t(lang, 'festival.none_upcoming')}</p>
        ) : (
          upcomingFestivals.map((f) => (
            <div key={f.id} className="p-3 rounded-bahi border-2 border-marigold bg-amber-50/50 space-y-1">
              <div className="font-bold">
                {t(lang, 'festival.coming', { name: f.name })} · {t(lang, 'festival.in_days', { days: f.daysLeft })}
              </div>
              <div className="text-sm">
                {t(lang, 'festival.stock_up')}:{' '}
                {f.suggestedItems
                  .map((name) => {
                    const item = items.find((i) => i.name === name);
                    const stock = item ? getStockOnHand(movements, item.id) : null;
                    return stock === null || !item ? name : `${name} (${stock} ${item.unit})`;
                  })
                  .join(', ')}
              </div>
              {!f.confirmed && <p className="text-xs text-warn">{t(lang, 'order.festival_check_date')}</p>}
            </div>
          ))
        )}
        <details className="pt-1">
          <summary className="cursor-pointer font-bold text-sm min-h-[44px] flex items-center">
            {t(lang, 'festival.set_dates')}
          </summary>
          <p className="text-xs text-ink/75 mb-2">{t(lang, 'festival.dates_help')}</p>
          <div className="space-y-2">
            {listFestivals().map((f) => (
              <label key={f.id} className="flex items-center justify-between gap-2 text-sm">
                <span>{f.name}</span>
                <input
                  type="date"
                  value={shop?.settings.festivalDates?.[f.id] ?? ''}
                  onChange={async (e) => {
                    if (!shop) return;
                    const festivalDates = { ...(shop.settings.festivalDates ?? {}) };
                    if (e.target.value) festivalDates[f.id] = e.target.value;
                    else delete festivalDates[f.id];
                    await putWithOutbox(db, 'shops', {
                      ...shop,
                      settings: { ...shop.settings, festivalDates },
                      updatedAt: new Date().toISOString(),
                    });
                  }}
                  className="min-h-[44px] px-2 rounded-bahi border border-rule bg-white"
                />
              </label>
            ))}
          </div>
        </details>
      </section>

      {/* Print-optimised Reports Modal (GST Summary, Invoice, Financial Passport) */}
      {reportModal && (
        <div
          role="dialog"
          aria-modal="true"
          data-testid="hisaab-report-modal"
          className="fixed inset-0 z-50 bg-ink/50 flex items-end justify-center"
        >
          <div className="w-full max-w-md bg-white border-t-4 border-bahi-red rounded-t-bahi p-4 space-y-3 pb-6 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between no-print">
              <h3 className="text-[22px] font-bold">
                {reportModal === 'gst'
                  ? t(lang, 'hisaab.gst_title')
                  : reportModal === 'invoice'
                    ? t(lang, 'hisaab.invoice_title')
                    : t(lang, 'hisaab.passport_title')}
              </h3>
              <button
                type="button"
                onClick={() => setReportModal(null)}
                className="min-h-[44px] px-3 rounded-bahi border border-rule font-bold"
              >
                {t(lang, 'common.close')}
              </button>
            </div>

            {reportModal === 'gst' && (
              <pre className="p-3 rounded-bahi bg-paper border border-rule text-sm whitespace-pre-wrap font-sans">
                {formatGstSummaryText(gstReport)}
              </pre>
            )}

            {reportModal === 'invoice' && (
              <div className="space-y-2.5">
                <select
                  value={invoiceCustomerId || chosenCust?.id || ''}
                  onChange={(e) => setInvoiceCustomerId(e.target.value)}
                  className="w-full min-h-[44px] px-2 rounded-bahi border border-rule no-print"
                >
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={invoiceGstin}
                  onChange={(e) => setInvoiceGstin(e.target.value)}
                  placeholder={t(lang, 'hisaab.gstin_optional')}
                  className="w-full min-h-[44px] px-2 rounded-bahi border border-rule no-print"
                />
                {sampleInvoice && (
                  <pre className="p-3 rounded-bahi bg-paper border border-rule text-sm whitespace-pre-wrap font-sans">
                    {formatInvoiceText(sampleInvoice)}
                  </pre>
                )}
              </div>
            )}

            {reportModal === 'passport' && (
              <div className="p-4 rounded-bahi border-2 border-ink bg-paper space-y-2 text-sm">
                <div className="text-xl font-bold">{passport.shopName}</div>
                <div>Owner: {passport.ownerName} · Generated: {passport.generatedOn}</div>
                <div className="grid grid-cols-2 gap-2 pt-2">
                  <div>Months of data: <b>{passport.monthsOfData}</b></div>
                  <div>Consistency: <b>{passport.recordConsistencyPct}%</b></div>
                  <div>Avg monthly sales: <b>{formatPaise(passport.avgMonthlySalesPaise)}</b></div>
                  <div>Avg monthly exp: <b>{formatPaise(passport.avgMonthlyExpensesPaise)}</b></div>
                  <div>Est. net profit: <b>{formatPaise(passport.estimatedNetProfitPaise)}</b></div>
                  <div>Recovery rate: <b>{passport.creditRecoveryRatePct}%</b></div>
                </div>
                <p className="text-xs text-ink/80 pt-2">{passport.voiceCapturedNote}</p>
                <p className="text-xs text-warn font-bold">{passport.disclaimer}</p>
              </div>
            )}

            <button
              type="button"
              onClick={() => window.print()}
              className="w-full min-h-[52px] rounded-bahi bg-ink text-paper font-bold no-print"
            >
              {t(lang, 'hisaab.print')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
