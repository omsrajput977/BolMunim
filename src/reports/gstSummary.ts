import type { Item, LedgerEntry, Shop } from '@/db/types';
import { filterEntriesByPeriod, type HisaabPeriod } from '@/domain/hisaab';
import { formatPaise } from '@/i18n/format';

export interface GstRateBucket {
  gstRatePct: number;
  taxablePaise: number;
  taxPaise: number;
  totalPaise: number;
}

export interface GstSummaryReport {
  shopName: string;
  gstin?: string;
  period: HisaabPeriod;
  totalSalesPaise: number;
  b2bSalesPaise: number;
  b2cSalesPaise: number;
  buckets: GstRateBucket[];
  disclaimer: string;
}

export function buildGstSummaryReport(
  shop: Shop,
  entries: LedgerEntry[],
  items: Item[],
  period: HisaabPeriod = 'month',
  nowDate = new Date()
): GstSummaryReport {
  const itemsById = new Map(items.map((it) => [it.id, it]));
  const periodEntries = filterEntriesByPeriod(entries, period, nowDate).filter(
    (e) => e.type === 'SALE' || e.type === 'CREDIT_GIVEN'
  );

  const bucketMap = new Map<number, GstRateBucket>();
  let totalSalesPaise = 0;
  let b2bSalesPaise = 0;
  let b2cSalesPaise = 0;

  for (const e of periodEntries) {
    totalSalesPaise += e.amountPaise;
    if (shop.gstin && e.note?.toUpperCase().includes('GSTIN')) {
      b2bSalesPaise += e.amountPaise;
    } else {
      b2cSalesPaise += e.amountPaise;
    }

    if (e.lines && e.lines.length > 0) {
      for (const l of e.lines) {
        const rate = itemsById.get(l.itemId)?.gstRatePct ?? 0;
        const bucket = bucketMap.get(rate) ?? {
          gstRatePct: rate,
          taxablePaise: 0,
          taxPaise: 0,
          totalPaise: 0,
        };
        const taxable = Math.round((l.linePaise * 100) / (100 + rate));
        const tax = l.linePaise - taxable;
        bucket.taxablePaise += taxable;
        bucket.taxPaise += tax;
        bucket.totalPaise += l.linePaise;
        bucketMap.set(rate, bucket);
      }
    } else {
      const bucket = bucketMap.get(0) ?? {
        gstRatePct: 0,
        taxablePaise: 0,
        taxPaise: 0,
        totalPaise: 0,
      };
      bucket.taxablePaise += e.amountPaise;
      bucket.totalPaise += e.amountPaise;
      bucketMap.set(0, bucket);
    }
  }

  return {
    shopName: shop.name,
    gstin: shop.gstin,
    period,
    totalSalesPaise,
    b2bSalesPaise,
    b2cSalesPaise,
    buckets: Array.from(bucketMap.values()).sort((a, b) => a.gstRatePct - b.gstRatePct),
    disclaimer: 'Yeh summary hai, tax filing salah nahi.',
  };
}

export function formatGstSummaryText(report: GstSummaryReport): string {
  const lines = report.buckets.map(
    (b) =>
      `GST ${b.gstRatePct}%: Taxable ${formatPaise(b.taxablePaise)} + Tax ${formatPaise(b.taxPaise)} = ${formatPaise(b.totalPaise)}`
  );
  return [
    `${report.shopName} — GST Summary (${report.period})`,
    report.gstin ? `GSTIN: ${report.gstin}` : 'GSTIN: Not set',
    `Total Sales: ${formatPaise(report.totalSalesPaise)}`,
    `B2C: ${formatPaise(report.b2cSalesPaise)} | B2B: ${formatPaise(report.b2bSalesPaise)}`,
    '',
    ...lines,
    '',
    report.disclaimer,
  ].join('\n');
}
