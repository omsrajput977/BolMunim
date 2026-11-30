import { describe, expect, it } from 'vitest';
import { BolMunimDB } from '@/db/schema';
import { seedDatabase } from '@/data/seed';
import { parseSpokenNumber } from '@/nlu/numberWords';
import { normalizeQtyAndUnit } from '@/nlu/unitMap';
import { normalizeUtterance } from '@/nlu/normaliser';
import { resolveCustomer, resolveItem } from '@/nlu/resolver';
import { parseWithRules } from '@/nlu/ruleParser';
import {
  confirmPendingAction,
  createInitialDialogueSnapshot,
  processTranscriptTurn,
} from '@/dialogue/stateMachine';
import { getCustomerBalancePaise, getStockOnHand } from '@/domain/ledger';
import golden from '../golden-utterances.json';

describe('Phase 1: NLU, Number Words, Fuzzy Resolver, Golden 1-17 & 38-44, and Dialogue Manager', () => {
  it('parses all Section 6.3 number words and fractional Hindi/English quantities', () => {
    expect(parseSpokenNumber('teen sau pachas')).toBe(350);
    expect(parseSpokenNumber('saadhe teen sau')).toBe(350);
    expect(parseSpokenNumber('dedh sau')).toBe(150);
    expect(parseSpokenNumber('dhai sau')).toBe(250);
    expect(parseSpokenNumber('sawa sau')).toBe(125);
    expect(parseSpokenNumber('paune do sau')).toBe(175);
    expect(parseSpokenNumber('paanch sau')).toBe(500);
    expect(parseSpokenNumber('do hazaar paanch sau')).toBe(2500);
    expect(parseSpokenNumber('dedh')).toBe(1.5);
    expect(parseSpokenNumber('aadha')).toBe(0.5);

    expect(normalizeQtyAndUnit(1, 'darjan')).toEqual({ qty: 12, unit: 'pcs' });
    expect(normalizeQtyAndUnit(500, 'gram')).toEqual({ qty: 500, unit: 'g' });
    expect(normalizeQtyAndUnit(1.5, 'kilo')).toEqual({ qty: 1.5, unit: 'kg' });

    // Devanagari equivalence & live Chrome hi-IN loanwords
    const devNorm = normalizeUtterance('शर्मा जी के ३५० रुपये उधार लिखो');
    expect(devNorm.normalized).toContain('350');
    expect(devNorm.normalized).toContain('udhaar');

    const devSale = parseWithRules('शर्मा जी को २ पैकेट मैगी उधार दी ९० रुपए', 'hi');
    expect(devSale.intents[0].type).toBe('ADD_CREDIT');
    expect(devSale.intents[0].slots.customer).toBe('Sharma ji');
    expect(devSale.intents[0].slots.amountPaise).toBe(9000);
    expect((devSale.intents[0].slots.items as { name: string; qty: number; unit: string }[])[0]).toMatchObject({
      name: 'Maggi',
      qty: 2,
      unit: 'packet',
    });

    const devUpi = parseWithRules('वर्मा जी ने १५० यूपीआई से भेजे', 'hi');
    expect(devUpi.intents[0].type).toBe('RECORD_PAYMENT');
    expect(devUpi.intents[0].slots.amountPaise).toBe(15000);
    expect(devUpi.intents[0].slots.mode).toBe('upi');

    expect(parseWithRules('हां जी', 'hi').intents[0].type).toBe('CONFIRM_YES');
    expect(parseWithRules('जी हां', 'hi').intents[0].type).toBe('CONFIRM_YES');
    expect(parseWithRules('कैंसिल', 'hi').intents[0].type).toBe('CANCEL');

    // Sarvam / cloud STT outputs often carry trailing periods and commas
    expect(parseWithRules('Haan ji.', 'hi').intents[0].type).toBe('CONFIRM_YES');
    expect(parseWithRules('Yes.', 'en').intents[0].type).toBe('CONFIRM_YES');
    const punctuatedCredit = parseWithRules('Sharma ji ke 350 udhaar likho.', 'hi');
    expect(punctuatedCredit.intents[0].type).toBe('ADD_CREDIT');
    expect(punctuatedCredit.intents[0].slots.amountPaise).toBe(35000);
    const punctuatedSale = parseWithRules('Sharma 2 kilo sugar.', 'en');
    expect(punctuatedSale.intents[0].type).toBe('RECORD_SALE');
    expect((punctuatedSale.intents[0].slots.items as { name: string; qty: number; unit: string }[])[0]).toEqual({
      name: 'Sugar',
      qty: 2,
      unit: 'kg',
    });
    const punctuatedMulti = parseWithRules('Sharma ji ne 200 diye. Verma ji ke 100 udhaar.', 'hi');
    expect(punctuatedMulti.intents.map((i) => i.type)).toEqual(['RECORD_PAYMENT', 'ADD_CREDIT']);
  });

  it('passes Golden Utterances 1 to 17 and 38 to 44', async () => {
    const db = new BolMunimDB(`test-phase1-${Date.now()}`);
    const refDate = new Date('2026-11-29T06:00:00.000Z');
    await seedDatabase(db, refDate);

    const customers = await db.customers.toArray();
    const items = await db.items.toArray();

    // Case 1 & 2
    const p1 = parseWithRules(golden[0].utterance, 'hi');
    expect(p1.intents[0].type).toBe('ADD_CREDIT');
    expect(p1.intents[0].slots.amountPaise).toBe(35000);

    const p2 = parseWithRules(golden[1].utterance, 'hi');
    expect(p2.intents[0].type).toBe('ADD_CREDIT');
    expect(p2.intents[0].slots.amountPaise).toBe(35000);

    // Case 3 & 4
    const p3 = parseWithRules(golden[2].utterance, 'hi');
    expect(p3.intents[0].type).toBe('RECORD_PAYMENT');
    expect(p3.intents[0].slots.amountPaise).toBe(20000);
    expect(p3.intents[0].slots.mode).toBe('cash');

    const p4 = parseWithRules(golden[3].utterance, 'hi');
    expect(p4.intents[0].type).toBe('RECORD_PAYMENT');
    expect(p4.intents[0].slots.amountPaise).toBe(15000);
    expect(p4.intents[0].slots.mode).toBe('upi');

    // Case 5, 6, 7
    const p5 = parseWithRules(golden[4].utterance, 'hi');
    expect(p5.intents[0].type).toBe('RECORD_SALE');
    expect(p5.intents[0].slots.amountPaise).toBe(16800);
    expect(p5.intents[0].slots.mode).toBe('cash');
    expect((p5.intents[0].slots.items as { qty: number; unit: string }[])[0]).toMatchObject({
      qty: 12,
      unit: 'packet',
    });

    const p6 = parseWithRules(golden[5].utterance, 'hi');
    expect(p6.intents[0].type).toBe('RECORD_SALE');
    expect(p6.intents[0].slots.amountPaise).toBe(9000);
    expect(p6.intents[0].slots.mode).toBe('upi');

    const p7 = parseWithRules(golden[6].utterance, 'hi');
    expect(p7.intents[0].type).toBe('RECORD_SALE');
    expect(p7.intents[0].slots.amountPaise).toBe(10000);
    expect((p7.intents[0].slots.items as unknown[]).length).toBe(2);

    // Case 8
    const p8 = parseWithRules(golden[7].utterance, 'hi');
    expect(p8.intents[0].type).toBe('ADD_CREDIT');
    expect(p8.intents[0].slots.amountPaise).toBe(9000);
    expect((p8.intents[0].slots.items as { qty: number; unit: string }[])[0]).toMatchObject({
      qty: 2,
      unit: 'kg',
    });

    // Case 9 & 10
    const p9 = parseWithRules(golden[8].utterance, 'hi');
    expect(p9.intents[0].type).toBe('RECORD_EXPENSE');
    expect(p9.intents[0].slots.category).toBe('electricity');
    expect(p9.intents[0].slots.amountPaise).toBe(180000);

    const p10 = parseWithRules(golden[9].utterance, 'hi');
    expect(p10.intents[0].type).toBe('PERSONAL_WITHDRAWAL');
    expect(p10.intents[0].slots.amountPaise).toBe(50000);

    // Case 11
    expect(parseSpokenNumber(golden[10].utterance)).toBe(350);

    // Case 12 & 13
    const p12 = parseWithRules(golden[11].utterance, 'hi');
    expect(p12.intents[0].type).toBe('QUERY_BALANCE');
    const p13 = parseWithRules(golden[12].utterance, 'hi');
    expect(p13.intents[0].type).toBe('QUERY_PENDING');

    // Case 14: fuzzy Sarma ji -> Sharma ji
    const r14 = resolveCustomer('Sarma ji', customers);
    expect(r14.status).toBe('matched');
    if (r14.status === 'matched') {
      expect(r14.entity.name).toBe('Sharma ji');
    }

    // Case 15: disambiguation with Sharma ji & Sharda ji
    const withSharda = [
      ...customers,
      {
        ...customers[0],
        id: 'sharda-id',
        name: 'Sharda ji',
        aliases: ['Sharda'],
      },
    ];
    const r15 = resolveCustomer('Sarda ji', withSharda);
    expect(r15.status).toBe('ambiguous');

    // Item synonym match: sugar -> Cheeni
    const sugarRes = resolveItem('sugar', items);
    expect(sugarRes.status).toBe('matched');
    if (sugarRes.status === 'matched') {
      expect(sugarRes.entity.name).toBe('Cheeni');
    }

    // Case 16 & 17: missing slots
    const p16 = parseWithRules(golden[15].utterance, 'hi');
    expect(p16.needsClarification?.question_key).toBe('replies.ask_customer');
    const p17 = parseWithRules(golden[16].utterance, 'hi');
    expect(p17.needsClarification?.question_key).toBe('replies.ask_amount');

    // Case 38 & 39
    expect(parseWithRules('haan', 'hi').intents[0].type).toBe('CONFIRM_YES');
    const p39 = parseWithRules('nahi 300', 'hi');
    expect(p39.intents[0].type).toBe('CONFIRM_NO');
    expect(p39.intents[0].slots.amendmentAmountPaise).toBe(30000);

    // Case 41, 42, 43 via Dialogue state machine
    const snap = createInitialDialogueSnapshot();

    // 41: high amount (> 10,000)
    const t41 = await processTranscriptTurn(db, snap, 'Sharma ji ke 15000 udhaar', {
      nowDate: refDate,
    });
    expect(t41.snapshot.state).toBe('AWAITING_CONFIRM');
    expect(t41.snapshot.pending?.confirmKind).toBe('high_amount');
    expect(t41.snapshot.pending?.amountWords).toBeDefined();

    // 42: 0 amount asks ask_amount
    const t42 = await processTranscriptTurn(db, snap, 'Sharma ji ke 0 udhaar', {
      nowDate: refDate,
    });
    expect(t42.snapshot.state).toBe('AWAITING_SLOT');
    expect(t42.snapshot.pending?.missingSlot).toBe('amount');

    // 43: garbled -> ERROR; second failure opens Quick Entry
    const t43a = await processTranscriptTurn(db, snap, 'uh the aa', { nowDate: refDate });
    expect(t43a.snapshot.state).toBe('ERROR');
    expect(t43a.snapshot.showQuickEntry).toBe(false);
    const t43b = await processTranscriptTurn(db, t43a.snapshot, 'uh the aa', {
      nowDate: refDate,
    });
    expect(t43b.snapshot.state).toBe('ERROR');
    expect(t43b.snapshot.showQuickEntry).toBe(true);

    // Case 44 + Undo + Amendment flow
    const tCredit = await processTranscriptTurn(
      db,
      snap,
      'Sharma ji ke 350 udhaar likho',
      { nowDate: refDate }
    );
    expect(tCredit.snapshot.state).toBe('AWAITING_CONFIRM');

    // Amend to 300 mid-confirmation
    const tAmend = await processTranscriptTurn(db, tCredit.snapshot, 'nahi 300', {
      nowDate: refDate,
    });
    expect(tAmend.snapshot.state).toBe('AWAITING_CONFIRM');
    expect(tAmend.snapshot.pending?.amountPaise).toBe(30000);

    // Confirm -> saves!
    const tSaved = await confirmPendingAction(db, tAmend.snapshot, { nowDate: refDate });
    expect(tSaved.didSave).toBe(true);
    expect(tSaved.snapshot.state).toBe('UNDO_WINDOW');

    const sharma = customers.find((c) => c.name === 'Sharma ji')!;
    expect(getCustomerBalancePaise(await db.ledgerEntries.toArray(), sharma.id)).toBe(80000);

    // Duplicate within 30s triggers duplicate confirmKind
    const tDup = await processTranscriptTurn(
      db,
      tSaved.snapshot,
      'Sharma ji ke 300 udhaar likho',
      { nowDate: new Date(refDate.getTime() + 5000), recentSave: tSaved.recentSave }
    );
    expect(tDup.snapshot.pending?.confirmKind).toBe('duplicate');

    // Undo reverses the entry
    const tUndo = await processTranscriptTurn(db, tSaved.snapshot, 'undo', {
      nowDate: refDate,
    });
    expect(tUndo.snapshot.state).toBe('IDLE');
    expect(getCustomerBalancePaise(await db.ledgerEntries.toArray(), sharma.id)).toBe(50000);

    // Credit with items reduces stock ("Gupta ji ko 2 kilo cheeni udhaar di 90 rupaye") -> triggers credit_warning for Gupta ji (Red!)
    const cheeni = items.find((i) => i.name === 'Cheeni')!;
    const stockBefore = getStockOnHand(await db.stockMovements.toArray(), cheeni.id);
    const tGupta = await processTranscriptTurn(
      db,
      snap,
      'Gupta ji ko 2 kilo cheeni udhaar di 90 rupaye',
      { nowDate: refDate }
    );
    expect(tGupta.snapshot.pending?.confirmKind).toBe('credit_warning');
    const tGuptaSaved = await confirmPendingAction(db, tGupta.snapshot, { nowDate: refDate });
    expect(tGuptaSaved.didSave).toBe(true);
    const stockAfter = getStockOnHand(await db.stockMovements.toArray(), cheeni.id);
    expect(stockAfter).toBe((stockBefore ?? 0) - 2);

    // UPI Payment triggers paise_aaya verification
    const tUpi = await processTranscriptTurn(
      db,
      snap,
      'Verma ji ne 150 UPI se bheje',
      { nowDate: refDate }
    );
    const tUpiSaved = await confirmPendingAction(db, tUpi.snapshot, { nowDate: refDate });
    expect(tUpiSaved.snapshot.pending?.confirmKind).toBe('upi_verify');
    const tUpiVerified = await confirmPendingAction(db, tUpiSaved.snapshot, {
      nowDate: refDate,
    });
    const vermaUpiEntry = (await db.ledgerEntries.toArray()).find(
      (e) => e.id === tUpiSaved.snapshot.pending?.upiEntryId
    );
    expect(vermaUpiEntry?.upiVerified).toBe(true);
    expect(tUpiVerified.snapshot.state).toBe('IDLE');

    await db.delete();
  });
});
