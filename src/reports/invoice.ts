import type { Customer, Item, Shop, Unit } from '@/db/types';
import { formatPaise } from '@/i18n/format';

export interface B2BInvoiceLine {
  itemName: string;
  qty: number;
  unit: Unit;
  ratePaise: number;
  gstRatePct: number;
  totalPaise: number;
}

export interface B2BInvoice {
  invoiceNumber: string;
  date: string;
  shopName: string;
  shopGstin?: string;
  customerName: string;
  customerGstin?: string;
  lines: B2BInvoiceLine[];
  grandTotalPaise: number;
  disclaimer: string;
}

export function buildB2BInvoice(params: {
  seq: number;
  shop: Shop;
  customer: Customer;
  customerGstin?: string;
  lines: { item: Item; qty: number; unit: Unit }[];
  dateIso?: string;
}): B2BInvoice {
  const invoiceNumber = `INV-${String(params.seq).padStart(4, '0')}`;
  const date = (params.dateIso ?? new Date().toISOString()).slice(0, 10);

  const invoiceLines: B2BInvoiceLine[] = params.lines.map((l) => {
    const rate = l.item.sellingPaise ?? 0;
    const total = Math.round(rate * l.qty);
    return {
      itemName: l.item.name,
      qty: l.qty,
      unit: l.unit,
      ratePaise: rate,
      gstRatePct: l.item.gstRatePct ?? 0,
      totalPaise: total,
    };
  });

  const grandTotalPaise = invoiceLines.reduce((acc, l) => acc + l.totalPaise, 0);

  return {
    invoiceNumber,
    date,
    shopName: params.shop.name,
    shopGstin: params.shop.gstin,
    customerName: params.customer.name,
    customerGstin: params.customerGstin,
    lines: invoiceLines,
    grandTotalPaise,
    disclaimer: 'Yeh summary hai, tax filing salah nahi.',
  };
}

export function formatInvoiceText(inv: B2BInvoice): string {
  const rows = inv.lines.map(
    (l) =>
      `• ${l.itemName} (${l.qty} ${l.unit} @ ${formatPaise(l.ratePaise)}, GST ${l.gstRatePct}%): ${formatPaise(l.totalPaise)}`
  );
  return [
    `${inv.shopName} — Invoice ${inv.invoiceNumber}`,
    `Date: ${inv.date}`,
    inv.shopGstin ? `Shop GSTIN: ${inv.shopGstin}` : '',
    `Bill To: ${inv.customerName}${inv.customerGstin ? ` (GSTIN: ${inv.customerGstin})` : ''}`,
    '',
    ...rows,
    '',
    `Grand Total: ${formatPaise(inv.grandTotalPaise)}`,
    inv.disclaimer,
  ]
    .filter(Boolean)
    .join('\n');
}
