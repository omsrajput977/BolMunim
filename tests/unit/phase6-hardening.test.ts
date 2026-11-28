import { describe, expect, it, vi } from 'vitest';
import { BolMunimDB } from '@/db/schema';
import { seedDatabase } from '@/data/seed';
import { ServerLlmProvider } from '@/nlu/llmClient';
import { mergeLedgerEntryRecord, shouldOverwriteByUpdatedAt } from '@/db/sync';
import type { LedgerEntry } from '@/db/types';
import golden from '../golden-utterances.json';

describe('Phase 6: LLM Fallback, Sync Conflict Merge, and Privacy/Basic Mode', () => {
  it('falls back to RuleParser in Basic mode when LLM_API_KEY is absent', async () => {
    const provider = new ServerLlmProvider('anthropic', '', '');
    expect(provider.isConfigured()).toBe(false);

    const res = await provider.parse({
      transcript: 'Sharma ji ke 350 udhaar likho',
      lang_hint: 'hi',
      today: '2026-11-29T06:00:00.000Z',
      context: { customers: ['Sharma ji'], items: ['Cheeni'], suppliers: [] },
    });
    expect(res.intents[0].type).toBe('ADD_CREDIT');
    expect(res.intents[0].slots.amountPaise).toBe(35000);
  });

  it('validates LLM JSON output, retries once on schema error, and parses Golden #40 Tamil utterance', async () => {
    const provider = new ServerLlmProvider('anthropic', 'test-key-only', 'claude-test');
    expect(provider.isConfigured()).toBe(true);

    let calls = 0;
    const fetchMock = vi.fn(async () => {
      calls++;
      if (calls === 1) {
        // Invalid JSON first attempt triggers retry once
        return {
          ok: true,
          json: async () => ({ content: [{ text: '{bad json' }] }),
        } as Response;
      }
      return {
        ok: true,
        json: async () => ({
          content: [
            {
              text: JSON.stringify({
                transcript: golden[39].utterance,
                language: 'ta',
                confidence: 0.94,
                intents: [
                  {
                    type: 'ADD_CREDIT',
                    confidence: 0.94,
                    slots: { customer: 'Sharma ji', amount_paise: 35000 },
                  },
                ],
              }),
            },
          ],
        }),
      } as Response;
    });

    const prevFetch = globalThis.fetch;
    globalThis.fetch = fetchMock;
    try {
      const parsed = await provider.parse({
        transcript: golden[39].utterance,
        lang_hint: 'ta',
        today: '2026-11-29T06:00:00.000Z',
        context: { customers: ['Sharma ji'], items: [], suppliers: [] },
      });
      expect(calls).toBe(2);
      expect(parsed.intents[0].type).toBe('ADD_CREDIT');
      expect(parsed.intents[0].slots.amountPaise).toBe(35000);
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('merges ledger entries immutably with reversedBy union and non-ledger rows with LWW', async () => {
    const base: LedgerEntry = {
      id: 'e1',
      groupId: 'g1',
      type: 'CREDIT_GIVEN',
      amountPaise: 35000,
      mode: 'credit',
      customerId: 'c1',
      at: '2026-11-29T06:00:00.000Z',
      enteredBy: 'owner',
    };
    const merged = mergeLedgerEntryRecord(base, {
      ...base,
      reversedBy: 'rev1',
    });
    expect(merged.reversedBy).toBe('rev1');

    expect(
      shouldOverwriteByUpdatedAt(
        { updatedAt: '2026-11-29T06:00:00.000Z' },
        { updatedAt: '2026-11-29T07:00:00.000Z' }
      )
    ).toBe(true);
    expect(
      shouldOverwriteByUpdatedAt(
        { updatedAt: '2026-11-29T08:00:00.000Z' },
        { updatedAt: '2026-11-29T07:00:00.000Z' }
      )
    ).toBe(false);

    // Offline PendingVoice stays queued/processed without auto-committing to ledger
    const db = new BolMunimDB(`test-phase6-${Date.now()}`);
    await seedDatabase(db, new Date('2026-11-29T06:00:00.000Z'));
    const ledgerCountBefore = await db.ledgerEntries.count();
    await db.pendingVoices.put({
      id: 'pv1',
      blob: new Blob(['audio'], { type: 'audio/webm' }),
      lang: 'hi',
      createdAt: '2026-11-29T06:01:00.000Z',
      status: 'processed',
      transcript: 'Sharma ji ke 100 udhaar likho',
    });
    expect(await db.ledgerEntries.count()).toBe(ledgerCountBefore);
    await db.delete();
  });
});
