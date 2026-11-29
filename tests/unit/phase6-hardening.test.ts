/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi } from 'vitest';
import { BolMunimDB } from '@/db/schema';
import { seedDatabase } from '@/data/seed';
import { ServerLlmProvider } from '@/nlu/llmClient';
import { mergeLedgerEntryRecord, shouldOverwriteByUpdatedAt } from '@/db/sync';
import type { LedgerEntry } from '@/db/types';
import type Anthropic from '@anthropic-ai/sdk';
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
    let calls = 0;
    const create = vi.fn(async () => {
      calls++;
      const text =
        calls === 1
          ? '{bad json'
          : JSON.stringify({
              transcript: golden[39].utterance,
              language: 'ta',
              confidence: 0.94,
              intents: [
                { type: 'ADD_CREDIT', confidence: 0.94, slots: { customer: 'Sharma ji', amountPaise: 35000 } },
              ],
            });
      return { stop_reason: 'end_turn', content: [{ type: 'text', text }] };
    });
    const fakeClient = { beta: { messages: { create } } } as unknown as Anthropic;
    const provider = new ServerLlmProvider('anthropic', 'test-key-only', '', { anthropicClient: fakeClient });
    expect(provider.isConfigured()).toBe(true);

    const parsed = await provider.parse({
      transcript: golden[39].utterance,
      lang_hint: 'ta',
      today: '2026-11-29T06:00:00.000Z',
      context: { customers: ['Sharma ji'], items: [], suppliers: [] },
    });
    expect(calls).toBe(2);
    expect(parsed.intents[0].type).toBe('ADD_CREDIT');
    expect(parsed.intents[0].slots.customer).toBe('Sharma ji');
    expect(parsed.intents[0].slots.amountPaise).toBe(35000);

    // Request shape: current default model, structured output, cached system
    // prompt, and only the transcript + names in the user message.
    const [params, requestOptions] = create.mock.calls[0] as unknown as [
      Record<string, any>,
      Record<string, unknown>,
    ];
    expect(params.model).toBe('claude-opus-5-5');
    expect(params.output_config.format.type).toBe('json_schema');
    expect(params.output_config.effort).toBe('low');
    expect(params.fallbacks).toBe('default');
    expect(params.system[0].cache_control).toEqual({ type: 'ephemeral' });
    expect(params.system[0].text).toContain('ADD_CREDIT');
    expect(Object.keys(JSON.parse(params.messages[0].content)).sort()).toEqual(
      ['context', 'lang_hint', 'today', 'transcript']
    );
    expect(requestOptions).toMatchObject({ timeout: 8000, maxRetries: 0 });
  });

  it('falls back to the rule parser when the model refuses', async () => {
    const create = vi.fn(async () => ({ stop_reason: 'refusal', content: [] }));
    const fakeClient = { beta: { messages: { create } } } as unknown as Anthropic;
    const provider = new ServerLlmProvider('anthropic', 'k', 'claude-haiku-5-5', { anthropicClient: fakeClient });
    const parsed = await provider.parse({
      transcript: 'Sharma ji ke 350 udhaar likho',
      lang_hint: 'hi',
      today: '2026-11-29T06:00:00.000Z',
      context: { customers: ['Sharma ji'], items: [], suppliers: [] },
    });
    expect(parsed.intents[0].type).toBe('ADD_CREDIT');
    expect(parsed.intents[0].slots.amountPaise).toBe(35000);
    // Haiku has no server-side fallback option, so none is requested.
    expect((create.mock.calls[0] as unknown as [Record<string, unknown>])[0].fallbacks).toBeUndefined();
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
