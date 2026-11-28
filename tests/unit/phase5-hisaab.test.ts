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
  commitDayClose,
  computeDayClosePreview,
  computeHisaabReport,
  getItemsNeedingCost,
  getPricingGuidance,
} from '@/domain/hisaab';
import { buildGstSummaryReport } from '@/reports/gstSummary';
import { buildB2BInvoice } from '@/reports/invoice';
import { buildFinancialPassport } from '@/reports/passport';
import golden from '../golden-utterances.json';

describe('Phase 5: Bol-Hisaab Golden 33-37, Day Close, Profit, GST Summary & Financial Passport', () => {
  it('passes Golden Utterances 33 to 37 and multi-step voice Day Close', async () => {
    const db = new BolMunimDB(`test-hisaab-golden-${Date.now()}`);
    const refDate = new Date('2026-11-29T06:00:00.000Z');
    await seedDatabase(db, refDate);

    // 33: QUERY_PROFIT
    const p33 = parseWithRules(golden[32].utterance, 'hi', { today: refDate });
    expect(p33.intents[0].type).toBe('QUERY_PROFIT');
    expect(p33.intents[0].slots.period).toBe('today');

    // 34: QUERY_TOP_ITEMS
    const p34 = parseWithRules(golden[33].utterance, 'hi', { today: refDate });
    expect(p34.intents[0].type).toBe('QUERY_TOP_ITEMS');
    expect(p34.intents[0].slots.period).toBe('week');

    // 35: DAY_CLOSE
    const p35 = parseWithRules(golden[34].utterance, 'hi', { today: refDate });
    expect(p35.intents[0].type).toBe('DAY_CLOSE');
    expect(p35.intents[0].slots.cashCountedPaise).toBe(420000);
    expect(p35.intents[0].slots.upiTotalPaise).toBe(610000);

    // 36: SET_LICENSE_REMINDER
    const p36 = parseWithRules(golden[35].utterance, 'hi', { today: refDate });
    expect(p36.intents[0].type).toBe('SET_LICENSE_REMINDER');
    expect(p36.intents[0].slots.licenseType).toBe('FSSAI');
    expect(p36.intents[0].slots.dueDate).toBe('2027-03-15');

    // 37: HELPER_EVENT
    const p37 = parseWithRules(golden[36].utterance, 'hi', { today: refDate });
    expect(p37.intents[0].type).toBe('HELPER_EVENT');
    expect(p37.intents[0].slots.helper).toBe('Raju');
    expect(p37.intents[0].slots.type).toBe('advance');
    expect(p37.intents[0].slots.amountPaise).toBe(50000);

    // Execute 2-step voice Day Close (no initial numbers -> asks cash -> asks UPI -> saves!)
    const shop = (await db.shops.toArray())[0];
    const entries = await db.ledgerEntries.toArray();
    const preview = computeDayClosePreview(shop, entries, refDate);
    expect(preview.unverifiedUpiEntries.length).toBeGreaterThan(0);

    const snap = createInitialDialogueSnapshot();
    const dc1 = await processTranscriptTurn(db, snap, 'din ka hisaab band karo', {
      nowDate: refDate,
    });
    expect(dc1.snapshot.state).toBe('AWAITING_SLOT');
    expect(dc1.snapshot.pending?.missingSlot).toBe('dayclose_cash');

    // Provide counted cash 150 rupees less than expected!
    const shortCashRupees = Math.max(0, Math.round((preview.expectedCashPaise - 15000) / 100));
    const dc2 = await processTranscriptTurn(db, dc1.snapshot, String(shortCashRupees), {
      nowDate: refDate,
    });
    expect(dc2.snapshot.state).toBe('AWAITING_SLOT');
    expect(dc2.snapshot.pending?.missingSlot).toBe('dayclose_upi');

    const dc3 = await processTranscriptTurn(
      db,
      dc2.snapshot,
      String(Math.round(preview.expectedUpiPaise / 100)),
      { nowDate: refDate }
    );
    expect(dc3.didSave).toBe(true);
    expect(dc3.speakText).toContain('150');

    // Execute Case 36 (License reminder)
    const t36 = await processTranscriptTurn(db, snap, golden[35].utterance, {
      nowDate: refDate,
    });
    await confirmPendingAction(db, t36.snapshot, { nowDate: refDate });
    const licenses = await db.licenseReminders.toArray();
    expect(licenses.some((l) => l.dueDate === '2027-03-15')).toBe(true);

    await db.delete();
  });

  it('generates GST summary, B2B invoice, Financial Passport, missing-cost queue, and pricing guidance', async () => {
    const db = new BolMunimDB(`test-hisaab-reports-${Date.now()}`);
    const refDate = new Date('2026-11-29T06:00:00.000Z');
    await seedDatabase(db, refDate);

    const [shops, customers, items, entries] = await Promise.all([
      db.shops.toArray(),
      db.customers.toArray(),
      db.items.toArray(),
      db.ledgerEntries.toArray(),
    ]);
    const shop = shops[0];

    const weekReport = computeHisaabReport(entries, items, 'week', refDate);
    expect(weekReport.revenuePaise).toBeGreaterThan(0);
    expect(weekReport.weeklyTrend.length).toBe(7);

    const missingCost = getItemsNeedingCost(items, entries);
    expect(missingCost.map((i) => i.name).sort()).toEqual(['Agarbatti', 'Haldi']);

    // Check DayClose direct commit
    const preview = computeDayClosePreview(shop, entries, refDate);
    const savedDc = await commitDayClose(db, {
      shop,
      countedCashPaise: preview.expectedCashPaise - 15000,
      reportedUpiPaise: preview.expectedUpiPaise,
      nowDate: refDate,
    });
    expect(savedDc.diffCashPaise).toBe(-15000);

    // Pricing guidance on an item with <5% margin
    const lowMarginItems = [
      { ...items[0], costPaise: 4300, sellingPaise: 4400 }, // 2% margin
    ];
    const guidance = getPricingGuidance(lowMarginItems, 15);
    expect(guidance.length).toBe(1);
    expect(guidance[0].suggestedSellingPaise).toBe(Math.round(4300 * 1.15));

    // GST Summary
    const gst = buildGstSummaryReport(shop, entries, items, 'month', refDate);
    expect(gst.totalSalesPaise).toBeGreaterThan(0);
    expect(gst.disclaimer).toContain('tax filing salah nahi');

    // B2B Invoice
    const inv = buildB2BInvoice({
      seq: 1,
      shop,
      customer: customers[0],
      customerGstin: '27ABCDE1234F1Z5',
      lines: [{ item: items[0], qty: 2, unit: 'kg' }],
      dateIso: refDate.toISOString(),
    });
    expect(inv.invoiceNumber).toBe('INV-0001');
    expect(inv.grandTotalPaise).toBe(8800);

    // Financial Passport
    const passport = buildFinancialPassport({
      shop,
      customers,
      items,
      entries,
      nowDate: refDate,
    });
    expect(passport.shopName).toBe('Sai Kirana Store');
    expect(passport.recordConsistencyPct).toBeGreaterThan(80);
    expect(passport.disclaimer).toContain('not a credit rating');

    await db.delete();
  });
});
