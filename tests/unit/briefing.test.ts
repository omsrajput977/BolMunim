import { describe, expect, it } from 'vitest';
import { BolMunimDB } from '@/db/schema';
import { seedDatabase } from '@/data/seed';
import { parseWithRules } from '@/nlu/ruleParser';
import { createInitialDialogueSnapshot, processTranscriptTurn } from '@/dialogue/stateMachine';
import {
  buildDailyBriefing,
  consumeDailyUrgentAlert,
  daysBetweenIstDates,
  istDateString,
  renderBriefing,
  renderUrgentAlert,
} from '@/domain/briefing';

// 11:30 IST. Seed: Bread expires tomorrow, Dahi in 2 days, Maggi and Good Day
// are low, FSSAI is due in 20 days.
const NOW = new Date('2026-11-29T06:00:00.000Z');

async function seeded(name: string) {
  const db = new BolMunimDB(`${name}-${Date.now()}-${Math.random()}`);
  await seedDatabase(db, NOW);
  return db;
}

describe('morning briefing', () => {
  it('recognises "Aaj ka hisaab shuru" in Roman and Devanagari', () => {
    for (const u of ['Aaj ka hisaab shuru', 'आज का हिसाब शुरू', 'din shuru karo']) {
      expect(parseWithRules(u, 'hi').intents[0].type).toBe('DAY_BRIEFING');
    }
    // Must not swallow day close.
    expect(parseWithRules('din ka hisaab band karo', 'hi').intents[0].type).toBe('DAY_CLOSE');
  });

  it('summarises credit, low stock and urgent expiry from the shared ledger', async () => {
    const db = await seeded('brief');
    const b = buildDailyBriefing({
      customers: await db.customers.toArray(),
      entries: await db.ledgerEntries.toArray(),
      items: await db.items.toArray(),
      movements: await db.stockMovements.toArray(),
      batches: await db.stockBatches.toArray(),
      licences: await db.licenseReminders.toArray(),
      nowDate: NOW,
      overdueAfterDays: 7,
    });
    expect(b.pendingPaise).toBe(240000); // 500+150+300+800+250+400 rupees
    expect(b.lowStock).toEqual(expect.arrayContaining(['Maggi', 'Good Day biscuit']));
    expect(b.expiring).toEqual([
      { name: 'Bread', daysLeft: 1 },
      { name: 'Dahi', daysLeft: 2 },
    ]);
    expect(b.licences).toEqual([]); // 20 days out: not a reminder day yet

    const en = renderBriefing('en', b);
    expect(en).toContain('Rs 2,400');
    expect(en).toContain('Bread tomorrow');
    expect(renderUrgentAlert('hi', b)).toContain('Bread कल');
    await db.delete();
  });

  it('speaks the briefing as a query without saving anything', async () => {
    const db = await seeded('brief-dialogue');
    const before = await db.ledgerEntries.count();
    const res = await processTranscriptTurn(db, createInitialDialogueSnapshot(), 'Aaj ka hisaab shuru', {
      nowDate: NOW,
    });
    expect(res.didSave).toBe(false);
    expect(res.snapshot.state).toBe('SPEAKING');
    expect(res.speakText).toContain('2,400');
    expect(await db.ledgerEntries.count()).toBe(before);
    await db.delete();
  });

  it('gives the urgent alert once per IST day', async () => {
    const db = await seeded('brief-once');
    expect(await consumeDailyUrgentAlert(db, 'en', NOW)).toContain('Bread tomorrow');
    expect(await consumeDailyUrgentAlert(db, 'en', NOW)).toBe('');
    const nextDay = new Date(NOW.getTime() + 24 * 3600 * 1000);
    expect(await consumeDailyUrgentAlert(db, 'en', nextDay)).toContain('Bread today');
    await db.delete();
  });

  it('computes IST date and licence daysLeft cleanly across late-night UTC boundary (01:30 IST)', () => {
    const lateUtc = new Date('2026-11-29T20:00:00.000Z'); // 01:30 IST on 2026-11-30
    expect(lateUtc.toISOString().slice(0, 10)).toBe('2026-11-29');
    expect(istDateString(lateUtc)).toBe('2026-11-30');
    expect(daysBetweenIstDates(istDateString(lateUtc), '2026-12-05')).toBe(5);
  });
});
