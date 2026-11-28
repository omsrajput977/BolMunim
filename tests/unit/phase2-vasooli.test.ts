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
  computeVasooliMetrics,
  determineReminderTone,
  generateReminderDrafts,
  getEligibleReminderCustomers,
  isQuietHours,
  renderReminderMessage,
  updateReminderStatus,
} from '@/domain/vasooli';
import { getCustomerBalancePaise, getGrossProfitSummary, getNetProfitPaise } from '@/domain/ledger';
import golden from '../golden-utterances.json';

describe('Phase 2: Bol-Vasooli Golden 18-22, Eligibility, Quiet Hours, Weekly Cap & Templates', () => {
  it('passes Golden Utterances 18 to 22 through RuleParser and Dialogue Manager', async () => {
    const db = new BolMunimDB(`test-vasooli-golden-${Date.now()}`);
    const refDate = new Date('2026-11-29T06:00:00.000Z'); // 11:30 AM IST (outside quiet hours)
    await seedDatabase(db, refDate);

    // Case 18: SEND_REMINDERS minDays 7
    const p18 = parseWithRules(golden[17].utterance, 'hi', { today: refDate });
    expect(p18.intents[0].type).toBe('SEND_REMINDERS');
    expect(p18.intents[0].slots.minDays).toBe(7);

    // Case 19: PROMISE_TO_PAY next Friday
    const p19 = parseWithRules(golden[18].utterance, 'hi', { today: refDate });
    expect(p19.intents[0].type).toBe('PROMISE_TO_PAY');
    expect(p19.intents[0].slots.date).toBe('2026-12-04');

    // Case 20: OPT_OUT_REMINDERS
    const p20 = parseWithRules(golden[19].utterance, 'hi', { today: refDate });
    expect(p20.intents[0].type).toBe('OPT_OUT_REMINDERS');

    // Case 21: SET_CREDIT_LIMIT
    const p21 = parseWithRules(golden[20].utterance, 'hi', { today: refDate });
    expect(p21.intents[0].type).toBe('SET_CREDIT_LIMIT');
    expect(p21.intents[0].slots.amountPaise).toBe(100000);

    // Case 22: WRITE_OFF
    const p22 = parseWithRules(golden[21].utterance, 'hi', { today: refDate });
    expect(p22.intents[0].type).toBe('WRITE_OFF');
    expect(p22.intents[0].slots.amountPaise).toBe(30000);

    // Execute Case 22 (Write-off Gupta ji Rs. 300) via Dialogue Manager
    const snap = createInitialDialogueSnapshot();
    const turn22 = await processTranscriptTurn(db, snap, golden[21].utterance, {
      nowDate: refDate,
    });
    expect(turn22.snapshot.state).toBe('AWAITING_CONFIRM');
    const saved22 = await confirmPendingAction(db, turn22.snapshot, { nowDate: refDate });
    expect(saved22.didSave).toBe(true);

    const gupta = (await db.customers.toArray()).find((c) => c.name === 'Gupta ji')!;
    const entries = await db.ledgerEntries.toArray();
    expect(getCustomerBalancePaise(entries, gupta.id)).toBe(0);

    // Verify write-off reduces net profit
    const itemsMap = new Map((await db.items.toArray()).map((it) => [it.id, it]));
    const gross = getGrossProfitSummary(entries, itemsMap);
    const net = getNetProfitPaise(gross.knownProfitPaise, entries);
    const withoutWriteOffNet = getNetProfitPaise(
      gross.knownProfitPaise,
      entries.filter((e) => e.type !== 'WRITE_OFF')
    );
    expect(withoutWriteOffNet - net).toBe(30000);

    // Execute Case 20 (Opt-out Verma ji) via Dialogue Manager
    const turn20 = await processTranscriptTurn(db, snap, golden[19].utterance, {
      nowDate: refDate,
    });
    await confirmPendingAction(db, turn20.snapshot, { nowDate: refDate });
    const verma = (await db.customers.toArray()).find((c) => c.name === 'Verma ji')!;
    expect(verma.remindersOptOut).toBe(true);

    await db.delete();
  });

  it('enforces eligibility (opt-out, promise date, weekly cap, quiet hours) and Level 1 / Level 2 templates in all 5 languages', async () => {
    const db = new BolMunimDB(`test-vasooli-rules-${Date.now()}`);
    const refDate = new Date('2026-11-29T06:00:00.000Z'); // 11:30 AM IST
    await seedDatabase(db, refDate);

    // Quiet hours check (IST 22:30 = UTC 17:00)
    expect(isQuietHours(new Date('2026-11-29T17:00:00.000Z'))).toBe(true);
    expect(isQuietHours(new Date('2026-11-29T06:00:00.000Z'))).toBe(false);

    const shop = (await db.shops.toArray())[0];
    const customers = await db.customers.toArray();
    const entries = await db.ledgerEntries.toArray();

    // 7+ days overdue in seed: Sharma ji (12d), Gupta ji (25d), Patil kaka (18d), Khan bhai (9d)
    const eligible7 = getEligibleReminderCustomers({
      customers,
      entries,
      reminders: [],
      nowDate: refDate,
      minDays: 7,
      maxRemindersPerWeek: 1,
    });
    expect(eligible7.map((e) => e.customer.name).sort()).toEqual([
      'Gupta ji',
      'Khan bhai',
      'Patil kaka',
      'Sharma ji',
    ]);

    // Verma ji has a promiseToPay for coming Friday, so even with minDays=0 he is paused!
    const eligibleAll = getEligibleReminderCustomers({
      customers,
      entries,
      reminders: [],
      nowDate: refDate,
      minDays: 0,
    });
    expect(eligibleAll.some((e) => e.customer.name === 'Verma ji')).toBe(false);

    // Generate drafts & mark Sharma ji sent
    const { drafts } = await generateReminderDrafts(db, {
      minDays: 7,
      nowDate: refDate,
    });
    expect(drafts.length).toBe(4);
    const sharmaDraft = drafts.find(
      (d) =>
        customers.find((c) => c.id === d.customerId)?.name === 'Sharma ji'
    )!;
    expect(sharmaDraft.text).toContain('Sai Kirana Store');
    expect(sharmaDraft.text).toContain('upi://pay?');
    expect(sharmaDraft.tone).toBe(1);

    await updateReminderStatus(db, sharmaDraft.id, 'SENT_MARKED');

    // Second run within same week respects weekly cap (Sharma ji excluded)
    const { drafts: secondRun } = await generateReminderDrafts(db, {
      minDays: 7,
      nowDate: new Date(refDate.getTime() + 3600000),
    });
    expect(secondRun.length).toBe(3);

    // 8 days later, Sharma ji gets Level 2 firm-but-polite reminder
    const eightDaysLater = new Date(refDate.getTime() + 8 * 86400000);
    const allReminders = await db.reminders.toArray();
    const sharmaCust = customers.find((c) => c.name === 'Sharma ji')!;
    expect(determineReminderTone(sharmaCust.id, allReminders, eightDaysLater)).toBe(2);

    // Render Level 1 and Level 2 in all 5 languages
    for (const lang of ['hi', 'en', 'ta', 'kn', 'mr'] as const) {
      const msg1 = renderReminderMessage({
        shop,
        customer: { ...sharmaCust, language: lang },
        amountPaise: 50000,
        oldestUnpaidAt: refDate.toISOString(),
        tone: 1,
        nowDate: refDate,
      });
      const msg2 = renderReminderMessage({
        shop,
        customer: { ...sharmaCust, language: lang },
        amountPaise: 50000,
        oldestUnpaidAt: refDate.toISOString(),
        tone: 2,
        nowDate: refDate,
      });
      expect(msg1).toContain('500');
      expect(msg2).toContain('500');
      expect(msg1).not.toContain('{');
      expect(msg2).not.toContain('{');
    }

    // Metrics sanity
    const metrics = computeVasooliMetrics(customers, entries, refDate, 7);
    expect(metrics.totalReceivablePaise).toBe(240000); // 500+150+300+800+250+400 = 2400
    expect(metrics.overduePaise).toBe(185000); // 500+300+800+250 = 1850

    await db.delete();
  });
});
