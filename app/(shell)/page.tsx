'use client';

import React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { getDb } from '@/db/schema';
import {
  computeTrustScore,
  getActiveLedgerEntries,
  getCustomerBalancePaise,
} from '@/domain/ledger';
import { formatLocalTime, formatPaise } from '@/i18n/format';
import { t } from '@/i18n';
import { TrustBadge } from '@/ui/TrustBadge';

export default function HomePage() {
  const db = getDb();
  const shops = useLiveQuery(() => db.shops.toArray(), [], []);
  const ledger = useLiveQuery(() => db.ledgerEntries.toArray(), [], []);
  const customers = useLiveQuery(() => db.customers.toArray(), [], []);

  const shop = shops[0];
  const lang = shop?.language ?? 'hi';
  const nativeDigits = Boolean(shop?.settings.nativeDigits);
  const nowIso = new Date().toISOString();
  const todayStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
  }).format(new Date());

  const activeEntries = getActiveLedgerEntries(ledger);
  const todayEntries = activeEntries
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
  for (const e of todayEntries) {
    if (e.type === 'SALE') todaySales += e.amountPaise;
    if (e.type === 'CREDIT_GIVEN') todayCredit += e.amountPaise;
    if (e.type === 'PAYMENT_RECEIVED') todayCollected += e.amountPaise;
  }

  const custById = new Map(customers.map((c) => [c.id, c]));

  return (
    <div className="divide-y divide-rule">
      {/* Today summary strip */}
      <section className="p-4 grid grid-cols-3 gap-2 bg-paper">
        <div className="border border-rule rounded-bahi p-2.5 bg-white">
          <div className="text-xs text-ink/75">{t(lang, 'home.today_sales')}</div>
          <div className="text-lg font-bold tnum mt-0.5">
            {formatPaise(todaySales, { lang, nativeDigits })}
          </div>
        </div>
        <div className="border border-rule rounded-bahi p-2.5 bg-white">
          <div className="text-xs text-ink/75">{t(lang, 'home.today_credit')}</div>
          <div className="text-lg font-bold tnum text-bad mt-0.5">
            {formatPaise(todayCredit, { lang, nativeDigits })}
          </div>
        </div>
        <div className="border border-rule rounded-bahi p-2.5 bg-white">
          <div className="text-xs text-ink/75">{t(lang, 'home.today_collected')}</div>
          <div className="text-lg font-bold tnum text-ok mt-0.5">
            {formatPaise(todayCollected, { lang, nativeDigits })}
          </div>
        </div>
      </section>

      {/* Customer credit snapshot */}
      <section className="p-4 bg-paper">
        <h2 className="text-[22px] font-bold mb-2">{t(lang, 'tabs.khata')}</h2>
        <div className="space-y-2">
          {customers
            .map((c) => ({
              customer: c,
              balance: getCustomerBalancePaise(ledger, c.id),
              trust: computeTrustScore(
                ledger,
                c.id,
                nowIso,
                shop?.settings.overdueAfterDays ?? 7
              ),
            }))
            .filter((row) => row.balance > 0)
            .sort((a, b) => b.balance - a.balance)
            .map(({ customer, balance, trust }) => (
              <div
                key={customer.id}
                className="flex items-center justify-between py-2.5 px-3 border border-rule rounded-bahi bg-white"
              >
                <div className="min-w-0">
                  <div className="font-bold text-lg truncate">{customer.name}</div>
                  <div className="mt-1">
                    <TrustBadge tier={trust.tier} lang={lang} score={trust.score} />
                  </div>
                </div>
                <div className="text-xl font-bold tnum text-bad shrink-0">
                  {formatPaise(balance, { lang, nativeDigits })}
                </div>
              </div>
            ))}
        </div>
      </section>

      {/* Today's ruled-paper ledger */}
      <section className="p-4">
        <h2 className="text-[22px] font-bold mb-2">{t(lang, 'home.today_entries')}</h2>
        {todayEntries.length === 0 ? (
          <p className="py-6 text-ink/75">{t(lang, 'home.no_entries')}</p>
        ) : (
          <div className="ruled-paper border-t border-rule">
            {todayEntries.slice(0, 15).map((entry) => {
              const custName = entry.customerId
                ? custById.get(entry.customerId)?.name
                : undefined;
              return (
                <div
                  key={entry.id}
                  className="ruled-row min-h-[64px] py-2.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-base truncate">
                      {custName || entry.note || entry.type}
                    </div>
                    <div className="text-sm text-ink/75">
                      {formatLocalTime(entry.at, lang)} · {entry.mode ?? entry.type}
                    </div>
                  </div>
                  <div className="font-bold text-lg tnum shrink-0">
                    {formatPaise(entry.amountPaise, { lang, nativeDigits })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
