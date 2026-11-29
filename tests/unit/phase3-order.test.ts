import { describe, expect, it } from 'vitest';
import { BolMunimDB } from '@/db/schema';
import { seedDatabase } from '@/data/seed';
import { extractItemLines, parseWithRules } from '@/nlu/ruleParser';
import { normalizeUtterance } from '@/nlu/normaliser';
import {
  confirmCustomerOrder,
  createCustomerOrder,
  repeatCustomerOrder,
  resolveAndPriceOrderLines,
  settleCustomerOrderPayment,
  transitionCustomerOrderStatus,
} from '@/domain/order';
import { getCustomerBalancePaise, getStockOnHand } from '@/domain/ledger';
import golden from '../golden-utterances.json';

describe('Phase 3: Bol-Order Golden 31-32, Stock Reservation, Cancel Restore, Settlement & Repeat', () => {
  it('passes Golden Utterances 31 and 32 through RuleParser', () => {
    const p31 = parseWithRules(golden[30].utterance, 'hi');
    expect(p31.intents[0].type).toBe('CREATE_ORDER');
    expect(p31.intents[0].slots.customer).toBe('Gupta ji');
    expect(p31.intents[0].slots.delivery).toBe(true);
    expect((p31.intents[0].slots.lines as unknown[]).length).toBe(3);

    const p32 = parseWithRules(golden[31].utterance, 'hi');
    expect(p32.intents[0].type).toBe('UPDATE_ORDER_STATUS');
    expect(p32.intents[0].slots.customer).toBe('Gupta ji');
    expect(p32.intents[0].slots.status).toBe('OUT_FOR_DELIVERY');
  });

  it('prices order lines, reserves stock on confirm, restores on cancel, settles to shared ledger, and repeats orders', async () => {
    const db = new BolMunimDB(`test-order-${Date.now()}`);
    const refDate = new Date('2026-11-29T06:00:00.000Z');
    await seedDatabase(db, refDate);

    const customers = await db.customers.toArray();
    const items = await db.items.toArray();
    const gupta = customers.find((c) => c.name === 'Gupta ji')!;
    const chawal = items.find((i) => i.name === 'Chawal')!;
    const chawalBefore = getStockOnHand(await db.stockMovements.toArray(), chawal.id)!;

    // O1 / O4: Create priced order
    const order = await createCustomerOrder(db, {
      customerId: gupta.id,
      customerNameRaw: gupta.name,
      source: 'owner_voice',
      transcript: golden[30].utterance,
      rawLines: [
        { name: 'Chawal', qty: 2, unit: 'kg' },
        { name: 'Surf Excel', qty: 1, unit: 'packet' },
        { name: 'Tel', qty: 1, unit: 'l' },
      ],
      deliveryRequired: true,
      enteredBy: 'owner',
    });

    // 2*55 + 110 + 145 = Rs 365 (36500 paise)
    expect(order.totalPaise).toBe(36500);
    expect(order.lines.every((l) => l.status === 'matched')).toBe(true);

    // O5: Confirm reserves stock
    const confirmed = await confirmCustomerOrder(db, order.id, 'owner');
    expect(confirmed?.status).toBe('CONFIRMED');
    expect(getStockOnHand(await db.stockMovements.toArray(), chawal.id)).toBe(
      chawalBefore - 2
    );

    // Cancel another draft-confirmed order restores stock
    const order2 = await createCustomerOrder(db, {
      customerId: gupta.id,
      customerNameRaw: gupta.name,
      source: 'owner_voice',
      transcript: '1 kilo chawal',
      rawLines: [{ name: 'Chawal', qty: 1, unit: 'kg' }],
      enteredBy: 'owner',
    });
    await confirmCustomerOrder(db, order2.id, 'owner');
    expect(getStockOnHand(await db.stockMovements.toArray(), chawal.id)).toBe(
      chawalBefore - 3
    );
    await transitionCustomerOrderStatus(db, order2.id, 'CANCELLED', 'owner');
    expect(getStockOnHand(await db.stockMovements.toArray(), chawal.id)).toBe(
      chawalBefore - 2
    );

    // O6 & O8: Transition order -> DELIVERED -> settle on credit -> shared ledger updated!
    await transitionCustomerOrderStatus(db, order.id, 'PACKED', 'owner');
    await transitionCustomerOrderStatus(db, order.id, 'OUT_FOR_DELIVERY', 'owner');
    await transitionCustomerOrderStatus(db, order.id, 'DELIVERED', 'owner');

    const guptaBalBefore = getCustomerBalancePaise(await db.ledgerEntries.toArray(), gupta.id);
    await settleCustomerOrderPayment(db, {
      orderId: order.id,
      paymentMode: 'credit',
      enteredBy: 'owner',
    });
    const guptaBalAfter = getCustomerBalancePaise(await db.ledgerEntries.toArray(), gupta.id);
    expect(guptaBalAfter).toBe(guptaBalBefore + 36500);

    // Stock should NOT be double-deducted at settlement
    expect(getStockOnHand(await db.stockMovements.toArray(), chawal.id)).toBe(
      chawalBefore - 2
    );

    // O9: Repeat order creates new NEW draft
    const repeated = await repeatCustomerOrder(db, gupta, 'owner');
    expect(repeated).not.toBeNull();
    expect(repeated?.status).toBe('NEW');
    expect(repeated?.totalPaise).toBe(36500);

    await db.delete();
  });

  it('extracts and prices regional-script units and item names for public order lines without breaking rule parser LLM guard', async () => {
    const db = new BolMunimDB(`test-regional-units-${Date.now()}`);
    await seedDatabase(db, new Date('2026-11-29T06:00:00.000Z'));
    const items = await db.items.toArray();
    const movements = await db.stockMovements.toArray();

    // Tamil & Kannada public order text with regional units from synonyms.units
    const tamilLines = extractItemLines(normalizeUtterance('2 கிலோ அரிசி மற்றும் 1 பாக்கெட் உப்பு').normalized);
    expect(tamilLines).toEqual([
      { name: 'அரிசி', qty: 2, unit: 'kg' },
      { name: 'உப்பு', qty: 1, unit: 'packet' },
    ]);
    const tamilPriced = resolveAndPriceOrderLines(tamilLines, items, movements);
    expect(tamilPriced.lines[0].rawName).toBe('Chawal');
    expect(tamilPriced.lines[0].status).toBe('matched');
    expect(tamilPriced.lines[1].rawName).toBe('Namak');
    expect(tamilPriced.lines[1].status).toBe('matched');

    const kannadaLines = extractItemLines(normalizeUtterance('2 ಕೆಜಿ ಅಕ್ಕಿ').normalized);
    expect(kannadaLines).toEqual([{ name: 'ಅಕ್ಕಿ', qty: 2, unit: 'kg' }]);
    const kannadaPriced = resolveAndPriceOrderLines(kannadaLines, items, movements);
    expect(kannadaPriced.lines[0].rawName).toBe('Chawal');
    expect(kannadaPriced.lines[0].status).toBe('matched');

    // Full voice utterances in Tamil still fall back cleanly to UNKNOWN for /api/parse
    expect(parseWithRules('2 கிலோ அரிசி', 'ta').intents[0].type).toBe('UNKNOWN');

    await db.delete();
  });
});
