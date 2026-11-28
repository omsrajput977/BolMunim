'use client';

import React, { useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import { getDb } from '@/db/schema';
import {
  computeCustomerFifoAgeing,
  computeTrustScore,
  getActiveLedgerEntries,
} from '@/domain/ledger';
import { buildCustomerStatementText } from '@/domain/khata';
import {
  formatLocalDate,
  formatLocalTime,
  formatPaise,
  formatPhoneGrouped,
} from '@/i18n/format';
import { SUPPORTED_LANGS, t } from '@/i18n';
import { TrustBadge } from '@/ui/TrustBadge';
import { CheckCircleIcon } from '@/ui/Icons';

export default function CustomerDetailPage() {
  const params = useParams<{ id: string }>();
  const db = getDb();

  const shops = useLiveQuery(() => db.shops.toArray(), [], []);
  const customer = useLiveQuery(() => db.customers.get(params.id), [params.id]);
  const entries = useLiveQuery(
    () => db.ledgerEntries.where('customerId').equals(params.id).toArray(),
    [params.id],
    []
  );
  const voiceLogs = useLiveQuery(() => db.voiceLogs.toArray(), [], []);

  const [statementText, setStatementText] = useState<string | null>(null);

  const shop = shops[0];
  const lang = shop?.language ?? 'hi';
  const nativeDigits = Boolean(shop?.settings.nativeDigits);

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

  const custLangName =
    SUPPORTED_LANGS.find((l) => l.code === customer.language)?.nativeName ??
    customer.language;

  const handleOpenStatement = () => {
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
            <span>Limit: {formatPaise(customer.creditLimitPaise, { lang, nativeDigits })}</span>
          )}
        </div>
        {customer.promiseToPay && (
          <div className="inline-block px-2.5 py-1 rounded-bahi bg-amber-50 border border-warn/40 text-warn text-sm font-bold">
            Promise: {customer.promiseToPay.date}
          </div>
        )}
        <div className="pt-2 border-t border-rule flex items-baseline justify-between">
          <span className="text-base text-ink/75">Balance</span>
          <span className="text-3xl font-bold tnum text-bad">
            {formatPaise(ageing.balancePaise, { lang, nativeDigits })}
          </span>
        </div>
        {ageing.oldestUnpaidDays > 0 && (
          <div className="text-sm text-ink/75">
            Oldest unpaid: {ageing.oldestUnpaidDays} days
          </div>
        )}
      </section>

      <div className="grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={handleOpenStatement}
          className="min-h-[56px] rounded-bahi bg-ink text-paper font-bold text-base"
        >
          Hisaab bhejo
        </button>
        <Link
          href="/vasooli"
          className="min-h-[56px] rounded-bahi border-2 border-ink bg-white text-ink font-bold text-base inline-flex items-center justify-center"
        >
          Yaad dilao
        </Link>
      </div>

      {/* Full dated ledger with Voice-confirmed badges & transcripts */}
      <section>
        <h3 className="text-[22px] font-bold mb-2">Ledger ({activeCustEntries.length})</h3>
        <div className="ruled-paper border-t border-rule">
          {activeCustEntries.map((e) => {
            const vlog = e.voiceLogId ? voiceLogById.get(e.voiceLogId) : undefined;
            return (
              <div key={e.id} className="ruled-row py-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-base">{e.type}</div>
                    <div className="text-xs text-ink/75">
                      {formatLocalDate(e.at, lang)} {formatLocalTime(e.at, lang)} ·{' '}
                      {e.mode ?? 'cash'}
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
