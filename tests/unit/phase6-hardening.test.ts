/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi } from 'vitest';
import { BolMunimDB } from '@/db/schema';
import { seedDatabase } from '@/data/seed';
import { ServerLlmProvider } from '@/nlu/llmClient';
import { mergeLedgerEntryRecord, shouldOverwriteByUpdatedAt } from '@/db/sync';
import type { LedgerEntry } from '@/db/types';
import type Anthropic from '@anthropic-ai/sdk';
import { NextRequest } from 'next/server';
import { POST as sttFilePost } from '../../app/api/stt-file/route';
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

  it('supports free-tier Gemini structured output and Groq Whisper/LLM endpoints', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('generativelanguage.googleapis.com')) {
        expect(url).toContain('gemini-2.5-flash');
        expect((init?.headers as Record<string, string>)['x-goog-api-key']).toBe('gem-key');
        const body = JSON.parse(String(init?.body));
        expect(body.generationConfig.responseMimeType).toBe('application/json');
        expect(body.generationConfig.responseJsonSchema).toBeDefined();
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        transcript: 'Sharma ji 350 credit',
                        language: 'en',
                        confidence: 0.93,
                        intents: [
                          {
                            type: 'ADD_CREDIT',
                            confidence: 0.93,
                            slots: { customer: 'Sharma ji', amountPaise: 35000 },
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url === 'https://api.groq.com/openai/v1/chat/completions') {
        const body = JSON.parse(String(init?.body));
        expect(body.model).toBe('llama-3.3-70b-versatile');
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    transcript: 'Sharma ji 200 paid',
                    language: 'en',
                    confidence: 0.92,
                    intents: [
                      {
                        type: 'RECORD_PAYMENT',
                        confidence: 0.92,
                        slots: { customer: 'Sharma ji', amountPaise: 20000, mode: 'cash' },
                      },
                    ],
                  }),
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url === 'https://api.groq.com/openai/v1/audio/transcriptions') {
        return new Response(JSON.stringify({ text: 'दो किलो चीनी भेज दो' }), { status: 200 });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    vi.stubGlobal('fetch', fetchMock);
    const prevSttProv = process.env.STT_FILE_PROVIDER;
    const prevSttKey = process.env.STT_FILE_API_KEY;
    try {
      const gem = new ServerLlmProvider('gemini', 'gem-key', '');
      const gemParsed = await gem.parse({
        transcript: 'Sharma ji 350 credit',
        lang_hint: 'en',
        today: '2026-11-29T06:00:00.000Z',
        context: { customers: ['Sharma ji'], items: [], suppliers: [] },
      });
      expect(gemParsed.intents[0].type).toBe('ADD_CREDIT');
      expect(gemParsed.intents[0].slots.amountPaise).toBe(35000);

      const groq = new ServerLlmProvider('groq', 'groq-key', '');
      const groqParsed = await groq.parse({
        transcript: 'Sharma ji 200 paid',
        lang_hint: 'en',
        today: '2026-11-29T06:00:00.000Z',
        context: { customers: ['Sharma ji'], items: [], suppliers: [] },
      });
      expect(groqParsed.intents[0].type).toBe('RECORD_PAYMENT');
      expect(groqParsed.intents[0].slots.amountPaise).toBe(20000);

      process.env.STT_FILE_PROVIDER = 'groq';
      process.env.STT_FILE_API_KEY = 'groq-key';
      const fd = new FormData();
      fd.append('audio', new Blob(['fake-audio'], { type: 'audio/webm' }), 'note.webm');
      fd.append('lang', 'hi');
      const req = new NextRequest('http://localhost:3000/api/stt-file', {
        method: 'POST',
        body: fd,
      });
      const res = await sttFilePost(req);
      const json = (await res.json()) as { ok: boolean; data?: { transcript: string } };
      expect(res.status).toBe(200);
      expect(json.ok).toBe(true);
      expect(json.data?.transcript).toBe('दो किलो चीनी भेज दो');
    } finally {
      vi.unstubAllGlobals();
      if (prevSttProv === undefined) delete process.env.STT_FILE_PROVIDER;
      else process.env.STT_FILE_PROVIDER = prevSttProv;
      if (prevSttKey === undefined) delete process.env.STT_FILE_API_KEY;
      else process.env.STT_FILE_API_KEY = prevSttKey;
    }
  });
});
