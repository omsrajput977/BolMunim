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
        `${m.itemName}: ordered ${m.ordered}, received ${m.received} (${m.ordered - m.received} short).`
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
          Order banao
        </button>
      </div>

      {/* Sub-tabs (S13) */}
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {(
          [
            ['low', `Kam hai (${lowItems.length})`],
            ['expiry', `Expiry (${expiring.length})`],
            ['dead', `Nahi bik raha (${deadStock.length})`],
            ['demand', `Maang (${missedRanking.length})`],
            ['suppliers', `Suppliers (${suppliers.length})`],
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
            placeholder="Search item..."
            className="w-full min-h-[48px] px-3 rounded-bahi border border-rule bg-white"
          />

          {lowItems.length > 0 && (
            <div className="space-y-2" data-testid="low-stock-list">
              <h3 className="text-lg font-bold text-bad">Kam hai ({lowItems.length})</h3>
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
                      Min level: {s.threshold ?? '-'} {s.item.unit}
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
            <h3 className="text-lg font-bold">All stock ({otherItems.length})</h3>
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
                        : 'No rate'}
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
            <p className="text-ink/75">No items expiring within 14 days.</p>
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
                    Qty: {batch.qty} {item.unit} · {formatLocalDate(batch.expiryDate, lang)}
                  </div>
                </div>
                <span
                  className={`font-bold text-base ${
                    daysLeft <= 2 ? 'text-bad' : 'text-warn'
                  }`}
                >
                  {daysLeft <= 0 ? 'Expired' : `${daysLeft}d left`}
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
            <p className="text-ink/75">No dead stock.</p>
          ) : (
            deadStock.map((d) => (
              <div
                key={d.item.id}
                className="p-3 rounded-bahi border border-rule bg-white flex items-center justify-between"
              >
                <div>
                  <div className="font-bold text-lg">{d.item.name}</div>
                  <div className="text-sm text-ink/75">
                    {d.stock} {d.item.unit} · No sale for {d.daysSinceLastSale} days
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-xs text-ink/70">Locked cash</div>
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
            <p className="text-ink/75">No missed demand logged this week.</p>
          ) : (
            missedRanking.map((m) => (
              <div
                key={m.name}
                className="p-3 rounded-bahi border border-rule bg-white flex items-center justify-between gap-2"
              >
                <div>
                  <div className="font-bold text-lg">{m.name}</div>
                  <div className="text-sm text-ink/75">Asked {m.count}x this week</div>
                </div>
                {m.suggestStocking && (
                  <span className="px-2.5 py-1 rounded-bahi bg-amber-50 border border-warn text-warn text-xs font-bold">
                    Rakhna chahiye?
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
                        {ord.status}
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
                          Receive delivery
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
          </div>

          <div className="space-y-2">
            <h3 className="text-[22px] font-bold">Suppliers</h3>
            {suppliers.map((sup) => {
              const payable = getSupplierPayablePaise(entries, sup.id);
              const supSchemes = schemes.filter((sc) => sc.supplierId === sup.id);
              return (
                <button
                  key={sup.id}
                  type="button"
                  onClick={() => setSelectedSupplier(sup)}
                  className="w-full text-left p-3 rounded-bahi border border-rule bg-white flex items-center justify-between gap-2"
                >
                  <div>
                    <div className="font-bold text-lg">{sup.name}</div>
                    {supSchemes.length > 0 && (
                      <div className="text-xs text-ok font-bold">
                        Scheme: buy {supSchemes[0].buyQty} get {supSchemes[0].freeQty} free
                      </div>
                    )}
                  </div>
                  <div className="text-right">
                    <div className="text-xs text-ink/70">Payable</div>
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
              Cost: {selectedItem.costPaise ? formatPaise(selectedItem.costPaise) : 'Unknown'} ·
              Selling: {selectedItem.sellingPaise ? formatPaise(selectedItem.sellingPaise) : 'Unknown'}
            </div>
            <div className="space-y-1">
              <div className="font-bold text-sm">Supplier price quotes</div>
              {compareSupplierPrices(selectedItem.id, quotes, suppliers).map((q, idx) => (
                <div
                  key={q.supplier.id}
                  className="flex justify-between text-sm p-2 rounded-bahi bg-white border border-rule"
                >
                  <span>
                    {q.supplier.name} {idx === 0 ? '(Cheapest)' : ''}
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
              Payable: {formatPaise(getSupplierPayablePaise(entries, selectedSupplier.id))}
            </div>
            {getSupplierPayablePaise(entries, selectedSupplier.id) > 0 && (
              <button
                type="button"
                onClick={async () => {
                  await commitSupplierPayment(db, {
                    supplierId: selectedSupplier.id,
                    supplierName: selectedSupplier.name,
                    amountPaise: 50000,
                    mode: 'cash',
                    enteredBy,
                  });
                  setSelectedSupplier(null);
                }}
                className="w-full min-h-[52px] rounded-bahi bg-ok text-paper font-bold"
              >
                Record ₹500 Payment (Cash)
              </button>
            )}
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
                await markSupplierOrderSent(db, orderPreview.order.id);
                const digits = orderPreview.supplier.phone?.slice(-10) ?? '';
                const url = `https://wa.me/${digits ? `91${digits}` : ''}?text=${encodeURIComponent(orderPreview.text)}`;
                window.open(url, '_blank', 'noopener,noreferrer');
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
            <h3 className="text-[22px] font-bold">Receive delivery</h3>
            {receiveModal.order.lines.map((l) => (
              <label key={l.itemId} className="block space-y-1">
                <span className="font-bold text-sm">
                  {itemsById.get(l.itemId)?.name ?? l.itemId} (Ordered {l.qty} {l.unit})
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
                Confirm receipt
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
