import { readFile } from 'fs/promises';
import path from 'path';
import { z } from 'zod';
import type { ParseResult } from '@/db/types';
import type { LlmParseRequest, LlmProvider } from '@/voice/types';
import { normalizeParsedResultSlots, ParseResultSchema } from './schema';
import { parseWithRules } from './ruleParser';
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

/** OpenAI and Gemini over plain HTTP; Anthropic goes through anthropicParser.ts (official SDK). */
async function callUpstreamLlm(
  providerName: string,
  apiKey: string,
  model: string,
  systemPrompt: string,
  userPayload: string
): Promise<string> {
  const signal = AbortSignal.timeout(8000);

  if (providerName === 'openai') {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: model || 'gpt-4o-mini',
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPayload },
        ],
      }),
    });
    if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}`);
    const json = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    return json.choices?.[0]?.message?.content ?? '';
  }

  if (providerName === 'gemini') {
    const chosenModel = model || 'gemini-2.0-flash';
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(chosenModel)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPayload }] }],
          generationConfig: {
            temperature: 0,
            responseMimeType: 'application/json',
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
        const parsedJson = JSON.parse(extractJsonBlock(raw));
        const validated = ParseResultSchema.parse(parsedJson);
        return normalizeParsedResultSlots(validated) as ParseResult;
      } catch {
        if (attempt === 1) break;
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
