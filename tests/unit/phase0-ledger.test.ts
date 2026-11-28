import { describe, expect, it } from 'vitest';
import { BolMunimDB } from '@/db/schema';
import { appendLedgerEntries, reverseLedgerGroup } from '@/db/outbox';
import { seedDatabase } from '@/data/seed';
import {
  computeCustomerFifoAgeing,
  computeTrustScore,
  getCustomerBalancePaise,
  getExpectedCashPaise,
  getExpectedUpiPaise,
  getGrossProfitSummary,
  getNetProfitPaise,
  getRevenuePaise,
  getStockOnHand,
  getSupplierPayablePaise,
} from '@/domain/ledger';
import { DICTIONARIES, t } from '@/i18n';
import { formatPaise } from '@/i18n/format';
import { numberToWords } from '@/i18n/numberToWords';
import type { Lang, LedgerEntry } from '@/db/types';

function collectKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (k === '_meta') continue;
    const next = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...collectKeys(v as Record<string, unknown>, next));
    } else {
      keys.push(next);
    }
  }
  return keys.sort();
}

describe('Phase 0: Seed invariants, derived ledger math, and i18n parity', () => {
  it('loads deterministic seed data into Dexie with exact customer balances, ageing, and trust tiers', async () => {
    const db = new BolMunimDB(`test-seed-${Date.now()}`);
    const refDate = new Date('2026-11-29T06:00:00.000Z');
    await seedDatabase(db, refDate);

    const shop = (await db.shops.toArray())[0];
    expect(shop.name).toBe('Sai Kirana Store');
    expect(shop.slug).toBe('sai-kirana');
    expect(shop.openingCashPaise).toBe(200000);

    const customers = await db.customers.toArray();
    const entries = await db.ledgerEntries.toArray();
    const asOfIso = refDate.toISOString();

    const expected: Record<
      string,
      { lang: Lang; balancePaise: number; oldestDays: number | null; tier: string }
    > = {
      'Sharma ji': { lang: 'hi', balancePaise: 50000, oldestDays: 12, tier: 'amber' },
      'Verma ji': { lang: 'hi', balancePaise: 15000, oldestDays: 3, tier: 'green' },
      'Gupta ji': { lang: 'hi', balancePaise: 30000, oldestDays: 25, tier: 'red' },
      'Mrs. Iyer': { lang: 'ta', balancePaise: 0, oldestDays: null, tier: 'green' },
      'Patil kaka': { lang: 'mr', balancePaise: 80000, oldestDays: 18, tier: 'red' },
      'Khan bhai': { lang: 'hi', balancePaise: 25000, oldestDays: 9, tier: 'amber' },
      'Anita didi': { lang: 'hi', balancePaise: 0, oldestDays: null, tier: 'green' },
      'Gowda anna': { lang: 'kn', balancePaise: 40000, oldestDays: 6, tier: 'green' },
    };

    for (const cust of customers) {
      const spec = expected[cust.name];
      expect(spec).toBeDefined();
      expect(cust.language).toBe(spec.lang);
      expect(cust.phone).toMatch(/^9000000\d{3}$/);

      const custEntries = entries.filter((e) => e.customerId === cust.id);
      expect(custEntries.length).toBeGreaterThanOrEqual(10);
      expect(custEntries.length).toBeLessThanOrEqual(40);

      const bal = getCustomerBalancePaise(entries, cust.id);
      expect(bal).toBe(spec.balancePaise);

      const ageing = computeCustomerFifoAgeing(entries, cust.id, asOfIso, 7);
      if (spec.oldestDays === null) {
        expect(ageing.oldestUnpaidAt).toBeNull();
      } else {
        expect(ageing.oldestUnpaidDays).toBe(spec.oldestDays);
      }

      const trust = computeTrustScore(entries, cust.id, asOfIso, 7);
      expect(trust.tier).toBe(spec.tier);
    }

    // Verify seeded items & exact stock on hand
    const items = await db.items.toArray();
    const movements = await db.stockMovements.toArray();
    const maggi = items.find((i) => i.name === 'Maggi')!;
    const atta = items.find((i) => i.name === 'Atta')!;
    const haldi = items.find((i) => i.name === 'Haldi')!;
    expect(getStockOnHand(movements, maggi.id)).toBe(6);
    expect(getStockOnHand(movements, atta.id)).toBe(60);
    expect(atta.unitConversions?.bag).toBe(10);
    expect(haldi.costPaise).toBeUndefined();

    // Verify Ramesh Traders payable = Rs. 2,000
    const ramesh = (await db.suppliers.toArray()).find(
      (s) => s.name === 'Ramesh Traders'
    )!;
    expect(getSupplierPayablePaise(entries, ramesh.id)).toBe(200000);

    // Verify 3 sample orders
    const orders = await db.customerOrders.toArray();
    expect(orders.length).toBe(3);

    await db.delete();
  });

  it('computes revenue, gross profit, net profit, expected cash/UPI, unknown stock, and append-only reversals accurately', async () => {
    const db = new BolMunimDB(`test-math-${Date.now()}`);
    const now = '2026-11-29T10:00:00.000Z';

    const itemsMap = new Map([
      [
        'item1',
        {
          id: 'item1',
          name: 'Cheeni',
          aliases: [],
          unit: 'kg' as const,
          trackStock: true,
          costPaise: 4000,
          sellingPaise: 4500,
          createdAt: now,
          updatedAt: now,
        },
      ],
      [
        'item2',
        {
          id: 'item2',
          name: 'Haldi',
          aliases: [],
          unit: 'packet' as const,
          trackStock: true,
          costPaise: undefined,
          sellingPaise: 3000,
          createdAt: now,
          updatedAt: now,
        },
      ],
    ]);

    const entries: LedgerEntry[] = [
      {
        id: 'e1',
        groupId: 'g1',
        type: 'SALE',
        amountPaise: 9000,
        mode: 'cash',
        lines: [{ itemId: 'item1', qty: 2, unit: 'kg', linePaise: 9000 }],
        at: now,
        enteredBy: 'owner1',
      },
      {
        id: 'e2',
        groupId: 'g2',
        type: 'SALE',
        amountPaise: 3000,
        mode: 'upi',
        lines: [{ itemId: 'item2', qty: 1, unit: 'packet', linePaise: 3000 }],
        at: now,
        enteredBy: 'owner1',
      },
      {
        id: 'e3',
        groupId: 'g3',
        type: 'CREDIT_GIVEN',
        amountPaise: 10000,
        mode: 'credit',
        customerId: 'cust1',
        at: now,
        enteredBy: 'owner1',
      },
      {
        id: 'e4',
        groupId: 'g4',
        type: 'PAYMENT_RECEIVED',
        amountPaise: 4000,
        mode: 'cash',
        customerId: 'cust1',
        at: now,
        enteredBy: 'owner1',
      },
      {
        id: 'e5',
        groupId: 'g5',
        type: 'EXPENSE',
        amountPaise: 500,
        mode: 'cash',
        category: 'transport',
        at: now,
        enteredBy: 'owner1',
      },
      {
        id: 'e6',
        groupId: 'g6',
        type: 'PERSONAL_WITHDRAWAL',
        amountPaise: 1500,
        mode: 'cash',
        at: now,
        enteredBy: 'owner1',
      },
    ];

    expect(getRevenuePaise(entries)).toBe(22000); // 9000 + 3000 + 10000 (not payment)
    const gross = getGrossProfitSummary(entries, itemsMap);
    expect(gross.knownProfitPaise).toBe(1000); // 9000 - (4000 * 2)
    expect(gross.itemsMissingCostIds).toEqual(['item2']);
    expect(gross.unknownCostSalesPct).toBe(59); // (3000+10000)/22000 = 59%
    expect(getNetProfitPaise(gross.knownProfitPaise, entries)).toBe(500); // 1000 - 500 expense (not personal withdrawal)
    expect(getExpectedCashPaise(50000, entries)).toBe(50000 + 9000 + 4000 - 500 - 1500);
    expect(getExpectedUpiPaise(entries)).toBe(3000);
    expect(getStockOnHand([], 'unknown-item')).toBeNull();

    // Test append-only reversal in Dexie
    await appendLedgerEntries(db, [entries[2]]);
    expect(getCustomerBalancePaise(await db.ledgerEntries.toArray(), 'cust1')).toBe(10000);
    await reverseLedgerGroup(db, 'g3', 'owner1', 'Undo test');
    const afterReverse = await db.ledgerEntries.toArray();
    expect(afterReverse.length).toBe(2); // original + reversal row preserved
    expect(getCustomerBalancePaise(afterReverse, 'cust1')).toBe(0);

    await db.delete();
  });

  it('has identical translation keys across all 5 languages and formats Indian currency and words', () => {
    const hiKeys = collectKeys(DICTIONARIES.hi as unknown as Record<string, unknown>);
    const langs: Lang[] = ['en', 'ta', 'kn', 'mr'];
    for (const lang of langs) {
      const keys = collectKeys(DICTIONARIES[lang] as unknown as Record<string, unknown>);
      expect(keys).toEqual(hiKeys);
    }

    expect(t('hi', 'replies.confirm_credit', { name: 'Sharma ji', amount: 350 })).toBe(
      'Sharma ji, 350 रुपये उधार, सही?'
    );
    expect(formatPaise(12345600)).toBe('₹1,23,456');
    expect(numberToWords(15000, 'en')).toBe('fifteen thousand');
    expect(numberToWords(10000, 'hi')).toBe('दस हज़ार');
  });
});
