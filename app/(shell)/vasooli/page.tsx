'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import { getDb } from '@/db/schema';
import type { Lang, Reminder } from '@/db/types';
import {
  computeVasooliMetrics,
  generateReminderDrafts,
  isQuietHours,
  setCustomerReminderOptOut,
  updateReminderStatus,
} from '@/domain/vasooli';
import { formatLocalDate, formatPaise } from '@/i18n/format';
import { SUPPORTED_LANGS, t } from '@/i18n';
import { TrustBadge } from '@/ui/TrustBadge';
import { useVoice } from '@/ui/VoiceContext';
import { AlertIcon } from '@/ui/Icons';

export default function VasooliPage() {
  const db = getDb();
  const { speakText } = useVoice();

  const shops = useLiveQuery(() => db.shops.toArray(), [], []);
  const customers = useLiveQuery(() => db.customers.toArray(), [], []);
  const entries = useLiveQuery(() => db.ledgerEntries.toArray(), [], []);
  const reminders = useLiveQuery(() => db.reminders.toArray(), [], []);

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const shop = shops[0];
  const lang: Lang = shop?.language ?? 'hi';
  const nativeDigits = Boolean(shop?.settings.nativeDigits);
  const overdueAfterDays = shop?.settings.overdueAfterDays ?? 7;

  const now = new Date();
  const metrics = computeVasooliMetrics(customers, entries, now, overdueAfterDays);
  const custById = new Map(customers.map((c) => [c.id, c]));

  const draftReminders = reminders
    .filter((r) => r.status === 'DRAFT')
    .sort((a, b) => b.amountPaise - a.amountPaise);
  const sentReminders = reminders
    .filter((r) => r.status === 'SENT_MARKED')
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const quietNow = shop ? isQuietHours(now, shop.settings.reminderQuietHours) : false;

  const handleGenerateReminders = async (minDays?: number, specificCustomerId?: string) => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await generateReminderDrafts(db, {
        minDays,
        specificCustomerId,
        nowDate: new Date(),
      });
      if (res.drafts.length === 0) {
        setNotice(t(lang, 'vasooli.none_eligible'));
      } else if (res.quietHoursActive) {
        setNotice(
          t(lang, 'vasooli.queued_quiet', {
            count: res.drafts.length,
            from: shop?.settings.reminderQuietHours.from ?? '21:00',
            to: shop?.settings.reminderQuietHours.to ?? '08:00',
          })
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSendWhatsApp = async (rem: Reminder) => {
    const cust = custById.get(rem.customerId);
    const digits = cust?.phone?.replace(/\D/g, '').slice(-10) ?? '';
    const waUrl = `https://wa.me/${digits ? `91${digits}` : ''}?text=${encodeURIComponent(rem.text)}`;
    // Open WhatsApp synchronously inside the tap: browsers (Safari above all)
    // block window.open once an await has run, losing the user activation.
    if (typeof window !== 'undefined') {
      window.open(waUrl, '_blank', 'noopener,noreferrer');
    }
    await updateReminderStatus(db, rem.id, 'SENT_MARKED');
  };

  const optedOutCustomers = customers.filter((c) => c.remindersOptOut);

  return (
    <div className="p-4 space-y-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[28px] font-bold">{t(lang, 'tabs.vasooli')}</h2>
        <button
          type="button"
          data-testid="generate-7day-reminders-btn"
          disabled={busy}
          onClick={() => handleGenerateReminders(overdueAfterDays)}
          className="min-h-[48px] px-3 rounded-bahi bg-ink text-paper text-sm font-bold"
        >
          {t(lang, 'vasooli.remind_overdue', { days: overdueAfterDays })}
        </button>
      </div>

      {/* V1: Dashboard metric cards */}
      <section className="grid grid-cols-2 gap-2.5" data-testid="vasooli-metrics">
        <div className="p-3 rounded-bahi border border-rule bg-white">
          <div className="text-xs text-ink/75">{t(lang, 'vasooli.total_receivable')}</div>
          <div className="text-2xl font-bold tnum mt-0.5">
            {formatPaise(metrics.totalReceivablePaise, { lang, nativeDigits })}
          </div>
        </div>
        <div className="p-3 rounded-bahi border border-rule bg-white">
          <div className="text-xs text-ink/75">{t(lang, 'vasooli.overdue_days', { days: overdueAfterDays })}</div>
          <div className="text-2xl font-bold tnum text-bad mt-0.5">
            {formatPaise(metrics.overduePaise, { lang, nativeDigits })}
          </div>
        </div>
        <div className="p-3 rounded-bahi border border-rule bg-white">
          <div className="text-xs text-ink/75">{t(lang, 'vasooli.promised_week')}</div>
          <div className="text-2xl font-bold tnum text-warn mt-0.5">
            {formatPaise(metrics.promisedThisWeekPaise, { lang, nativeDigits })}
          </div>
        </div>
        <div className="p-3 rounded-bahi border border-rule bg-white">
          <div className="text-xs text-ink/75">{t(lang, 'vasooli.recovered_month')}</div>
          <div className="text-2xl font-bold tnum text-ok mt-0.5">
            {formatPaise(metrics.recoveredThisMonthPaise, { lang, nativeDigits })}
          </div>
        </div>
      </section>

      {notice && (
        <div
          data-testid="vasooli-notice"
          className="p-3 rounded-bahi bg-amber-50 border border-warn/40 text-warn text-sm font-bold"
        >
          {notice}
        </div>
      )}

      {/* V3: Reminder Preview */}
      {draftReminders.length > 0 && (
        <section
          data-testid="reminder-preview-section"
          className="p-3.5 rounded-bahi border-2 border-bahi-red bg-white space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[22px] font-bold text-bahi-red">
              {t(lang, 'common.whatsapp_preview')} ({draftReminders.length})
            </h3>
          </div>
          {quietNow && (
            <div className="p-2.5 rounded-bahi bg-amber-50 border border-warn text-warn text-xs font-bold">
              {t(lang, 'vasooli.quiet_now', {
                from: shop?.settings.reminderQuietHours.from ?? '21:00',
                to: shop?.settings.reminderQuietHours.to ?? '08:00',
              })}
            </div>
          )}
          <p className="text-xs text-ink/75">{t(lang, 'honest_limits.whatsapp')}</p>

          <div className="space-y-3">
            {draftReminders.map((rem) => {
              const cust = custById.get(rem.customerId);
              const custLangName =
                SUPPORTED_LANGS.find((l) => l.code === rem.language)?.nativeName ??
                rem.language;
              const digits = cust?.phone?.replace(/\D/g, '').slice(-10) ?? '';
              const waHref = `https://wa.me/${digits ? `91${digits}` : ''}?text=${encodeURIComponent(rem.text)}`;

              return (
                <div
                  key={rem.id}
                  data-testid={`reminder-card-${cust?.name ?? rem.customerId}`}
                  className="p-3 rounded-bahi border border-rule bg-paper space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-bold text-lg">{cust?.name ?? 'Customer'}</div>
                    <div className="text-sm font-bold text-ink/75">
                      {custLangName} · Tone {rem.tone}
                    </div>
                  </div>
                  <p className="text-base whitespace-pre-wrap bg-white p-2.5 rounded-bahi border border-rule">
                    {rem.text}
                  </p>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      data-testid={`reminder-play-${cust?.name ?? rem.customerId}`}
                      onClick={() => speakText(rem.text, rem.language)}
                      className="min-h-[48px] rounded-bahi border border-ink font-bold text-sm"
                    >
                      {t(lang, 'common.play')}
                    </button>
                    <button
                      type="button"
                      data-testid={`reminder-skip-${cust?.name ?? rem.customerId}`}
                      onClick={() => updateReminderStatus(db, rem.id, 'SKIPPED')}
                      className="min-h-[48px] rounded-bahi border border-rule font-bold text-sm"
                    >
                      {t(lang, 'common.skip')}
                    </button>
                    <a
                      href={waHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid={`reminder-send-${cust?.name ?? rem.customerId}`}
                      onClick={(e) => {
                        e.preventDefault();
                        handleSendWhatsApp(rem);
                      }}
                      className="min-h-[48px] rounded-bahi bg-ok text-paper font-bold text-sm inline-flex items-center justify-center"
                    >
                      {t(lang, 'common.send')}
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* V1: Top 5 overdue customers */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-[22px] font-bold">{t(lang, 'vasooli.top_overdue')}</h3>
          <button
            type="button"
            onClick={() => handleGenerateReminders(0)}
            className="text-sm underline font-bold text-bahi-red min-h-[44px]"
          >
            {t(lang, 'vasooli.remind_all')}
          </button>
        </div>

        {metrics.topOverdue.length === 0 ? (
          <p className="text-ink/75 py-2">{t(lang, 'vasooli.no_overdue')}</p>
        ) : (
          <div className="space-y-2">
            {metrics.topOverdue.map((row) => (
              <div
                key={row.customer.id}
                className={`p-3 rounded-bahi border bg-white space-y-2 ${
                  row.promiseBroken ? 'border-2 border-bad' : 'border-rule'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <Link
                    href={`/customers/${row.customer.id}`}
                    className="font-bold text-lg underline-offset-2 hover:underline"
                  >
                    {row.customer.name}
                  </Link>
                  <span className="text-xl font-bold tnum text-bad">
                    {formatPaise(row.balancePaise, { lang, nativeDigits })}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <TrustBadge tier={row.trust.tier} lang={lang} score={row.trust.score} />
                    <span className="text-sm text-ink/75">{row.oldestUnpaidDays}d ago</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleGenerateReminders(undefined, row.customer.id)}
                    className="min-h-[44px] px-3 rounded-bahi border border-ink text-sm font-bold"
                  >
                    {t(lang, 'vasooli.remind_one')}
                  </button>
                </div>
                {row.promiseBroken && row.customer.promiseToPay && (
                  <div className="flex items-center gap-1.5 text-sm font-bold text-bad">
                    <AlertIcon className="w-4 h-4 shrink-0" />
                    <span>
                      Promise overdue (promised {row.customer.promiseToPay.date})
                    </span>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* V6: Promised customers */}
      {metrics.promisedCustomers.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-[22px] font-bold">{t(lang, 'vasooli.promised_title')}</h3>
          <div className="space-y-2">
            {metrics.promisedCustomers.map((row) => (
              <div
                key={row.customer.id}
                className={`p-3 rounded-bahi border bg-white flex items-center justify-between gap-2 ${
                  row.promiseBroken ? 'border-bad bg-red-50/40' : 'border-rule'
                }`}
              >
                <div>
                  <div className="font-bold text-base">{row.customer.name}</div>
                  <div
                    className={`text-sm font-bold ${
                      row.promiseBroken ? 'text-bad' : 'text-warn'
                    }`}
                  >
                    {t(lang, 'vasooli.promise_chip', { date: row.customer.promiseToPay?.date ?? '' })}
                  </div>
                </div>
                <div className="text-lg font-bold tnum">
                  {formatPaise(row.balancePaise, { lang, nativeDigits })}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* V5: Opted-out customers */}
      {optedOutCustomers.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-[22px] font-bold">{t(lang, 'vasooli.reminders_stopped')}</h3>
          <div className="space-y-2">
            {optedOutCustomers.map((c) => (
              <div
                key={c.id}
                className="p-3 rounded-bahi border border-rule bg-white flex items-center justify-between gap-2"
              >
                <span className="font-bold">{c.name}</span>
                <button
                  type="button"
                  onClick={() => setCustomerReminderOptOut(db, c.id, false)}
                  className="min-h-[44px] px-3 rounded-bahi border border-ink text-sm font-bold"
                >
                  {t(lang, 'vasooli.re_enable')}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Sent history */}
      {sentReminders.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-[22px] font-bold">Sent reminders ({sentReminders.length})</h3>
          <div className="divide-y divide-rule border-t border-rule">
            {sentReminders.slice(0, 10).map((r) => (
              <div key={r.id} className="py-2 flex items-center justify-between text-sm">
                <span>
                  {custById.get(r.customerId)?.name} · {formatLocalDate(r.createdAt, lang)}
                </span>
                <span className="font-bold tnum">
                  {formatPaise(r.amountPaise, { lang, nativeDigits })}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
