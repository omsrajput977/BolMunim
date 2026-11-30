import { readFile } from 'fs/promises';
import path from 'path';
import { z } from 'zod';
import type { ParseResult } from '@/db/types';
import type { LlmParseRequest, LlmProvider } from '@/voice/types';
import { normalizeParsedResultSlots, ParseResultSchema } from './schema';
import { parseWithRules } from './ruleParser';
import { normalizeUtterance, phoneticKey } from './normaliser';
import { PARSE_RESULT_JSON_SCHEMA } from './llmSchema';
import type Anthropic from '@anthropic-ai/sdk';
import { callAnthropicParse, createAnthropicClient } from './anthropicParser';

export const ParseRequestBodySchema = z.object({
  transcript: z.string().min(1).max(600),
  lang_hint: z.enum(['hi', 'en', 'ta', 'kn', 'mr']).default('hi'),
  today: z.string().min(8).max(40),
  context: z.object({
    customers: z.array(z.string().max(80)).max(50).default([]),
    items: z.array(z.string().max(80)).max(80).default([]),
    suppliers: z.array(z.string().max(80)).max(30).default([]),
  }),
});

let cachedSystemPrompt: string | null = null;
async function getSystemPrompt(): Promise<string> {
  if (cachedSystemPrompt) return cachedSystemPrompt;
  try {
    const p = path.join(process.cwd(), 'prompts', 'parse.system.md');
    cachedSystemPrompt = await readFile(p, 'utf-8');
  } catch {
    cachedSystemPrompt =
      'Convert shopkeeper utterance into strict ParseResult JSON only. Never invent amounts or names.';
  }
  return cachedSystemPrompt;
}

function extractJsonBlock(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) return fenced[1].trim();
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

async function callOpenAiCompatibleChat(config: {
  url: string;
  label: string;
  apiKey: string;
  model: string;
  systemPrompt: string;
  userPayload: string;
  signal: AbortSignal;
}): Promise<string> {
  const res = await fetch(config.url, {
    method: 'POST',
    signal: config.signal,
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: config.model,
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: config.systemPrompt },
        { role: 'user', content: config.userPayload },
      ],
    }),
  });
  if (!res.ok) throw new Error(`${config.label} HTTP ${res.status}`);
  const json = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  return json.choices?.[0]?.message?.content ?? '';
}

/** OpenAI, Groq, and Gemini over plain HTTP; Anthropic goes through anthropicParser.ts (official SDK). */
async function callUpstreamLlm(
  providerName: string,
  apiKey: string,
  model: string,
  systemPrompt: string,
  userPayload: string
): Promise<string> {
  const signal = AbortSignal.timeout(8000);

  if (providerName === 'openai' || providerName === 'groq') {
    const isGroq = providerName === 'groq';
    return callOpenAiCompatibleChat({
      url: isGroq
        ? 'https://api.groq.com/openai/v1/chat/completions'
        : 'https://api.openai.com/v1/chat/completions',
      label: isGroq ? 'Groq' : 'OpenAI',
      apiKey,
      model: model || (isGroq ? 'llama-3.3-70b-versatile' : 'gpt-4o-mini'),
      systemPrompt,
      userPayload,
      signal,
    });
  }

  if (providerName === 'sarvam') {
    // Sarvam chat (sarvam-105b): same key as Sarvam speech-to-text. Reasoning
    // off for a fast, JSON-only answer; thinking would also eat max_tokens.
    const res = await fetch('https://api.sarvam.ai/v1/chat/completions', {
      method: 'POST',
      // The owner is waiting at the counter: fail fast to the rule parser.
      signal: AbortSignal.timeout(6_000),
      headers: { 'api-subscription-key': apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        // sarvam-105b with reasoning off: the -conversations variant is faster
        // but dropped entries and filled unrelated slots in testing.
        model: model || 'sarvam-105b',
        temperature: 0.1,
        max_tokens: 900,
        reasoning_effort: null,
        // json_object, not json_schema: with the full union schema the model
        // filled slots from unrelated intents.
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPayload },
        ],
      }),
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 300);
      throw new Error(`Sarvam chat HTTP ${res.status} ${detail}`);
    }
    const json = (await res.json()) as { choices?: { message?: { content?: string | null } }[] };
    return json.choices?.[0]?.message?.content ?? '';
  }

  if (providerName === 'gemini') {
    const chosenModel = model || 'gemini-2.5-flash';
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(chosenModel)}:generateContent`,
      {
        method: 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPayload }] }],
          generationConfig: {
            temperature: 0,
            responseMimeType: 'application/json',
            responseJsonSchema: PARSE_RESULT_JSON_SCHEMA,
          },
        }),
      }
    );
    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
    const json = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    return json.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
  }

  throw new Error(`Unknown LLM_PROVIDER ${providerName}`);
}

type ItemLine = { name?: string };

/**
 * Models that are not schema-constrained answer with the right meaning in a
 * slightly different shape, e.g. {intents:[{intent:"PROMISE_TO_PAY",
 * confidence:0.9, customer:"Verma ji", date:"…"}]}. Map that onto ParseResult
 * and echo the fields the app already knows.
 */
export function coerceLlmShape(
  raw: Record<string, unknown>,
  request: { transcript: string; lang_hint: string }
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...raw };
  if (typeof out.transcript !== 'string') out.transcript = request.transcript;
  if (typeof out.language !== 'string') out.language = request.lang_hint;
  const list = Array.isArray(out.intents) ? out.intents : out.intent ? [out] : [];
  const intents = (list as Record<string, unknown>[]).map((it) => {
    const type = (it.type ?? it.intent) as string | undefined;
    const confidence = typeof it.confidence === 'number' ? it.confidence : 0.85;
    let slots = it.slots as Record<string, unknown> | undefined;
    if (!slots || typeof slots !== 'object') {
      const rest: Record<string, unknown> = { ...it };
      for (const k of ['type', 'intent', 'confidence', 'slots', 'needsClarification']) delete rest[k];
      slots = rest;
    }
    return { type, confidence, slots };
  });
  out.intents = intents;
  const nc = out.needsClarification as Record<string, unknown> | null | undefined;
  if (nc && typeof nc === 'object' && typeof nc.slot === 'string') {
    if (typeof nc.question_key !== 'string') {
      nc.question_key = nc.slot === 'amount' ? 'replies.ask_amount' : 'replies.ask_customer';
    }
  } else {
    delete out.needsClarification;
  }
  if (typeof out.confidence !== 'number') {
    out.confidence = intents.length
      ? intents.reduce((a, i) => a + i.confidence, 0) / intents.length
      : 0.2;
  }
  return out;
}

/**
 * A model may "helpfully" add things nobody said. Every entry is read back to
 * the owner, but a wrong line still costs trust, so:
 * - drop item lines whose name was not spoken (e.g. 'Cheeni' for "saamaan");
 * - drop a sale without an amount that only repeats the items of a credit
 *   entry in the same sentence ("le gaye, 260 ka hua, baad mein denge").
 */
export function guardLlmResult(result: ParseResult, transcript: string): ParseResult {
  const spoken = phoneticKey(normalizeUtterance(transcript).normalized);
  const wasSpoken = (name: unknown) => {
    if (typeof name !== 'string' || !name.trim()) return false;
    const key = phoneticKey(name);
    if (!key) return true; // non-Latin names: cannot check, keep
    return key.split(' ').some((part) => part.length >= 3 && spoken.includes(part.slice(0, 3)));
  };

  let intents = result.intents.map((intent) => {
    const slots = { ...intent.slots } as Record<string, unknown>;
    for (const field of ['items', 'lines'] as const) {
      const list = slots[field];
      if (Array.isArray(list)) {
        const kept = (list as ItemLine[]).filter((l) => wasSpoken(l?.name));
        if (kept.length > 0) slots[field] = kept;
        else delete slots[field];
      }
    }
    return { ...intent, slots } as typeof intent;
  });

  const creditItems = new Set(
    intents
      .filter((i) => i.type === 'ADD_CREDIT')
      .flatMap((i) => ((i.slots as Record<string, unknown>).items as ItemLine[] | undefined) ?? [])
      .map((l) => (l.name ?? '').toLowerCase())
  );
  if (creditItems.size > 0 && intents.length > 1) {
    intents = intents.filter((i) => {
      if (i.type !== 'RECORD_SALE') return true;
      const slots = i.slots as Record<string, unknown>;
      if (typeof slots.amountPaise === 'number' && slots.amountPaise > 0) return true;
      const names = ((slots.items as ItemLine[] | undefined) ?? []).map((l) => (l.name ?? '').toLowerCase());
      return !names.every((n) => creditItems.has(n));
    });
  }
  // Same goods logged as both a sale and udhaar: it is udhaar.
  const creditAmounts = new Set<unknown>(
    intents
      .filter((i) => i.type === 'ADD_CREDIT')
      .map((i) => (i.slots as Record<string, unknown>).amountPaise)
      .filter((a) => typeof a === 'number')
  );
  if (creditAmounts.size > 0) {
    intents = intents.filter(
      (i) => i.type !== 'RECORD_SALE' || !creditAmounts.has((i.slots as Record<string, unknown>).amountPaise)
    );
  }
  // A sale with neither items nor an amount is noise next to a real entry.
  if (intents.length > 1) {
    intents = intents.filter((i) => {
      if (i.type !== 'RECORD_SALE') return true;
      const slots = i.slots as Record<string, unknown>;
      const hasItems = Array.isArray(slots.items) && slots.items.length > 0;
      return hasItems || (typeof slots.amountPaise === 'number' && slots.amountPaise > 0);
    });
  }
  if (intents.length === 0) return result;
  return { ...result, intents };
}

export class ServerLlmProvider implements LlmProvider {
  readonly name: string;
  private readonly apiKey: string;
  private readonly model: string;

  private anthropicClient: Anthropic | null;

  constructor(
    provider = process.env.LLM_PROVIDER || 'anthropic',
    apiKey = process.env.LLM_API_KEY || '',
    model = process.env.LLM_MODEL || '',
    options: { anthropicClient?: Anthropic } = {}
  ) {
    this.name = provider.trim().toLowerCase() || 'anthropic';
    this.apiKey = apiKey.trim();
    this.model = model.trim();
    this.anthropicClient = options.anthropicClient ?? null;
  }

  private async callModel(systemPrompt: string, userPayload: string): Promise<string> {
    if (this.name === 'anthropic') {
      this.anthropicClient ??= createAnthropicClient(this.apiKey);
      return callAnthropicParse({
        client: this.anthropicClient,
        model: this.model,
        systemPrompt,
        userPayload,
      });
    }
    return callUpstreamLlm(this.name, this.apiKey, this.model, systemPrompt, userPayload);
  }

  isConfigured(): boolean {
    return this.apiKey.length > 0;
  }

  async parse(request: LlmParseRequest): Promise<ParseResult> {
    if (!this.isConfigured()) {
      return parseWithRules(request.transcript, request.lang_hint, {
        customers: request.context.customers,
        items: request.context.items,
        suppliers: request.context.suppliers,
        today: new Date(request.today),
      });
    }

    const systemPrompt = await getSystemPrompt();
    // Privacy guard: send ONLY transcript, lang_hint, today, and entity names
    const userPayload = JSON.stringify({
      transcript: request.transcript,
      lang_hint: request.lang_hint,
      today: request.today,
      context: {
        customers: request.context.customers.slice(0, 50),
        items: request.context.items.slice(0, 80),
        suppliers: request.context.suppliers.slice(0, 30),
      },
    });

    // Try up to 2 times (retry once on Zod schema failure per Section 7.3)
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const raw = await this.callModel(systemPrompt, userPayload);
        const parsedJson = JSON.parse(extractJsonBlock(raw)) as Record<string, unknown>;
        const validated = ParseResultSchema.parse(coerceLlmShape(parsedJson, request));
        return guardLlmResult(
          normalizeParsedResultSlots(validated) as ParseResult,
          request.transcript
        );
      } catch (err) {
        if (process.env.NODE_ENV === 'development') {
          console.warn('[voice] llm attempt failed', this.name, String(err).slice(0, 400));
        }
        // Retry only a malformed answer; a slow or failing service gets the
        // rule parser now instead of making the owner wait twice as long.
        const name = err instanceof Error ? err.name : '';
        if (attempt === 1 || name === 'TimeoutError' || name === 'AbortError' || /HTTP \d/.test(String(err))) break;
      }
    }

    // Fallback to deterministic rule parser
    return parseWithRules(request.transcript, request.lang_hint, {
      customers: request.context.customers,
      items: request.context.items,
      suppliers: request.context.suppliers,
      today: new Date(request.today),
    });
  }
}
