'use client';

import React, { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { getDb } from '@/db/schema';
import type { Item, Lang, Supplier, SupplierOrder } from '@/db/types';
import {
  buildSupplierOrderText,
  commitSupplierPayment,
  compareSupplierPrices,
  computeItemStockStatuses,
  getDeadStockItems,
  getExpiringBatches,
  getWeeklyMissedDemandRanking,
  markSupplierOrderSent,
  receiveSupplierDelivery,
  reorderAllLowStock,
} from '@/domain/stock';
import { getSupplierPayablePaise } from '@/domain/ledger';
import { formatLocalDate, formatPaise } from '@/i18n/format';
import { t } from '@/i18n';
import { entrySubtitle } from '@/i18n/labels';

type StockTab = 'low' | 'expiry' | 'dead' | 'demand' | 'suppliers';

export default function StockPage() {
  const db = getDb();

  const shops = useLiveQuery(() => db.shops.toArray(), [], []);
  const items = useLiveQuery(() => db.items.toArray(), [], []);
  const movements = useLiveQuery(() => db.stockMovements.toArray(), [], []);
  const batches = useLiveQuery(() => db.stockBatches.toArray(), [], []);
  const missedDemands = useLiveQuery(() => db.missedDemands.toArray(), [], []);
  const suppliers = useLiveQuery(() => db.suppliers.toArray(), [], []);
  const quotes = useLiveQuery(() => db.supplierQuotes.toArray(), [], []);
  const schemes = useLiveQuery(() => db.schemes.toArray(), [], []);
  const supplierOrders = useLiveQuery(() => db.supplierOrders.toArray(), [], []);
  const entries = useLiveQuery(() => db.ledgerEntries.toArray(), [], []);
  const activeProfileMeta = useLiveQuery(() => db.appMeta.get('activeProfileId'), [], undefined);

  const [tab, setTab] = useState<StockTab>('low');
  const [search, setSearch] = useState('');
  const [selectedItem, setSelectedItem] = useState<Item | null>(null);
  const [selectedSupplier, setSelectedSupplier] = useState<Supplier | null>(null);
  const [orderPreview, setOrderPreview] = useState<{
    order: SupplierOrder;
    supplier: Supplier;
    text: string;
  } | null>(null);
  const [receiveModal, setReceiveModal] = useState<{
    order: SupplierOrder;
    qtys: Record<string, string>;
  } | null>(null);
  const [mismatchNotice, setMismatchNotice] = useState<string | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMode, setPayMode] = useState<'cash' | 'upi'>('cash');

  const shop = shops[0];
  const lang: Lang = shop?.language ?? 'hi';
  const nativeDigits = Boolean(shop?.settings.nativeDigits);
  const enteredBy =
    typeof activeProfileMeta?.value === 'string' ? activeProfileMeta.value : 'owner';

  const now = new Date();
  const statuses = computeItemStockStatuses(items, movements, now);
  const filteredStatuses = statuses.filter((s) =>
    search.trim() ? s.item.name.toLowerCase().includes(search.toLowerCase()) : true
  );
  const lowItems = filteredStatuses.filter((s) => s.isLow);
  const otherItems = filteredStatuses.filter((s) => !s.isLow);

  const expiring = getExpiringBatches(batches, items, now, 14);
  const deadStock = getDeadStockItems(items, movements, now, 30);
  const missedRanking = getWeeklyMissedDemandRanking(missedDemands, now);

  const itemsById = new Map(items.map((it) => [it.id, it]));
  const suppliersById = new Map(suppliers.map((s) => [s.id, s]));

  const handleReorderAll = async () => {
    const created = await reorderAllLowStock(db, new Date());
    if (created[0]) {
      const sup = suppliersById.get(created[0].supplierId);
      if (sup) {
        setOrderPreview({
          order: created[0],
          supplier: sup,
          text: buildSupplierOrderText({
            shopName: shop?.name ?? 'BolMunim',
            supplier: sup,
            order: created[0],
            itemsById,
          }),
        });
      }
    }
    setTab('suppliers');
  };

  const handleConfirmReceive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!receiveModal) return;
    const lines = receiveModal.order.lines
      .map((l) => {
        const item = itemsById.get(l.itemId);
        const qty = Number(receiveModal.qtys[l.itemId] ?? l.qty);
        return item && qty > 0 ? { item, qty, unit: l.unit } : null;
      })
      .filter((x): x is { item: Item; qty: number; unit: typeof receiveModal.order.lines[0]['unit'] } => x !== null);

    const res = await receiveSupplierDelivery(db, {
      supplierId: receiveModal.order.supplierId,
      lines,
      enteredBy,
    });
    if (res.mismatches.length > 0) {
      const m = res.mismatches[0];
      setMismatchNotice(
        t(lang, 'stock.mismatch', {
          item: m.itemName,
          ordered: m.ordered,
          received: m.received,
          short: m.ordered - m.received,
        })
      );
    } else {
      setMismatchNotice(null);
    }
    setReceiveModal(null);
  };

  return (
    <div className="p-4 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[28px] font-bold">{t(lang, 'tabs.stock')}</h2>
        <button
          type="button"
          data-testid="reorder-all-btn"
          onClick={handleReorderAll}
          className="min-h-[48px] px-3 rounded-bahi bg-ink text-paper font-bold text-sm"
        >
          {t(lang, 'stock.reorder_all')}
        </button>
      </div>

      {/* Sub-tabs (S13) */}
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {(
          [
            ['low', `${t(lang, 'stock.tab_low')} (${lowItems.length})`],
            ['expiry', `${t(lang, 'stock.tab_expiry')} (${expiring.length})`],
            ['dead', `${t(lang, 'stock.tab_dead')} (${deadStock.length})`],
            ['demand', `${t(lang, 'stock.tab_demand')} (${missedRanking.length})`],
            ['suppliers', `${t(lang, 'stock.tab_suppliers')} (${suppliers.length})`],
          ] as [StockTab, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            data-testid={`stock-tab-${key}`}
            onClick={() => setTab(key)}
            className={`min-h-[44px] px-3 rounded-bahi border font-bold text-sm shrink-0 ${
              tab === key ? 'bg-ink text-paper border-ink' : 'bg-white border-rule'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {mismatchNotice && (
        <div
          data-testid="delivery-mismatch-notice"
          className="p-3 rounded-bahi bg-amber-50 border border-warn text-warn font-bold text-sm"
        >
          {mismatchNotice}
        </div>
      )}

      {/* Tab 1: Kam hai + All items */}
      {tab === 'low' && (
        <section className="space-y-3">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t(lang, 'stock.search')}
            className="w-full min-h-[48px] px-3 rounded-bahi border border-rule bg-white"
          />

          {lowItems.length > 0 && (
            <div className="space-y-2" data-testid="low-stock-list">
              <h3 className="text-lg font-bold text-bad">
                {t(lang, 'stock.tab_low')} ({lowItems.length})
              </h3>
              {lowItems.map((s) => (
                <button
                  key={s.item.id}
                  type="button"
                  data-testid={`stock-item-${s.item.name}`}
                  onClick={() => setSelectedItem(s.item)}
                  className="w-full text-left p-3 rounded-bahi border-2 border-warn bg-amber-50/40 flex items-center justify-between gap-2"
                >
                  <div>
                    <div className="font-bold text-lg">{s.item.name}</div>
                    <div className="text-xs text-ink/75">
                      {t(lang, 'stock.min_level', { qty: s.threshold ?? '-', unit: s.item.unit })}
                    </div>
                  </div>
                  <div className="text-xl font-bold tnum text-bad">
                    {s.stock === null
                      ? t(lang, 'common.unknown_stock')
                      : `${s.stock} ${s.item.unit}`}
                  </div>
                </button>
              ))}
            </div>
          )}

          <div className="space-y-2">
            <h3 className="text-lg font-bold">
              {t(lang, 'stock.all_stock')} ({otherItems.length})
            </h3>
            <div className="ruled-paper border-t border-rule">
              {otherItems.map((s) => (
                <button
                  key={s.item.id}
                  type="button"
                  data-testid={`stock-item-${s.item.name}`}
                  onClick={() => setSelectedItem(s.item)}
                  className="w-full text-left ruled-row py-2.5 px-1 flex items-center justify-between gap-2"
                >
                  <div>
                    <div className="font-bold">{s.item.name}</div>
                    <div className="text-xs text-ink/75">
                      {s.item.sellingPaise
                        ? formatPaise(s.item.sellingPaise, { lang, nativeDigits })
                        : t(lang, 'stock.no_rate')}
                    </div>
                  </div>
                  <div className="font-bold tnum">
                    {s.stock === null
                      ? t(lang, 'common.unknown_stock')
                      : `${s.stock} ${s.item.unit}`}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Tab 2: Expiry */}
      {tab === 'expiry' && (
        <section className="space-y-2.5" data-testid="expiry-list">
          {expiring.length === 0 ? (
            <p className="text-ink/75">{t(lang, 'stock.no_expiry')}</p>
          ) : (
            expiring.map(({ batch, item, daysLeft }) => (
              <div
                key={batch.id}
                className={`p-3 rounded-bahi border bg-white flex items-center justify-between ${
                  daysLeft <= 2 ? 'border-2 border-bad' : 'border-rule'
                }`}
              >
                <div>
                  <div className="font-bold text-lg">{item.name}</div>
                  <div className="text-sm text-ink/75">
                    {batch.qty} {item.unit} · {formatLocalDate(batch.expiryDate, lang)}
                  </div>
                </div>
                <span
                  className={`font-bold text-base ${
                    daysLeft <= 2 ? 'text-bad' : 'text-warn'
                  }`}
                >
                  {daysLeft <= 0
                    ? t(lang, 'stock.expired')
                    : t(lang, 'stock.days_left', { days: daysLeft })}
                </span>
              </div>
            ))
          )}
        </section>
      )}

      {/* Tab 3: Nahi bik raha (Dead stock) */}
      {tab === 'dead' && (
        <section className="space-y-2.5" data-testid="dead-stock-list">
          {deadStock.length === 0 ? (
            <p className="text-ink/75">{t(lang, 'stock.no_dead')}</p>
          ) : (
            deadStock.map((d) => (
              <div
                key={d.item.id}
                className="p-3 rounded-bahi border border-rule bg-white flex items-center justify-between"
              >
                <div>
                  <div className="font-bold text-lg">{d.item.name}</div>
                  <div className="text-sm text-ink/75">
                    {d.stock} {d.item.unit} ·{' '}
                    {t(lang, 'stock.no_sale_days', { days: d.daysSinceLastSale })}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-xs text-ink/70">{t(lang, 'stock.locked_cash')}</div>
                  <div className="font-bold text-lg tnum text-warn">
                    {formatPaise(d.lockedValuePaise, { lang, nativeDigits })}
                  </div>
                </div>
              </div>
            ))
          )}
        </section>
      )}

      {/* Tab 4: Maang (Missed demand) */}
      {tab === 'demand' && (
        <section className="space-y-2.5" data-testid="missed-demand-list">
          {missedRanking.length === 0 ? (
            <p className="text-ink/75">{t(lang, 'stock.no_demand')}</p>
          ) : (
            missedRanking.map((m) => (
              <div
                key={m.name}
                className="p-3 rounded-bahi border border-rule bg-white flex items-center justify-between gap-2"
              >
                <div>
                  <div className="font-bold text-lg">{m.name}</div>
                  <div className="text-sm text-ink/75">{t(lang, 'stock.asked_times', { count: m.count })}</div>
                </div>
                {m.suggestStocking && (
                  <span className="px-2.5 py-1 rounded-bahi bg-amber-50 border border-warn text-warn text-xs font-bold">
                    {t(lang, 'stock.should_stock')}
                  </span>
                )}
              </div>
            ))
          )}
        </section>
      )}

      {/* Tab 5: Suppliers & Open Orders */}
      {tab === 'suppliers' && (
        <section className="space-y-4" data-testid="suppliers-section">
          <div className="space-y-2">
            <h3 className="text-[22px] font-bold">Supplier orders ({supplierOrders.length})</h3>
            {supplierOrders
              .slice()
              .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
              .map((ord) => {
                const sup = suppliersById.get(ord.supplierId);
                return (
                  <div
                    key={ord.id}
                    data-testid={`supplier-order-${sup?.name ?? ord.supplierId}`}
                    className="p-3 rounded-bahi border border-rule bg-white space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-lg">{sup?.name ?? 'Supplier'}</span>
                      <span className="text-xs font-bold px-2 py-0.5 rounded-bahi bg-slate-100 border border-rule">
                        {t(lang, `stock.order_status.${ord.status}`)}
                      </span>
                    </div>
                    <div className="text-sm">
                      {ord.lines
                        .map((l) => `${itemsById.get(l.itemId)?.name ?? l.itemId}: ${l.qty} ${l.unit}`)
                        .join(', ')}
                    </div>
                    <div className="flex gap-2">
                      {ord.status === 'DRAFT' && sup && (
                        <button
                          type="button"
                          onClick={() =>
                            setOrderPreview({
                              order: ord,
                              supplier: sup,
                              text: buildSupplierOrderText({
                                shopName: shop?.name ?? 'BolMunim',
                                supplier: sup,
                                order: ord,
                                itemsById,
                              }),
                            })
                          }
                          className="min-h-[44px] px-3 rounded-bahi bg-ok text-paper text-sm font-bold"
                        >
                          {t(lang, 'common.whatsapp_preview')}
                        </button>
                      )}
                      {(ord.status === 'SENT' || ord.status === 'PARTIALLY_RECEIVED') && (
                        <button
                          type="button"
                          data-testid={`receive-order-${sup?.name ?? ord.id}`}
                          onClick={() => {
                            const init: Record<string, string> = {};
                            for (const l of ord.lines) init[l.itemId] = String(l.qty);
                            setReceiveModal({ order: ord, qtys: init });
                          }}
                          className="min-h-[44px] px-3 rounded-bahi bg-ink text-paper text-sm font-bold"
                        >
                          {t(lang, 'stock.receive')}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
          </div>

          <div className="space-y-2">
            <h3 className="text-[22px] font-bold">{t(lang, 'stock.tab_suppliers')}</h3>
            {suppliers.map((sup) => {
              const payable = getSupplierPayablePaise(entries, sup.id);
              const supSchemes = schemes.filter((sc) => sc.supplierId === sup.id);
              return (
                <button
                  key={sup.id}
                  type="button"
                  onClick={() => {
                    setSelectedSupplier(sup);
                    setPayMode('cash');
                    setPayAmount(payable > 0 ? String(payable / 100) : '');
                  }}
                  className="w-full text-left p-3 rounded-bahi border border-rule bg-white flex items-center justify-between gap-2"
                >
                  <div>
                    <div className="font-bold text-lg">{sup.name}</div>
                    {supSchemes.length > 0 && (
                      <div className="text-xs text-ok font-bold">
                        {t(lang, 'stock.scheme', {
                          buy: supSchemes[0].buyQty,
                          free: supSchemes[0].freeQty,
                        })}
                      </div>
                    )}
                  </div>
                  <div className="text-right">
                    <div className="text-xs text-ink/70">{t(lang, 'stock.payable')}</div>
                    <div className="font-bold text-lg tnum text-bad">
                      {formatPaise(payable, { lang, nativeDigits })}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Item Detail & Price Comparison Modal */}
      {selectedItem && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-ink/50 flex items-end justify-center"
        >
          <div className="w-full max-w-md bg-paper border-t-4 border-bahi-red rounded-t-bahi p-4 space-y-3 pb-6">
            <div className="flex items-center justify-between">
              <h3 className="text-[22px] font-bold">{selectedItem.name}</h3>
              <button
                type="button"
                onClick={() => setSelectedItem(null)}
                className="min-h-[44px] px-3 rounded-bahi border border-rule font-bold"
              >
                {t(lang, 'common.close')}
              </button>
            </div>
            <div className="text-sm text-ink/80">
              {t(lang, 'stock.cost')}:{' '}
              {selectedItem.costPaise ? formatPaise(selectedItem.costPaise) : t(lang, 'stock.unknown')} ·{' '}
              {t(lang, 'stock.selling')}:{' '}
              {selectedItem.sellingPaise ? formatPaise(selectedItem.sellingPaise) : t(lang, 'stock.unknown')}
            </div>
            <div className="space-y-1">
              <div className="font-bold text-sm">{t(lang, 'stock.quotes')}</div>
              {compareSupplierPrices(selectedItem.id, quotes, suppliers).map((q, idx) => (
                <div
                  key={q.supplier.id}
                  className="flex justify-between text-sm p-2 rounded-bahi bg-white border border-rule"
                >
                  <span>
                    {q.supplier.name} {idx === 0 ? `(${t(lang, 'stock.cheapest')})` : ''}
                  </span>
                  <span className="font-bold tnum">
                    {formatPaise(q.ratePaise)}/{q.unit}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Supplier Detail & Quick Pay Modal */}
      {selectedSupplier && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-ink/50 flex items-end justify-center"
        >
          <div className="w-full max-w-md bg-paper border-t-4 border-bahi-red rounded-t-bahi p-4 space-y-3 pb-6">
            <div className="flex items-center justify-between">
              <h3 className="text-[22px] font-bold">{selectedSupplier.name}</h3>
              <button
                type="button"
                onClick={() => setSelectedSupplier(null)}
                className="min-h-[44px] px-3 rounded-bahi border border-rule font-bold"
              >
                {t(lang, 'common.close')}
              </button>
            </div>
            <div className="text-xl font-bold tnum text-bad">
              {t(lang, 'stock.payable')}:{' '}
              {formatPaise(getSupplierPayablePaise(entries, selectedSupplier.id), { lang, nativeDigits })}
            </div>
            {/* S9: pay any amount, cash or UPI (also by voice: "Ramesh ko 2000 diye") */}
            <form
              data-testid="supplier-pay-form"
              className="space-y-2"
              onSubmit={async (e) => {
                e.preventDefault();
                const amountPaise = Math.round(Number(payAmount) * 100);
                if (!Number.isFinite(amountPaise) || amountPaise <= 0) return;
                await commitSupplierPayment(db, {
                  supplierId: selectedSupplier.id,
                  supplierName: selectedSupplier.name,
                  amountPaise,
                  mode: payMode,
                  enteredBy,
                });
                setPayAmount('');
              }}
            >
              <label className="block">
                <span className="block text-sm font-bold mb-1">{t(lang, 'stock.pay_amount')}</span>
                <input
                  type="number"
                  inputMode="decimal"
                  min="1"
                  step="any"
                  data-testid="supplier-pay-amount"
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  className="w-full min-h-[52px] px-3 rounded-bahi border border-ink bg-white text-lg tnum"
                />
              </label>
              <div className="grid grid-cols-3 gap-2">
                {(['cash', 'upi'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={payMode === m}
                    onClick={() => setPayMode(m)}
                    className={`min-h-[52px] rounded-bahi border-2 font-bold ${
                      payMode === m ? 'border-ink bg-ink text-paper' : 'border-rule bg-white'
                    }`}
                  >
                    {t(lang, `common.${m}`)}
                  </button>
                ))}
                <button
                  type="submit"
                  disabled={!(Number(payAmount) > 0)}
                  className="min-h-[52px] rounded-bahi bg-ok text-paper font-bold disabled:opacity-50"
                >
                  {t(lang, 'stock.pay')}
                </button>
              </div>
            </form>
            {/* S9: purchases and payments with this supplier */}
            <div className="ruled-paper border-t border-rule max-h-48 overflow-y-auto">
              {entries
                .filter(
                  (e) =>
                    e.supplierId === selectedSupplier.id && !e.reversedBy && !e.reversalOf
                )
                .sort((a, b) => b.at.localeCompare(a.at))
                .slice(0, 10)
                .map((e) => (
                  <div key={e.id} className="ruled-row py-2 flex justify-between gap-2 text-sm">
                    <span>
                      {formatLocalDate(e.at, lang)} · {entrySubtitle(lang, e)}
                    </span>
                    <span className="font-bold tnum">
                      {formatPaise(e.amountPaise, { lang, nativeDigits })}
                    </span>
                  </div>
                ))}
            </div>
          </div>
        </div>
      )}

      {/* Supplier Order WhatsApp Preview Modal */}
      {orderPreview && (
        <div
          role="dialog"
          aria-modal="true"
          data-testid="supplier-order-preview"
          className="fixed inset-0 z-50 bg-ink/50 flex items-end justify-center"
        >
          <div className="w-full max-w-md bg-paper border-t-4 border-bahi-red rounded-t-bahi p-4 space-y-3 pb-6">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold">{t(lang, 'common.whatsapp_preview')}</h3>
              <button
                type="button"
                onClick={() => setOrderPreview(null)}
                className="min-h-[44px] px-3 rounded-bahi border border-rule font-bold"
              >
                {t(lang, 'common.close')}
              </button>
            </div>
            <pre className="p-3 rounded-bahi bg-white border border-rule text-sm whitespace-pre-wrap font-sans">
              {orderPreview.text}
            </pre>
            <button
              type="button"
              data-testid="send-supplier-order-wa"
              onClick={async () => {
                // Open first, inside the tap, so popup blockers allow it.
                const digits = orderPreview.supplier.phone?.replace(/\D/g, '').slice(-10) ?? '';
                const url = `https://wa.me/${digits ? `91${digits}` : ''}?text=${encodeURIComponent(orderPreview.text)}`;
                window.open(url, '_blank', 'noopener,noreferrer');
                await markSupplierOrderSent(db, orderPreview.order.id);
                setOrderPreview(null);
              }}
              className="w-full min-h-[56px] rounded-bahi bg-ok text-paper font-bold text-lg"
            >
              {t(lang, 'common.send')} (WhatsApp)
            </button>
          </div>
        </div>
      )}

      {/* Receive Delivery Mismatch Modal */}
      {receiveModal && (
        <div
          role="dialog"
          aria-modal="true"
          data-testid="receive-delivery-modal"
          className="fixed inset-0 z-50 bg-ink/50 flex items-end justify-center"
        >
          <form
            onSubmit={handleConfirmReceive}
            className="w-full max-w-md bg-paper border-t-4 border-marigold rounded-t-bahi p-4 space-y-3 pb-6"
          >
            <h3 className="text-[22px] font-bold">{t(lang, 'stock.receive')}</h3>
            {receiveModal.order.lines.map((l) => (
              <label key={l.itemId} className="block space-y-1">
                <span className="font-bold text-sm">
                  {itemsById.get(l.itemId)?.name ?? l.itemId} (
                  {t(lang, 'stock.ordered_qty', { qty: l.qty, unit: l.unit })})
                </span>
                <input
                  type="number"
                  data-testid={`receive-qty-${itemsById.get(l.itemId)?.name ?? l.itemId}`}
                  value={receiveModal.qtys[l.itemId] ?? String(l.qty)}
                  onChange={(e) =>
                    setReceiveModal({
                      ...receiveModal,
                      qtys: { ...receiveModal.qtys, [l.itemId]: e.target.value },
                    })
                  }
                  className="w-full min-h-[48px] px-3 rounded-bahi border border-ink bg-white text-lg"
                />
              </label>
            ))}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setReceiveModal(null)}
                className="min-h-[52px] rounded-bahi border border-rule font-bold"
              >
                {t(lang, 'common.cancel')}
              </button>
              <button
                type="submit"
                data-testid="confirm-receive-btn"
                className="min-h-[52px] rounded-bahi bg-ok text-paper font-bold"
              >
                {t(lang, 'stock.confirm_receipt')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
