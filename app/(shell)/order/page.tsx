'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import { getDb } from '@/db/schema';
import { getPublicOrderPath } from '@/db/sync';
import type { CustomerOrder, CustomerOrderStatus, Lang } from '@/db/types';
import {
  assignCustomerOrderHelper,
  buildOrderBillText,
  computeRetentionNudges,
  confirmCustomerOrder,
  createCustomerOrder,
  setOrderLinePrice,
  settleCustomerOrderPayment,
  transitionCustomerOrderStatus,
} from '@/domain/order';
import { computeCustomerFifoAgeing, computeTrustScore } from '@/domain/ledger';
import { extractItemLines } from '@/nlu/ruleParser';
import { normalizeUtterance } from '@/nlu/normaliser';
import { resolveCustomer } from '@/nlu/resolver';
import { formatLocalTime, formatPaise } from '@/i18n/format';
import { t, loadAllLanguages } from '@/i18n';
import { useVoice } from '@/ui/VoiceContext';
import { AlertIcon } from '@/ui/Icons';

const STATUS_COLUMNS: CustomerOrderStatus[] = [
  'CONFIRMED',
  'PACKED',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'PAID',
];

export default function OrderPage() {
  const db = getDb();
  const { speakText } = useVoice();

  const shops = useLiveQuery(() => db.shops.toArray(), [], []);
  const orders = useLiveQuery(() => db.customerOrders.toArray(), [], []);
  const customers = useLiveQuery(() => db.customers.toArray(), [], []);
  const shopSlug = useLiveQuery(async () => (await db.shops.toArray())[0]?.slug, [], undefined);
  const [publicOrderPath, setPublicOrderPath] = useState('');
  // Reorder nudges are written in each customer's language; re-render once all are loaded.
  const [, setAllLangsReady] = useState(false);
  useEffect(() => {
    loadAllLanguages().then(() => setAllLangsReady(true)).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (shopSlug) getPublicOrderPath(db, shopSlug).then(setPublicOrderPath).catch(() => undefined);
  }, [db, shopSlug]);
  const items = useLiveQuery(() => db.items.toArray(), [], []);
  const helpers = useLiveQuery(() => db.helpers.toArray(), [], []);
  const entries = useLiveQuery(() => db.ledgerEntries.toArray(), [], []);
  const activeProfileMeta = useLiveQuery(() => db.appMeta.get('activeProfileId'), [], undefined);

  const [tab, setTab] = useState<'inbox' | 'delivery' | 'nudges'>('inbox');
  const [billPreview, setBillPreview] = useState<{
    order: CustomerOrder;
    text: string;
  } | null>(null);
  const [addNoteOpen, setAddNoteOpen] = useState(false);
  const [noteCustomer, setNoteCustomer] = useState('');
  const [noteTranscript, setNoteTranscript] = useState('');
  const [uploadingAudio, setUploadingAudio] = useState(false);
  const [priceEdit, setPriceEdit] = useState<{
    orderId: string;
    lineIdx: number;
    rawName: string;
    priceRupees: string;
  } | null>(null);
  const [settleModalOrder, setSettleModalOrder] = useState<CustomerOrder | null>(null);

  const shop = shops[0];
  const lang: Lang = shop?.language ?? 'hi';
  const nativeDigits = Boolean(shop?.settings.nativeDigits);
  const enteredBy =
    typeof activeProfileMeta?.value === 'string' ? activeProfileMeta.value : 'owner';

  const sortedOrders = [...orders].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
  const inboxOrders = sortedOrders.filter(
    (o) => o.status === 'NEW' || o.status === 'CONFIRMED'
  );
  const boardOrders = sortedOrders.filter((o) => o.status !== 'NEW' && o.status !== 'CANCELLED');

  const custById = new Map(customers.map((c) => [c.id, c]));

  const nudges = computeRetentionNudges(
    customers,
    items,
    entries,
    shop?.name ?? 'BolMunim',
    new Date(),
    { festivalDates: shop?.settings.festivalDates, lang }
  );

  const handleConfirmOrder = async (order: CustomerOrder) => {
    const confirmed = await confirmCustomerOrder(db, order.id, enteredBy);
    if (!confirmed) return;
    const text = buildOrderBillText({
      shopName: shop?.name ?? 'BolMunim',
      order: confirmed,
      upiId: shop?.upiId,
    });
    setBillPreview({ order: confirmed, text });
  };

  const handleAddVoiceNoteTranscript = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteTranscript.trim()) return;
    const { normalized } = normalizeUtterance(noteTranscript);
    const lines = extractItemLines(normalized);
    const custMatch = noteCustomer.trim()
      ? resolveCustomer(noteCustomer.trim(), customers)
      : null;

    await createCustomerOrder(db, {
      customerId: custMatch?.status === 'matched' ? custMatch.entity.id : undefined,
      customerNameRaw:
        custMatch?.status === 'matched'
          ? custMatch.entity.name
          : noteCustomer.trim() || 'Voice Note Customer',
      source: 'voice_note',
      transcript: noteTranscript.trim(),
      rawLines: lines,
      deliveryRequired: true,
      enteredBy,
    });
    setNoteTranscript('');
    setNoteCustomer('');
    setAddNoteOpen(false);
  };

  const handleUploadAudio = async (file: File) => {
    setUploadingAudio(true);
    try {
      const formData = new FormData();
      formData.append('audio', file);
      formData.append('lang', lang);
      const res = await fetch('/api/stt-file', { method: 'POST', body: formData });
      const json = (await res.json()) as {
        ok: boolean;
        data?: { transcript: string };
        error?: string;
      };
      if (json.ok && json.data?.transcript) {
        setNoteTranscript(json.data.transcript);
      } else {
        setNoteTranscript(t(lang, 'order.stt_failed'));
      }
    } catch {
      setNoteTranscript(t(lang, 'order.stt_offline'));
    } finally {
      setUploadingAudio(false);
    }
  };

  const sharePublicUrl =
    typeof window !== 'undefined' ? `${window.location.origin}${publicOrderPath}` : publicOrderPath;

  // wa.me wants country code + number. Prefer the saved customer's phone,
  // then the phone typed on the public order page; else let WhatsApp ask.
  const waNumberForOrder = (order: { customerId?: string; customerPhone?: string }) => {
    const saved = customers.find((c) => c.id === order.customerId)?.phone;
    const digits = (saved ?? order.customerPhone ?? '').replace(/\D/g, '');
    return digits.length >= 10 ? `91${digits.slice(-10)}` : '';
  };

  const shareWaHref = `https://wa.me/?text=${encodeURIComponent(
    `${shop?.name ?? 'BolMunim'} — ${t(lang, 'order.share_text')} ${sharePublicUrl}`
  )}`;

  // Check credit warning when settling an order on credit
  const settleCustomer = settleModalOrder?.customerId
    ? custById.get(settleModalOrder.customerId)
    : undefined;
  const settleWarning = settleCustomer
    ? (() => {
        const nowIso = new Date().toISOString();
        const overdueDays = shop?.settings.overdueAfterDays ?? 7;
        const ageing = computeCustomerFifoAgeing(entries, settleCustomer.id, nowIso, overdueDays);
        const trust = computeTrustScore(entries, settleCustomer.id, nowIso, overdueDays);
        if (
          trust.tier === 'red' ||
          (ageing.balancePaise > 0 && ageing.oldestUnpaidDays >= overdueDays)
        ) {
          return t(lang, 'replies.credit_warning', {
            name: settleCustomer.name,
            balance: Math.round(ageing.balancePaise / 100),
            days: ageing.oldestUnpaidDays,
          });
        }
        return null;
      })()
    : null;

  return (
    <div className="p-4 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[28px] font-bold">{t(lang, 'tabs.order')}</h2>
        <div className="flex items-center gap-2">
          <Link
            href="/shop/qr"
            className="min-h-[44px] px-3 rounded-bahi border border-ink font-bold text-sm inline-flex items-center"
          >
            {t(lang, 'order.qr_poster')}
          </Link>
          <button
            type="button"
            data-testid="add-voice-note-btn"
            onClick={() => setAddNoteOpen(true)}
            className="min-h-[44px] px-3 rounded-bahi bg-ink text-paper font-bold text-sm"
          >
            + {t(lang, 'order.voice_note')}
          </button>
        </div>
      </div>

      {/* Share public order link banner */}
      <div className="p-3 rounded-bahi border border-rule bg-white flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs text-ink/75">{t(lang, 'order.link_title')}</div>
          <Link
            href={publicOrderPath}
            data-testid="public-order-link"
            className="text-sm font-bold text-bahi-red underline truncate block"
          >
            /order/{shop?.slug}
          </Link>
        </div>
        <a
          href={shareWaHref}
          target="_blank"
          rel="noopener noreferrer"
          className="min-h-[44px] px-3 rounded-bahi bg-ok text-paper font-bold text-xs inline-flex items-center shrink-0"
        >
          {t(lang, 'order.share_whatsapp')}
        </a>
      </div>

      {/* Sub-tabs */}
      <div className="grid grid-cols-3 gap-2">
        <button
          type="button"
          data-testid="order-tab-inbox"
          onClick={() => setTab('inbox')}
          className={`min-h-[48px] rounded-bahi font-bold text-sm border ${
            tab === 'inbox' ? 'bg-ink text-paper border-ink' : 'bg-white border-rule'
          }`}
        >
          {t(lang, 'order.tab_inbox')} ({inboxOrders.length})
        </button>
        <button
          type="button"
          data-testid="order-tab-delivery"
          onClick={() => setTab('delivery')}
          className={`min-h-[48px] rounded-bahi font-bold text-sm border ${
            tab === 'delivery' ? 'bg-ink text-paper border-ink' : 'bg-white border-rule'
          }`}
        >
          {t(lang, 'order.tab_delivery')} ({boardOrders.length})
        </button>
        <button
          type="button"
          data-testid="order-tab-nudges"
          onClick={() => setTab('nudges')}
          className={`min-h-[48px] rounded-bahi font-bold text-sm border ${
            tab === 'nudges' ? 'bg-ink text-paper border-ink' : 'bg-white border-rule'
          }`}
        >
          {t(lang, 'order.tab_nudges')} ({nudges.reorderNudges.length})
        </button>
      </div>

      {/* TAB 1: INBOX */}
      {tab === 'inbox' && (
        <section className="space-y-3" data-testid="order-inbox-list">
          {inboxOrders.length === 0 ? (
            <p className="py-4 text-ink/75">{t(lang, 'order.inbox_empty')}</p>
          ) : (
            inboxOrders.map((order) => {
              const custLang = order.customerId
                ? custById.get(order.customerId)?.language ?? lang
                : lang;
              return (
                <div
                  key={order.id}
                  data-testid={`order-card-${order.customerNameRaw}`}
                  className="p-3.5 rounded-bahi border border-rule bg-white space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-bold text-lg">{order.customerNameRaw}</div>
                      <div className="text-xs text-ink/75 flex items-center gap-2">
                        <span>{formatLocalTime(order.createdAt, lang)}</span>
                        <span className="px-2 py-0.5 rounded-bahi bg-slate-100 border border-rule font-bold">
                          {t(lang, `order.source.${order.source}`)}
                        </span>
                        <span className="font-bold text-bahi-red">{order.status}</span>
                      </div>
                    </div>
                    <div className="text-xl font-bold tnum">
                      {formatPaise(order.totalPaise, { lang, nativeDigits })}
                    </div>
                  </div>

                  <div className="p-2.5 rounded-bahi bg-paper border border-rule flex items-center justify-between gap-2">
                    <p className="text-sm italic flex-1">&ldquo;{order.transcript}&rdquo;</p>
                    <button
                      type="button"
                      onClick={() => speakText(order.transcript, custLang)}
                      className="min-h-[40px] px-3 rounded-bahi border border-ink text-xs font-bold shrink-0"
                    >
                      {t(lang, 'common.play')}
                    </button>
                  </div>

                  {/* Line items */}
                  <div className="divide-y divide-rule text-sm">
                    {order.lines.map((line, lIdx) => (
                      <div
                        key={`${order.id}-line-${lIdx}`}
                        className="py-1.5 flex items-center justify-between gap-2"
                      >
                        <span>
                          {line.rawName} ({line.qty} {line.unit})
                        </span>
                        <div className="flex items-center gap-2">
                          {line.status === 'needs_price' ? (
                            <button
                              type="button"
                              onClick={() =>
                                setPriceEdit({
                                  orderId: order.id,
                                  lineIdx: lIdx,
                                  rawName: line.rawName,
                                  priceRupees: '',
                                })
                              }
                              className="px-2 py-1 rounded-bahi bg-amber-50 border border-warn text-warn text-xs font-bold"
                            >
                              {t(lang, 'order.set_rate')}
                            </button>
                          ) : line.status === 'out_of_stock' ? (
                            <span className="text-xs text-bad font-bold">{t(lang, 'order.out_of_stock')}</span>
                          ) : line.status === 'unknown_item' ? (
                            <span className="text-xs text-warn font-bold">{t(lang, 'order.unknown_item')}</span>
                          ) : null}
                          <span className="font-bold tnum">
                            {line.pricePaise
                              ? formatPaise(line.pricePaise, { lang, nativeDigits })
                              : '—'}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Actions */}
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    {order.status === 'NEW' ? (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            transitionCustomerOrderStatus(
                              db,
                              order.id,
                              'CANCELLED',
                              enteredBy
                            )
                          }
                          className="min-h-[48px] rounded-bahi border border-bad text-bad font-bold text-sm"
                        >
                          {t(lang, 'common.cancel')}
                        </button>
                        <button
                          type="button"
                          data-testid={`confirm-order-${order.customerNameRaw}`}
                          onClick={() => handleConfirmOrder(order)}
                          className="min-h-[48px] rounded-bahi bg-ok text-paper font-bold text-sm"
                        >
                          {t(lang, 'order.confirm_bill')}
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            setBillPreview({
                              order,
                              text: buildOrderBillText({
                                shopName: shop?.name ?? 'BolMunim',
                                order,
                                upiId: shop?.upiId,
                              }),
                            })
                          }
                          className="min-h-[48px] rounded-bahi border border-ink font-bold text-sm"
                        >
                          {t(lang, 'order.view_bill')}
                        </button>
                        <button
                          type="button"
                          data-testid={`pack-order-${order.customerNameRaw}`}
                          onClick={() =>
                            transitionCustomerOrderStatus(
                              db,
                              order.id,
                              'PACKED',
                              enteredBy
                            )
                          }
                          className="min-h-[48px] rounded-bahi bg-ink text-paper font-bold text-sm"
                        >
                          {t(lang, 'order.mark_packed')}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </section>
      )}

      {/* TAB 2: DELIVERY BOARD */}
      {tab === 'delivery' && (
        <section className="space-y-4" data-testid="delivery-board">
          {STATUS_COLUMNS.map((status) => {
            const colOrders = boardOrders.filter((o) => o.status === status);
            if (colOrders.length === 0) return null;
            return (
              <div key={status} className="space-y-2">
                <h3 className="text-lg font-bold text-bahi-red">
                  {t(lang, `order.status.${status}`)} ({colOrders.length})
                </h3>
                {colOrders.map((order) => (
                  <div
                    key={order.id}
                    data-testid={`board-order-${order.customerNameRaw}`}
                    className="p-3.5 rounded-bahi border border-rule bg-white space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-lg">{order.customerNameRaw}</span>
                      <span className="font-bold text-lg tnum">
                        {formatPaise(order.totalPaise, { lang, nativeDigits })}
                      </span>
                    </div>

                    {/* Assign helper */}
                    <div className="flex items-center gap-2 text-sm">
                      <span>{t(lang, 'order.helper')}:</span>
                      <select
                        value={order.assignedHelperId ?? ''}
                        onChange={(e) =>
                          assignCustomerOrderHelper(db, order.id, e.target.value)
                        }
                        className="min-h-[40px] px-2 rounded-bahi border border-rule bg-paper"
                      >
                        <option value="">{t(lang, 'order.unassigned')}</option>
                        {helpers.map((h) => (
                          <option key={h.id} value={h.id}>
                            {h.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex gap-2 flex-wrap">
                      {order.status === 'CONFIRMED' && (
                        <button
                          type="button"
                          onClick={() =>
                            transitionCustomerOrderStatus(db, order.id, 'PACKED', enteredBy)
                          }
                          className="min-h-[48px] px-3 rounded-bahi bg-ink text-paper font-bold text-sm"
                        >
                          {t(lang, 'order.action_packed')}
                        </button>
                      )}
                      {order.status === 'PACKED' && (
                        <button
                          type="button"
                          onClick={() =>
                            transitionCustomerOrderStatus(
                              db,
                              order.id,
                              'OUT_FOR_DELIVERY',
                              enteredBy
                            )
                          }
                          className="min-h-[48px] px-3 rounded-bahi bg-ink text-paper font-bold text-sm"
                        >
                          {t(lang, 'order.action_out')}
                        </button>
                      )}
                      {order.status === 'OUT_FOR_DELIVERY' && (
                        <button
                          type="button"
                          data-testid={`deliver-order-${order.customerNameRaw}`}
                          onClick={async () => {
                            const delivered = await transitionCustomerOrderStatus(
                              db,
                              order.id,
                              'DELIVERED',
                              enteredBy
                            );
                            if (delivered) setSettleModalOrder(delivered);
                          }}
                          className="min-h-[48px] px-3 rounded-bahi bg-ok text-paper font-bold text-sm"
                        >
                          {t(lang, 'order.action_delivered')}
                        </button>
                      )}
                      {order.status === 'DELIVERED' && order.paymentMode === 'pending' && (
                        <button
                          type="button"
                          data-testid={`settle-order-${order.customerNameRaw}`}
                          onClick={() => setSettleModalOrder(order)}
                          className="min-h-[48px] px-3 rounded-bahi bg-bahi-red text-paper font-bold text-sm"
                        >
                          {t(lang, 'order.settle_question')}
                        </button>
                      )}
                      {order.paymentMode !== 'pending' && (
                        <span className="text-sm font-bold text-ok">
                          {t(lang, 'order.settled', { mode: t(lang, `common.${order.paymentMode}`) })}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            );
          })}
        </section>
      )}

      {/* TAB 3: RETENTION & FESTIVAL NUDGES (O10) */}
      {tab === 'nudges' && (
        <section className="space-y-4">
          <div className="space-y-2">
            <h3 className="text-[22px] font-bold">{t(lang, 'order.reorder_nudges')}</h3>
            {nudges.reorderNudges.length === 0 ? (
              <p className="text-ink/75 text-sm">{t(lang, 'order.no_nudges')}</p>
            ) : (
              nudges.reorderNudges.map((n, idx) => (
                <div
                  key={`${n.customer.id}-${n.item.id}-${idx}`}
                  className="p-3 rounded-bahi border border-rule bg-white space-y-2"
                >
                  <div className="flex justify-between font-bold">
                    <span>
                      {n.customer.name} · {n.item.name}
                    </span>
                    <span className="text-sm text-ink/75">
                      {t(lang, 'order.nudge_gap', { days: n.daysSinceLast, avg: n.typicalGapDays })}
                    </span>
                  </div>
                  <p className="text-sm bg-paper p-2 rounded-bahi border border-rule">
                    {n.messageText}
                  </p>
                  <a
                    href={`https://wa.me/${
                      n.customer.phone ? `91${n.customer.phone.slice(-10)}` : ''
                    }?text=${encodeURIComponent(n.messageText)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[44px] px-3 rounded-bahi bg-ok text-paper font-bold text-sm inline-flex items-center"
                  >
                    {t(lang, 'common.whatsapp_preview')}
                  </a>
                </div>
              ))
            )}
          </div>

          <div className="space-y-2">
            <h3 className="text-[22px] font-bold">{t(lang, 'order.festival_messages')}</h3>
            {nudges.festivalNudges.length === 0 && (
              <p className="text-ink/75 text-sm">{t(lang, 'festival.none_upcoming')}</p>
            )}
            {nudges.festivalNudges.map((f) => (
              <div
                key={f.id}
                className="p-3 rounded-bahi border border-rule bg-white space-y-1.5"
              >
                <div className="font-bold">
                  {f.name} · {t(lang, 'festival.in_days', { days: f.daysLeft })}
                </div>
                <p className="text-sm">{f.text}</p>
                {!f.confirmed && (
                  <p className="text-xs text-warn">{t(lang, 'order.festival_check_date')}</p>
                )}
                <a
                  href={`https://wa.me/?text=${encodeURIComponent(f.text)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[44px] items-center px-3 rounded-bahi bg-ok text-paper font-bold text-sm"
                >
                  {t(lang, 'common.whatsapp_preview')}
                </a>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Bill WhatsApp Preview Modal */}
      {billPreview && (
        <div
          role="dialog"
          aria-modal="true"
          data-testid="order-bill-preview"
          className="fixed inset-0 z-50 bg-ink/50 flex items-end justify-center"
        >
          <div className="w-full max-w-md bg-paper border-t-4 border-bahi-red rounded-t-bahi p-4 space-y-3 pb-6">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold">{t(lang, 'common.whatsapp_preview')}</h3>
              <button
                type="button"
                data-testid="close-bill-preview"
                onClick={() => setBillPreview(null)}
                className="min-h-[44px] px-3 rounded-bahi border border-rule font-bold"
              >
                {t(lang, 'common.close')}
              </button>
            </div>
            <pre className="p-3 rounded-bahi bg-white border border-rule text-sm whitespace-pre-wrap font-sans">
              {billPreview.text}
            </pre>
            <a
              href={`https://wa.me/${waNumberForOrder(billPreview.order)}?text=${encodeURIComponent(billPreview.text)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full min-h-[56px] rounded-bahi bg-ok text-paper font-bold text-lg inline-flex items-center justify-center"
            >
              {t(lang, 'common.send')} (WhatsApp)
            </a>
          </div>
        </div>
      )}

      {/* Add Voice Note Modal */}
      {addNoteOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-ink/50 flex items-end justify-center"
        >
          <form
            onSubmit={handleAddVoiceNoteTranscript}
            className="w-full max-w-md bg-paper border-t-4 border-bahi-red rounded-t-bahi p-4 space-y-3 pb-6"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold">{t(lang, 'order.add_voice_note')}</h3>
              <button
                type="button"
                onClick={() => setAddNoteOpen(false)}
                className="min-h-[44px] px-3 rounded-bahi border border-rule font-bold"
              >
                {t(lang, 'common.close')}
              </button>
            </div>
            <label className="block">
              <span className="text-sm font-bold">{t(lang, 'order.upload_audio')}</span>
              <input
                type="file"
                accept="audio/*"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleUploadAudio(file);
                }}
                className="block w-full text-sm mt-1"
              />
              {uploadingAudio && <span className="text-xs text-warn">{t(lang, 'order.transcribing')}</span>}
            </label>
            <input
              type="text"
              value={noteCustomer}
              onChange={(e) => setNoteCustomer(e.target.value)}
              placeholder={t(lang, 'order.customer_name_placeholder')}
              className="w-full min-h-[48px] px-3 rounded-bahi border border-rule bg-white"
            />
            <textarea
              rows={3}
              value={noteTranscript}
              onChange={(e) => setNoteTranscript(e.target.value)}
              placeholder="2 kilo chawal aur ek Surf Excel bhej do"
              className="w-full p-3 rounded-bahi border border-rule bg-white text-base"
            />
            <button
              type="submit"
              className="w-full min-h-[56px] rounded-bahi bg-ink text-paper font-bold"
            >
              {t(lang, 'order.parse_note')}
            </button>
          </form>
        </div>
      )}

      {/* Set missing item price modal */}
      {priceEdit && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-ink/50 flex items-end justify-center"
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const rupees = Number(priceEdit.priceRupees);
              if (rupees > 0) {
                await setOrderLinePrice(
                  db,
                  priceEdit.orderId,
                  priceEdit.lineIdx,
                  Math.round(rupees * 100)
                );
              }
              setPriceEdit(null);
            }}
            className="w-full max-w-md bg-paper border-t-4 border-marigold rounded-t-bahi p-4 space-y-3 pb-6"
          >
            <h3 className="text-lg font-bold">{t(lang, 'order.rate_question', { item: priceEdit.rawName })}</h3>
            <input
              type="number"
              value={priceEdit.priceRupees}
              onChange={(e) =>
                setPriceEdit({ ...priceEdit, priceRupees: e.target.value })
              }
              className="w-full min-h-[56px] px-3 rounded-bahi border-2 border-ink bg-white text-xl"
              autoFocus
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setPriceEdit(null)}
                className="min-h-[52px] rounded-bahi border border-rule font-bold"
              >
                {t(lang, 'common.cancel')}
              </button>
              <button
                type="submit"
                className="min-h-[52px] rounded-bahi bg-ink text-paper font-bold"
              >
                {t(lang, 'common.save')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* O8: Delivered -> Paisa mila ya udhaar? */}
      {settleModalOrder && (
        <div
          role="dialog"
          aria-modal="true"
          data-testid="order-settle-modal"
          className="fixed inset-0 z-50 bg-ink/50 flex items-end justify-center"
        >
          <div className="w-full max-w-md bg-paper border-t-4 border-bahi-red rounded-t-bahi p-4 space-y-3 pb-6">
            <h3 className="text-[22px] font-bold">{t(lang, 'order.settle_question')}</h3>
            <div className="text-2xl font-bold tnum">
              {settleModalOrder.customerNameRaw} ·{' '}
              {formatPaise(settleModalOrder.totalPaise, { lang, nativeDigits })}
            </div>
            {settleWarning && (
              <div className="p-2.5 rounded-bahi bg-red-50 border border-bad text-bad text-sm font-bold flex items-start gap-1.5">
                <AlertIcon className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{settleWarning}</span>
              </div>
            )}
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                data-testid="settle-cash-btn"
                onClick={async () => {
                  await settleCustomerOrderPayment(db, {
                    orderId: settleModalOrder.id,
                    paymentMode: 'cash',
                    enteredBy,
                  });
                  setSettleModalOrder(null);
                }}
                className="min-h-[60px] rounded-bahi bg-ok text-paper font-bold"
              >
                {t(lang, 'common.cash')}
              </button>
              <button
                type="button"
                data-testid="settle-upi-btn"
                onClick={async () => {
                  await settleCustomerOrderPayment(db, {
                    orderId: settleModalOrder.id,
                    paymentMode: 'upi',
                    enteredBy,
                  });
                  setSettleModalOrder(null);
                }}
                className="min-h-[60px] rounded-bahi bg-ink text-paper font-bold"
              >
                {t(lang, 'common.upi')}
              </button>
              <button
                type="button"
                data-testid="settle-credit-btn"
                onClick={async () => {
                  await settleCustomerOrderPayment(db, {
                    orderId: settleModalOrder.id,
                    paymentMode: 'credit',
                    enteredBy,
                  });
                  setSettleModalOrder(null);
                }}
                className="min-h-[60px] rounded-bahi bg-bad text-paper font-bold"
              >
                {t(lang, 'common.credit')}
              </button>
            </div>
            <button
              type="button"
              onClick={() => setSettleModalOrder(null)}
              className="w-full min-h-[48px] rounded-bahi border border-rule font-bold"
            >
              {t(lang, 'common.close')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
