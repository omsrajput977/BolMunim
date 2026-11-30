'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import { getDb } from '@/db/schema';
import type { LedgerEntry } from '@/db/types';
import {
  computeCustomerFifoAgeing,
  computeTrustScore,
  getActiveLedgerEntries,
  getCustomerBalancePaise,
  getStockOnHand,
} from '@/domain/ledger';
import { reverseLedgerGroup } from '@/db/outbox';
import { istDateString } from '@/domain/briefing';
import { formatLocalDate, formatLocalTime, formatPaise } from '@/i18n/format';
import { t } from '@/i18n';
import { entrySubtitle, entryTitle } from '@/i18n/labels';
import { TrustBadge } from '@/ui/TrustBadge';
import { useVoice } from '@/ui/VoiceContext';
import { startWelcomeTour } from '@/ui/tourState';
import { CheckCircleIcon, MicIcon } from '@/ui/Icons';

export default function HomePage() {
  const db = getDb();
  const { snapshot, openQuickEntry, setDebugOpen } = useVoice();

  const shops = useLiveQuery(() => db.shops.toArray(), [], []);
  const ledger = useLiveQuery(() => db.ledgerEntries.toArray(), [], []);
  const customers = useLiveQuery(() => db.customers.toArray(), [], []);
  const items = useLiveQuery(() => db.items.toArray(), [], []);
  const movements = useLiveQuery(() => db.stockMovements.toArray(), [], []);
  const batches = useLiveQuery(() => db.stockBatches.toArray(), [], []);
  const licenses = useLiveQuery(() => db.licenseReminders.toArray(), [], []);
  const voiceLogs = useLiveQuery(() => db.voiceLogs.toArray(), [], []);
  const activeProfileMeta = useLiveQuery(() => db.appMeta.get('activeProfileId'), [], undefined);

  const [customerSearch, setCustomerSearch] = useState('');
  const [selectedEntry, setSelectedEntry] = useState<LedgerEntry | null>(null);

  const shop = shops[0];
  const lang = shop?.language ?? 'hi';
  const nativeDigits = Boolean(shop?.settings.nativeDigits);
  const overdueAfterDays = shop?.settings.overdueAfterDays ?? 7;

  const now = new Date();
  const nowIso = now.toISOString();
  const todayStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
  }).format(now);

  const activeEntries = getActiveLedgerEntries(ledger);
  const todayEntries = ledger
    .filter((e) => {
      const entryDate = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
      }).format(new Date(e.at));
      return entryDate === todayStr;
    })
    .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());

  let todaySales = 0;
  let todayCredit = 0;
  let todayCollected = 0;
  for (const e of activeEntries) {
    const entryDate = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
    }).format(new Date(e.at));
    if (entryDate !== todayStr) continue;
    if (e.type === 'SALE') todaySales += e.amountPaise;
    if (e.type === 'CREDIT_GIVEN') todayCredit += e.amountPaise;
    if (e.type === 'PAYMENT_RECEIVED') todayCollected += e.amountPaise;
  }

  const lowStockCount = items.filter((item) => {
    const stock = getStockOnHand(movements, item.id);
    if (stock === null || item.lowStockLevel === undefined) return false;
    return stock <= item.lowStockLevel;
  }).length;

  const sevenDaysAhead = istDateString(new Date(now.getTime() + 7 * 86400000));
  const expiringCount = batches.filter((b) => b.qty > 0 && b.expiryDate <= sevenDaysAhead).length;

  const overdueCount = customers.filter((c) => {
    const ageing = computeCustomerFifoAgeing(ledger, c.id, nowIso, overdueAfterDays);
    return ageing.balancePaise > 0 && ageing.oldestUnpaidDays >= overdueAfterDays;
  }).length;

  const thirtyDaysAhead = istDateString(new Date(now.getTime() + 30 * 86400000));
  const licenseCount = licenses.filter((l) => l.dueDate <= thirtyDaysAhead).length;

  const custById = new Map(customers.map((c) => [c.id, c]));
  const itemsById = new Map(items.map((i) => [i.id, i]));
  const voiceLogById = new Map(voiceLogs.map((v) => [v.id, v]));

  const filteredCustomers = customers
    .map((c) => ({
      customer: c,
      balance: getCustomerBalancePaise(ledger, c.id),
      trust: computeTrustScore(ledger, c.id, nowIso, overdueAfterDays),
    }))
    .filter((row) => {
      if (customerSearch.trim()) {
        return row.customer.name.toLowerCase().includes(customerSearch.toLowerCase());
      }
      return row.balance > 0;
    })
    .sort((a, b) => b.balance - a.balance);

  const isEmptyShop = customers.length === 0 && ledger.length === 0;

  const activeProfileId =
    typeof activeProfileMeta?.value === 'string' ? activeProfileMeta.value : 'owner';

  const handleReverseSelected = async () => {
    if (!selectedEntry) return;
    await reverseLedgerGroup(db, selectedEntry.groupId, activeProfileId, 'Reversed from detail');
    setSelectedEntry(null);
  };

  return (
    <div className="divide-y divide-rule">
      {(lowStockCount > 0 || expiringCount > 0 || overdueCount > 0 || licenseCount > 0) && (
        <section aria-label="Shop alerts" className="px-4 py-2.5 flex gap-2 overflow-x-auto no-scrollbar bg-white">
          {overdueCount > 0 && (
            <Link
              href="/vasooli"
              className="min-h-[40px] px-3.5 rounded-full bg-red-50 border border-bad/40 text-bad text-sm font-bold inline-flex items-center shrink-0"
            >
              {t(lang, 'home.alerts_overdue', { count: overdueCount })}
            </Link>
          )}
          {lowStockCount > 0 && (
            <Link
              href="/stock"
              className="min-h-[40px] px-3.5 rounded-full bg-amber-50 border border-warn/40 text-warn text-sm font-bold inline-flex items-center shrink-0"
            >
              {t(lang, 'home.alerts_low_stock', { count: lowStockCount })}
            </Link>
          )}
          {expiringCount > 0 && (
            <Link
              href="/stock?tab=expiry"
              className="min-h-[40px] px-3.5 rounded-full bg-amber-50 border border-warn/40 text-warn text-sm font-bold inline-flex items-center shrink-0"
            >
              {t(lang, 'home.alerts_expiring', { count: expiringCount })}
            </Link>
          )}
          {licenseCount > 0 && (
            <Link
              href="/hisaab"
              className="min-h-[40px] px-3.5 rounded-full bg-slate-100 border border-rule text-ink text-sm font-bold inline-flex items-center shrink-0"
            >
              {t(lang, 'home.alerts_license', { count: licenseCount })}
            </Link>
          )}
        </section>
      )}

      <section className="px-4 pt-4 pb-3 bg-paper">
        <div className="grid grid-cols-3 rounded-2xl bg-white border border-rule shadow-sm divide-x divide-rule overflow-hidden">
          <div className="px-3 py-3">
            <div className="text-xs text-ink/70 truncate">{t(lang, 'home.today_sales')}</div>
            <div className="text-lg font-bold tnum mt-0.5 truncate" data-testid="today-sales-total">
              {formatPaise(todaySales, { lang, nativeDigits })}
            </div>
          </div>
          <div className="px-3 py-3">
            <div className="text-xs text-ink/70 truncate">{t(lang, 'home.today_credit')}</div>
            <div className="text-lg font-bold tnum text-bad mt-0.5 truncate" data-testid="today-credit-total">
              {formatPaise(todayCredit, { lang, nativeDigits })}
            </div>
          </div>
          <div className="px-3 py-3">
            <div className="text-xs text-ink/70 truncate">{t(lang, 'home.today_collected')}</div>
            <div className="text-lg font-bold tnum text-ok mt-0.5 truncate" data-testid="today-collected-total">
              {formatPaise(todayCollected, { lang, nativeDigits })}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5 mt-3">
          <button
            type="button"
            data-testid="open-debug-input-btn"
            onClick={() => setDebugOpen(true)}
            className="min-h-[52px] px-3 rounded-2xl border border-rule bg-white text-sm font-bold inline-flex items-center justify-center gap-2 shadow-sm active:scale-[0.98] transition-transform"
          >
            <KeyboardGlyph />
            <span className="leading-tight text-left">{t(lang, 'debug.open_button')}</span>
          </button>
          <button
            type="button"
            data-testid="open-quick-entry-btn"
            onClick={openQuickEntry}
            className="min-h-[52px] px-3 rounded-2xl border border-rule bg-white text-sm font-bold inline-flex items-center justify-center gap-2 shadow-sm active:scale-[0.98] transition-transform"
          >
            <BoltGlyph />
            <span className="leading-tight text-left">{t(lang, 'quick_entry.title')}</span>
          </button>
        </div>
      </section>

      {isEmptyShop && (
        <section className="px-4 pb-4 bg-paper" data-testid="home-empty-state">
          <div className="rounded-2xl bg-white border border-rule shadow-sm p-5 relative overflow-hidden">
            <div
              aria-hidden="true"
              className="absolute -right-8 -top-8 w-28 h-28 rounded-full bg-marigold/15"
            />
            <span className="relative w-12 h-12 rounded-2xl bg-ink text-paper flex items-center justify-center ring-4 ring-marigold/40">
              <MicIcon className="w-6 h-6" />
            </span>
            <h2 className="relative text-[22px] font-bold mt-3 leading-tight">{t(lang, 'home.empty_title')}</h2>
            <p className="relative text-base text-ink/75 mt-1.5 leading-snug">{t(lang, 'home.empty_body')}</p>
            <p className="text-xs font-bold uppercase tracking-wide text-ink/50 mt-4">{t(lang, 'home.empty_try')}</p>
            <p className="mt-1.5 inline-block rounded-2xl rounded-bl-sm bg-paper border border-rule px-3.5 py-2 font-bold">
              &ldquo;{t(lang, 'tour.phrase')}&rdquo;
            </p>
            <button
              type="button"
              data-testid="home-watch-tour-btn"
              onClick={() => void startWelcomeTour(db)}
              className="mt-4 w-full min-h-[48px] rounded-xl border-2 border-ink font-bold text-base inline-flex items-center justify-center gap-2"
            >
              <PlayGlyph />
              {t(lang, 'home.watch_tour')}
            </button>
          </div>
        </section>
      )}

      {!isEmptyShop && (
      <section className="p-4 bg-paper space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[22px] font-bold">{t(lang, 'tabs.khata')}</h2>
        </div>
        {customers.length > 0 && (
        <input
          type="search"
          value={customerSearch}
          onChange={(e) => setCustomerSearch(e.target.value)}
          placeholder={t(lang, 'home.search_customer')}
          className="w-full min-h-[48px] px-4 rounded-2xl border border-rule bg-white text-base"
        />
        )}
        <div className="space-y-2">
          {filteredCustomers.map(({ customer, balance, trust }) => (
            <Link
              key={customer.id}
              href={`/customers/${customer.id}`}
              data-testid={`customer-row-${customer.name}`}
              className="flex items-center gap-3 py-3 px-3.5 border border-rule rounded-2xl bg-white shadow-sm active:bg-paper transition-colors"
            >
              <span
                aria-hidden="true"
                className="w-11 h-11 shrink-0 rounded-full bg-paper border border-rule flex items-center justify-center font-bold text-lg text-bahi-red"
              >
                {customer.name.trim().slice(0, 1).toUpperCase()}
              </span>
              <div className="min-w-0 flex-1">
                <div className="font-bold text-lg truncate leading-tight">{customer.name}</div>
                <div className="mt-1">
                  <TrustBadge tier={trust.tier} lang={lang} score={trust.score} />
                </div>
              </div>
              <div className="text-xl font-bold tnum text-bad shrink-0">
                {formatPaise(balance, { lang, nativeDigits })}
              </div>
            </Link>
          ))}
        </div>
      </section>
      )}

      {!isEmptyShop && (
      <section className="p-4">
        <h2 className="text-[22px] font-bold mb-2">{t(lang, 'home.today_entries')}</h2>
        {todayEntries.length === 0 ? (
          <p className="py-6 text-ink/75">{t(lang, 'home.no_entries')}</p>
        ) : (
          <div className="ruled-paper border-t border-rule" data-testid="today-ledger-list">
            {todayEntries.slice(0, 25).map((entry) => {
              const custName = entry.customerId
                ? custById.get(entry.customerId)?.name
                : undefined;
              const isReversed = Boolean(entry.reversedBy);
              const isReversal = Boolean(entry.reversalOf);
              const isFreshSave =
                snapshot.stampAnimationKey > 0 &&
                snapshot.lastSavedGroupId === entry.groupId;

              return (
                <button
                  key={`${entry.id}-${isFreshSave ? snapshot.stampAnimationKey : '0'}`}
                  type="button"
                  onClick={() => setSelectedEntry(entry)}
                  className={`w-full text-left ruled-row min-h-[64px] py-2.5 px-1 flex items-center justify-between gap-3 ${
                    isFreshSave ? 'animate-write-in' : ''
                  } ${isReversed ? 'opacity-50 line-through' : ''}`}
                >
                  <div className="min-w-0">
                    <div className="font-bold text-base truncate">
                      {entryTitle(lang, entry, { customerName: custName, itemsById })}
                    </div>
                    <div className="text-sm text-ink/75 flex items-center gap-2 flex-wrap">
                      <span>
                        {formatLocalTime(entry.at, lang)} · {entrySubtitle(lang, entry)}
                      </span>
                      {entry.voiceLogId && (
                        <span className="inline-flex items-center gap-0.5 text-ok text-xs font-bold">
                          <CheckCircleIcon className="w-3.5 h-3.5" />
                          {t(lang, 'home.voice_confirmed')}
                        </span>
                      )}
                      {isReversed && (
                        <span className="text-xs text-bad font-bold">
                          {t(lang, 'home.reversed_badge')}
                        </span>
                      )}
                      {isReversal && (
                        <span className="text-xs text-warn font-bold">
                          {t(lang, 'home.reversal_badge')}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {isFreshSave && (
                      <span
                        data-testid="likh-liya-stamp"
                        className="animate-stamp-land inline-flex items-center justify-center px-2 py-0.5 rounded-full border-2 border-bahi-red text-bahi-red text-xs font-bold"
                      >
                        {t(lang, 'undo.stamp')}
                      </span>
                    )}
                    <span className="font-bold text-lg tnum">
                      {formatPaise(entry.amountPaise, { lang, nativeDigits })}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>
      )}

      {selectedEntry && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-ink/50 flex items-end justify-center"
        >
          <div className="w-full max-w-md bg-paper border-t-4 border-bahi-red rounded-t-bahi p-4 space-y-3 pb-6">
            <div className="flex items-center justify-between">
              <h3 className="text-[22px] font-bold">
                {entryTitle(lang, selectedEntry, {
                  customerName: selectedEntry.customerId
                    ? custById.get(selectedEntry.customerId)?.name
                    : undefined,
                  itemsById,
                })}
              </h3>
              <button
                type="button"
                onClick={() => setSelectedEntry(null)}
                className="min-h-[44px] px-3 rounded-bahi border border-rule font-bold"
              >
                {t(lang, 'common.close')}
              </button>
            </div>
            <div className="text-3xl font-bold tnum">
              {formatPaise(selectedEntry.amountPaise, { lang, nativeDigits })}
            </div>
            <div className="text-sm text-ink/80">
              {formatLocalDate(selectedEntry.at, lang)}{' '}
              {formatLocalTime(selectedEntry.at, lang)} · {entrySubtitle(lang, selectedEntry)}
            </div>
            {selectedEntry.voiceLogId && voiceLogById.get(selectedEntry.voiceLogId) && (
              <div className="p-3 rounded-bahi bg-white border border-rule space-y-1">
                <div className="inline-flex items-center gap-1 text-ok text-sm font-bold">
                  <CheckCircleIcon className="w-4 h-4" />
                  {t(lang, 'home.voice_confirmed')} (
                  {Math.round(
                    (voiceLogById.get(selectedEntry.voiceLogId)!.confidence || 0.9) * 100
                  )}
                  %)
                </div>
                <p className="text-base font-medium">
                  &ldquo;{voiceLogById.get(selectedEntry.voiceLogId)!.transcript}&rdquo;
                </p>
              </div>
            )}
            {!selectedEntry.reversedBy && !selectedEntry.reversalOf && (
              <button
                type="button"
                onClick={handleReverseSelected}
                className="w-full min-h-[56px] rounded-bahi bg-bad text-paper font-bold text-lg"
              >
                {t(lang, 'home.reverse_entry')}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function KeyboardGlyph() {
  return (
    <svg viewBox="0 0 24 24" className="w-5 h-5 shrink-0" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="6" width="20" height="12" rx="2" />
      <path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10" />
    </svg>
  );
}

function BoltGlyph() {
  return (
    <svg viewBox="0 0 24 24" className="w-5 h-5 shrink-0" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M13 2 4 14h7l-1 8 9-12h-7l1-8z" />
    </svg>
  );
}

function PlayGlyph() {
  return (
    <svg viewBox="0 0 24 24" className="w-5 h-5" fill="currentColor" aria-hidden="true">
      <path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" />
    </svg>
  );
}
