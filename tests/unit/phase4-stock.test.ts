import { describe, expect, it } from 'vitest';
import { BolMunimDB } from '@/db/schema';
import { seedDatabase } from '@/data/seed';
import { parseWithRules } from '@/nlu/ruleParser';
import {
  confirmPendingAction,
  createInitialDialogueSnapshot,
  processTranscriptTurn,
} from '@/dialogue/stateMachine';
import {
  compareSupplierPrices,
  computeItemStockStatuses,
  getDeadStockItems,
  getExpiringBatches,
  getWeeklyMissedDemandRanking,
  receiveSupplierDelivery,
  setItemStockCount,
  updateItemPriceAndQuote,
} from '@/domain/stock';
import { getStockOnHand } from '@/domain/ledger';
import golden from '../golden-utterances.json';

describe('Phase 4: Bol-Stock Golden 23-30, Shrinkage, Expiry, Missed Demand, Schemes & Dead Stock', () => {
  it('passes Golden Utterances 23 to 30 through RuleParser and Dialogue Manager', async () => {
    const db = new BolMunimDB(`test-stock-golden-${Date.now()}`);
    const refDate = new Date('2026-11-29T06:00:00.000Z');
    await seedDatabase(db, refDate);

    const suppliers = await db.suppliers.toArray();
    const supplierNames = suppliers.map((s) => s.name);

    // 23: SET_STOCK
    const p23 = parseWithRules(golden[22].utterance, 'hi', { today: refDate, suppliers: supplierNames });
    expect(p23.intents[0].type).toBe('SET_STOCK');
    expect(p23.intents[0].slots.qty).toBe(12);
    expect(p23.intents[0].slots.unit).toBe('kg');

    // 24: MARK_LOW_STOCK ("Maggi khatam")
    const p24 = parseWithRules(golden[23].utterance, 'hi', { today: refDate });
    expect(p24.intents[0].type).toBe('MARK_LOW_STOCK');

    // 25: SET_EXPIRY
    const p25 = parseWithRules(golden[24].utterance, 'hi', { today: refDate });
    expect(p25.intents[0].type).toBe('SET_EXPIRY');
    expect(String(p25.intents[0].slots.expiryDate)).toMatch(/^\d{4}-\d{2}-28$/);

    // 26: LOG_MISSED_DEMAND
    const p26 = parseWithRules(golden[25].utterance, 'hi', { today: refDate });
    expect(p26.intents[0].type).toBe('LOG_MISSED_DEMAND');
    expect(String(p26.intents[0].slots.itemOrBrand).toLowerCase()).toContain('sunfeast');

    // 27: CREATE_SUPPLIER_ORDER
    const p27 = parseWithRules(golden[26].utterance, 'hi', { today: refDate, suppliers: supplierNames });
    expect(p27.intents[0].type).toBe('CREATE_SUPPLIER_ORDER');
    expect(p27.intents[0].slots.supplier).toBe('Ramesh');
    expect((p27.intents[0].slots.lines as { qty: number; unit: string }[])[0]).toMatchObject({
      qty: 5,
      unit: 'bag',
    });

    // 28: RECEIVE_DELIVERY
    const p28 = parseWithRules(golden[27].utterance, 'hi', { today: refDate });
    expect(p28.intents[0].type).toBe('RECEIVE_DELIVERY');
    expect((p28.intents[0].slots.lines as { qty: number; unit: string }[])[0]).toMatchObject({
      qty: 4,
      unit: 'bag',
    });

    // 29: UPDATE_PRICE
    const p29 = parseWithRules(golden[28].utterance, 'hi', { today: refDate });
    expect(p29.intents[0].type).toBe('UPDATE_PRICE');
    expect(p29.intents[0].slots.costPaise).toBe(4500);
    expect(p29.intents[0].slots.supplier).toBe('Ramesh');

    // 30: RECORD_SCHEME
    const p30 = parseWithRules(golden[29].utterance, 'hi', { today: refDate });
    expect(p30.intents[0].type).toBe('RECORD_SCHEME');
    expect(p30.intents[0].slots.buyQty).toBe(10);
    expect(p30.intents[0].slots.freeQty).toBe(1);

    // Execute shrinkage check: Atta stock is 60 kg (6 bags); say "Atta ka stock 5 bag hai"
    const items = await db.items.toArray();
    const atta = items.find((i) => i.name === 'Atta')!;
    const countRes = await setItemStockCount(db, { item: atta, qty: 5, unit: 'bag' });
    expect(countRes.expected).toBe(60);
    expect(countRes.actualBase).toBe(50);
    expect(countRes.shortage).toBe(10);

    // Execute delivery mismatch: open Ramesh order was 5 bags atta, 4 arrive -> PARTIALLY_RECEIVED
    const ramesh = suppliers.find((s) => s.name === 'Ramesh Traders')!;
    const delRes = await receiveSupplierDelivery(db, {
      supplierId: ramesh.id,
      lines: [{ item: atta, qty: 4, unit: 'bag' }],
      enteredBy: 'owner',
    });
    expect(delRes.mismatches.length).toBe(1);
    expect(delRes.mismatches[0]).toMatchObject({ ordered: 5, received: 4 });
    expect(delRes.orderUpdated?.status).toBe('PARTIALLY_RECEIVED');
    // 50 kg + 4 bags (40 kg) = 90 kg
    expect(getStockOnHand(await db.stockMovements.toArray(), atta.id)).toBe(90);

    // Execute Case 24 ("Maggi khatam") via Dialogue Manager
    const snap = createInitialDialogueSnapshot();
    const t24 = await processTranscriptTurn(db, snap, golden[23].utterance, { nowDate: refDate });
    await confirmPendingAction(db, t24.snapshot, { nowDate: refDate });
    const maggi = items.find((i) => i.name === 'Maggi')!;
    expect(getStockOnHand(await db.stockMovements.toArray(), maggi.id)).toBe(0);

    // Execute Case 27 ("atta kam hai Ramesh ko 5 bag ka order bhejo") mentions scheme hint!
    const t27 = await processTranscriptTurn(db, snap, golden[26].utterance, { nowDate: refDate });
    expect(t27.speakText).toContain('10');
    expect(t27.speakText).toContain('1');

    // Execute price update triggering low-margin warning (<5%): Atta selling is 44 (4400), cost becomes 43 (4300) -> 2%
    const marginRes = await updateItemPriceAndQuote(db, {
      item: atta,
      costPaise: 4300,
      supplierId: ramesh.id,
    });
    expect(marginRes.lowMarginWarning).toBe(true);
    expect(marginRes.marginPct).toBe(2);

    await db.delete();
  });

  it('computes low stock, expiring batches, dead stock, missed demand ranking, and price comparison', async () => {
    const db = new BolMunimDB(`test-stock-queries-${Date.now()}`);
    const refDate = new Date('2026-11-29T06:00:00.000Z');
    await seedDatabase(db, refDate);

    const [items, movements, batches, missed, quotes, suppliers] = await Promise.all([
      db.items.toArray(),
      db.stockMovements.toArray(),
      db.stockBatches.toArray(),
      db.missedDemands.toArray(),
      db.supplierQuotes.toArray(),
      db.suppliers.toArray(),
    ]);

    const low = computeItemStockStatuses(items, movements, refDate).filter((s) => s.isLow);
    expect(low.map((l) => l.item.name)).toContain('Maggi');
    expect(low.map((l) => l.item.name)).toContain('Good Day biscuit');

    const exp = getExpiringBatches(batches, items, refDate, 7);
    expect(exp.map((e) => e.item.name)).toEqual(['Bread', 'Dahi']);

    const dead = getDeadStockItems(items, movements, refDate, 30);
    expect(dead.map((d) => d.item.name).sort()).toEqual([
      'Dabur Amla hair oil',
      'Mango pickle jar',
    ]);

    const demand = getWeeklyMissedDemandRanking(missed, refDate);
    expect(demand[0]).toMatchObject({
      name: 'Sunfeast Dark Fantasy',
      count: 3,
      suggestStocking: true,
    });

    const atta = items.find((i) => i.name === 'Atta')!;
    const compared = compareSupplierPrices(atta.id, quotes, suppliers);
    expect(compared[0].supplier.name).toBe('Jain Wholesale');
    expect(compared[0].ratePaise).toBe(3900);

    await db.delete();
  });
});
