'use client';

import React, { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import { getDb } from '@/db/schema';
import {
  computeCustomerFifoAgeing,
  computeTrustScore,
  getActiveLedgerEntries,
} from '@/domain/ledger';
import { buildCustomerStatementText } from '@/domain/khata';
import { setCustomerReminderOptOut } from '@/domain/vasooli';
import {
  formatLocalDate,
  formatLocalTime,
  formatPaise,
  formatPhoneGrouped,
} from '@/i18n/format';
import { SUPPORTED_LANGS, loadLanguage, t } from '@/i18n';
import { entrySubtitle, entryTitle, entryTypeLabel } from '@/i18n/labels';
import { TrustBadge } from '@/ui/TrustBadge';
import { CheckCircleIcon } from '@/ui/Icons';

export default function CustomerDetailPage() {
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const db = getDb();

  const shops = useLiveQuery(() => db.shops.toArray(), [], []);
  const customer = useLiveQuery(() => db.customers.get(params.id), [params.id]);
  const entries = useLiveQuery(
    () => db.ledgerEntries.where('customerId').equals(params.id).toArray(),
    [params.id],
    []
  );
  const items = useLiveQuery(() => db.items.toArray(), [], []);
  const itemsById = new Map(items.map((i) => [i.id, i]));
  const voiceLogs = useLiveQuery(() => db.voiceLogs.toArray(), [], []);

  const [statementText, setStatementText] = useState<string | null>(null);

  const shop = shops[0];
  const lang = shop?.language ?? 'hi';
  const nativeDigits = Boolean(shop?.settings.nativeDigits);

  useEffect(() => {
    if (searchParams.get('statement') === '1' && customer && shop && !statementText) {
      loadLanguage(customer.language).then(() =>
        setStatementText(
          buildCustomerStatementText({
            shopName: shop.name,
            customer,
            entries,
            lang: customer.language,
            upiId: shop.upiId,
          })
        )
      );
    }
  }, [customer, entries, searchParams, shop, statementText]);

  if (!customer) {
    return (
      <div className="p-4">
        <p>{t(lang, 'common.loading')}</p>
        <Link href="/" className="underline text-bahi-red mt-2 inline-block">
          {t(lang, 'common.back')}
        </Link>
      </div>
    );
  }

  const nowIso = new Date().toISOString();
  const overdueAfterDays = shop?.settings.overdueAfterDays ?? 7;
  const ageing = computeCustomerFifoAgeing(entries, customer.id, nowIso, overdueAfterDays);
  const trust = computeTrustScore(entries, customer.id, nowIso, overdueAfterDays);
  const voiceLogById = new Map(voiceLogs.map((v) => [v.id, v]));

  const activeCustEntries = getActiveLedgerEntries(entries).sort(
    (a, b) => new Date(b.at).getTime() - new Date(a.at).getTime()
  );

  // Compute usual items and typical gap between purchases (O9)
  const itemCounts = new Map<string, number>();
  const itemById = new Map(items.map((it) => [it.id, it]));
  const purchaseDates: number[] = [];
  for (const e of activeCustEntries) {
    if (e.lines && e.lines.length > 0) {
      purchaseDates.push(new Date(e.at).getTime());
      for (const l of e.lines) {
        itemCounts.set(l.itemId, (itemCounts.get(l.itemId) ?? 0) + 1);
      }
    }
  }
  const usualItems = Array.from(itemCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([id]) => itemById.get(id)?.name)
    .filter(Boolean) as string[];
  let typicalGapDays: number | null = null;
  if (purchaseDates.length >= 2) {
    const sortedAsc = [...purchaseDates].sort((a, b) => a - b);
    const totalSpanDays = (sortedAsc[sortedAsc.length - 1] - sortedAsc[0]) / 86400000;
    typicalGapDays = Math.max(1, Math.round(totalSpanDays / (sortedAsc.length - 1)));
  }

  const custLangName =
    SUPPORTED_LANGS.find((l) => l.code === customer.language)?.nativeName ??
    customer.language;

  const handleOpenStatement = async () => {
    await loadLanguage(customer.language);
    const txt = buildCustomerStatementText({
      shopName: shop?.name ?? 'BolMunim',
      customer,
      entries,
      lang: customer.language,
      upiId: shop?.upiId,
    });
    setStatementText(txt);
  };

  const waHref = statementText
    ? `https://wa.me/${customer.phone ? `91${customer.phone.replace(/\D/g, '').slice(-10)}` : ''}?text=${encodeURIComponent(statementText)}`
    : '#';

  return (
    <div className="p-4 space-y-4">
      <div className="flex items-center justify-between">
        <Link href="/" className="text-bahi-red font-bold underline min-h-[44px] inline-flex items-center">
          ← {t(lang, 'common.back')}
        </Link>
        <TrustBadge tier={trust.tier} lang={lang} score={trust.score} />
      </div>

      <section className="p-4 rounded-bahi border border-rule bg-white space-y-2">
        <h2 className="text-[28px] font-bold leading-tight">{customer.name}</h2>
        <div className="text-sm text-ink/80 flex flex-wrap gap-3">
          {customer.phone && <span>{formatPhoneGrouped(customer.phone)}</span>}
          <span>{custLangName}</span>
          {customer.creditLimitPaise && (
            <span>
              {t(lang, 'customer.limit', {
                amount: formatPaise(customer.creditLimitPaise, { lang, nativeDigits }),
              })}
            </span>
          )}
        </div>
        {customer.promiseToPay && (
          <div className="inline-block px-2.5 py-1 rounded-bahi bg-amber-50 border border-warn/40 text-warn text-sm font-bold">
            {t(lang, 'vasooli.promise_chip', { date: customer.promiseToPay.date })}
          </div>
        )}
        <div className="pt-2 border-t border-rule flex items-baseline justify-between">
          <span className="text-base text-ink/75">{t(lang, 'customer.balance')}</span>
          <span className="text-3xl font-bold tnum text-bad">
            {formatPaise(ageing.balancePaise, { lang, nativeDigits })}
          </span>
        </div>
        {ageing.oldestUnpaidDays > 0 && (
          <div className="text-sm text-ink/75">
            {t(lang, 'customer.oldest_unpaid', { days: ageing.oldestUnpaidDays })}
          </div>
        )}
        {usualItems.length > 0 && (
          <div className="text-sm text-ink/80 pt-1">
            {t(lang, 'customer.usual_items', { items: usualItems.join(', ') })}
            {typicalGapDays !== null ? ` ${t(lang, 'customer.every_days', { days: typicalGapDays })}` : ''}
          </div>
        )}
        <label className="flex items-center justify-between pt-2 border-t border-rule text-sm cursor-pointer">
          <span>{t(lang, 'customer.no_reminders')}</span>
          <input
            type="checkbox"
            checked={customer.remindersOptOut}
            onChange={(e) => setCustomerReminderOptOut(db, customer.id, e.target.checked)}
            className="w-5 h-5 accent-bahi-red"
          />
        </label>
      </section>

      <div className="grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={handleOpenStatement}
          className="min-h-[56px] rounded-bahi bg-ink text-paper font-bold text-base"
        >
          {t(lang, 'customer.send_statement')}
        </button>
        <Link
          href="/vasooli"
          className="min-h-[56px] rounded-bahi border-2 border-ink bg-white text-ink font-bold text-base inline-flex items-center justify-center"
        >
          {t(lang, 'vasooli.remind_one')}
        </Link>
      </div>

      {/* Full dated ledger with Voice-confirmed badges & transcripts */}
      <section>
        <h3 className="text-[22px] font-bold mb-2">{t(lang, 'customer.ledger', { count: activeCustEntries.length })}</h3>
        <div className="ruled-paper border-t border-rule">
          {activeCustEntries.map((e) => {
            const vlog = e.voiceLogId ? voiceLogById.get(e.voiceLogId) : undefined;
            return (
              <div key={e.id} className="ruled-row py-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-base">
                      {e.lines?.length ? entryTitle(lang, e, { itemsById }) : entryTypeLabel(lang, e.type)}
                    </div>
                    <div className="text-xs text-ink/75">
                      {formatLocalDate(e.at, lang)} {formatLocalTime(e.at, lang)} ·{' '}
                      {entrySubtitle(lang, e)}
                    </div>
                  </div>
                  <div className="text-lg font-bold tnum">
                    {formatPaise(e.amountPaise, { lang, nativeDigits })}
                  </div>
                </div>
                {vlog && (
                  <div className="text-xs text-ok flex items-center gap-1">
                    <CheckCircleIcon className="w-3.5 h-3.5" />
                    <span>
                      {t(lang, 'home.voice_confirmed')}: &ldquo;{vlog.transcript}&rdquo;
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {statementText && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-ink/50 flex items-end justify-center"
        >
          <div className="w-full max-w-md bg-paper border-t-4 border-bahi-red rounded-t-bahi p-4 space-y-3 pb-6">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold">{t(lang, 'common.whatsapp_preview')}</h3>
              <button
                type="button"
                onClick={() => setStatementText(null)}
                className="min-h-[44px] px-3 rounded-bahi border border-rule font-bold"
              >
                {t(lang, 'common.close')}
              </button>
            </div>
            <pre className="p-3 rounded-bahi bg-white border border-rule text-sm whitespace-pre-wrap font-sans">
              {statementText}
            </pre>
            <p className="text-xs text-ink/75">{t(lang, 'honest_limits.whatsapp')}</p>
            <a
              href={waHref}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full min-h-[56px] rounded-bahi bg-ok text-paper font-bold text-lg inline-flex items-center justify-center"
            >
              {t(lang, 'common.send')} (WhatsApp)
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
