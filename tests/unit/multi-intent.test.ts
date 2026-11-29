import { describe, expect, it } from 'vitest';
import { BolMunimDB } from '@/db/schema';
import { seedDatabase } from '@/data/seed';
import { parseWithRules, splitIntoClauses } from '@/nlu/ruleParser';
import {
  confirmPendingAction,
  createInitialDialogueSnapshot,
  processTranscriptTurn,
} from '@/dialogue/stateMachine';
import { getCustomerBalancePaise } from '@/domain/ledger';

const NOW = new Date('2026-11-29T06:00:00.000Z');
const CTX = { customers: ['Sharma ji', 'Verma ji', 'Gupta ji'], items: ['Cheeni', 'Chawal'], suppliers: [], today: NOW };

describe('two actions in one sentence', () => {
  it('splits finished actions joined by "aur" but keeps item lists together', () => {
    expect(splitIntoClauses('sharma ji ne 200 diye aur verma ji ke 100 udhaar likho')).toEqual([
      'sharma ji ne 200 diye',
      'verma ji ke 100 udhaar likho',
    ]);
    expect(splitIntoClauses('do kilo chawal aur ek packet namak total 100')).toHaveLength(1);
    expect(splitIntoClauses('gupta ji ka order 2 kilo chawal aur 1 litre tel')).toHaveLength(1);
  });

  it('parses a payment and a credit to different people (not one wrong credit)', () => {
    const r = parseWithRules('Sharma ji ne 200 diye aur Verma ji ke 100 udhaar likho', 'hi', CTX);
    expect(r.intents.map((i) => [i.type, i.slots.customer, i.slots.amountPaise])).toEqual([
      ['RECORD_PAYMENT', 'Sharma ji', 20000],
      ['ADD_CREDIT', 'Verma ji', 10000],
    ]);

    const sale = parseWithRules('do kilo cheeni 90 cash, aur Sharma ji ke 200 udhaar', 'hi', CTX);
    expect(sale.intents.map((i) => i.type)).toEqual(['RECORD_SALE', 'ADD_CREDIT']);
  });

  it('reads back and saves each action in turn, each with its own confirmation', async () => {
    const db = new BolMunimDB(`test-multi-${Date.now()}`);
    await seedDatabase(db, NOW);
    const customers = await db.customers.toArray();
    const sharma = customers.find((c) => c.name === 'Sharma ji')!;
    const verma = customers.find((c) => c.name === 'Verma ji')!;
    const before = await db.ledgerEntries.toArray();
    const sharmaBefore = getCustomerBalancePaise(before, sharma.id);
    const vermaBefore = getCustomerBalancePaise(before, verma.id);

    const turn1 = await processTranscriptTurn(
      db,
      createInitialDialogueSnapshot(),
      'Sharma ji ne 200 diye aur Verma ji ke 100 udhaar likho',
      { nowDate: NOW, source: 'debug_input' }
    );
    expect(turn1.snapshot.state).toBe('AWAITING_CONFIRM');
    expect(turn1.snapshot.pending?.intent.type).toBe('RECORD_PAYMENT');
    expect(turn1.snapshot.queuedIntents).toHaveLength(1);

    // "haan" saves the payment, then immediately reads back the credit.
    const turn2 = await confirmPendingAction(db, turn1.snapshot, { nowDate: NOW });
    expect(turn2.didSave).toBe(true);
    expect(turn2.snapshot.state).toBe('AWAITING_CONFIRM');
    expect(turn2.snapshot.pending?.intent.type).toBe('ADD_CREDIT');
    expect(turn2.snapshot.pending?.resolvedCustomer?.id).toBe(verma.id);
    expect(turn2.snapshot.queuedIntents).toHaveLength(0);

    const turn3 = await confirmPendingAction(db, turn2.snapshot, { nowDate: NOW });
    expect(turn3.didSave).toBe(true);

    const after = await db.ledgerEntries.toArray();
    expect(getCustomerBalancePaise(after, sharma.id)).toBe(sharmaBefore - 20000);
    expect(getCustomerBalancePaise(after, verma.id)).toBe(vermaBefore + 10000);
    await db.delete();
  });

  it('"nahi" skips only the current action; "cancel" drops the rest too', async () => {
    const db = new BolMunimDB(`test-multi-no-${Date.now()}`);
    await seedDatabase(db, NOW);
    const sentence = 'Sharma ji ne 200 diye aur Verma ji ke 100 udhaar likho';

    const t1 = await processTranscriptTurn(db, createInitialDialogueSnapshot(), sentence, { nowDate: NOW });
    const skipped = await processTranscriptTurn(db, t1.snapshot, 'nahi', { nowDate: NOW });
    expect(skipped.didSave).toBe(false);
    expect(skipped.snapshot.state).toBe('AWAITING_CONFIRM');
    expect(skipped.snapshot.pending?.intent.type).toBe('ADD_CREDIT');

    const t2 = await processTranscriptTurn(db, createInitialDialogueSnapshot(), sentence, { nowDate: NOW });
    const cancelled = await processTranscriptTurn(db, t2.snapshot, 'cancel', { nowDate: NOW });
    expect(cancelled.snapshot.state).toBe('IDLE');
    expect(cancelled.snapshot.pending).toBeNull();
    expect(cancelled.snapshot.queuedIntents ?? []).toHaveLength(0);
    await db.delete();
  });
});
