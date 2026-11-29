import Anthropic from '@anthropic-ai/sdk';
import { PARSE_RESULT_JSON_SCHEMA } from './llmSchema';

/**
 * Anthropic path of /api/parse, on the official SDK. Server-only: the API key
 * comes from LLM_API_KEY and never reaches the browser.
 *
 * - Structured output (`output_config.format`) constrains the answer to the
 *   ParseResult shape, so slot names always match what the dialogue manager
 *   reads. Zod still validates the values afterwards.
 * - Low effort: this is short extraction on the critical path of a spoken
 *   entry (spec target: speech to confirm card in under 2.5 s).
 * - The system prompt is marked cacheable; the per-request names and
 *   transcript go in the user message so the cached prefix stays stable.
 */

export const DEFAULT_ANTHROPIC_MODEL = 'claude-opus-5-5';

/** Models that accept server-side refusal fallbacks with `fallbacks: "default"`. */
const FALLBACK_CAPABLE = new Set([
  'claude-fable-5-2',
  'claude-fable-5-1',
  'claude-opus-5-5',
  'claude-opus-5',
  'claude-sonnet-5-5',
]);

/** Models that accept `output_config.effort`. Older ones reject it. */
const EFFORT_CAPABLE = /^claude-(fable-5|mythos-5|opus-5|sonnet-5|haiku-5|opus-4-[678])/;

export class LlmUnusableResponseError extends Error {}

export interface AnthropicParseCall {
  client: Anthropic;
  model: string;
  systemPrompt: string;
  userPayload: string;
  timeoutMs?: number;
}

export function createAnthropicClient(apiKey: string): Anthropic {
  return new Anthropic({ apiKey });
}

/** Returns the model's JSON text, or throws if it cannot be used. */
export async function callAnthropicParse({
  client,
  model,
  systemPrompt,
  userPayload,
  timeoutMs = 8000,
}: AnthropicParseCall): Promise<string> {
  const chosenModel = model || DEFAULT_ANTHROPIC_MODEL;
  const useFallbacks = FALLBACK_CAPABLE.has(chosenModel);

  const response = await client.beta.messages.create(
    {
      model: chosenModel,
      // Thinking is always on for current models and counts toward max_tokens,
      // so leave room beyond the small JSON answer.
      max_tokens: 4096,
      system: [{ type: 'text', text: systemPrompt, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: userPayload }],
      output_config: {
        ...(EFFORT_CAPABLE.test(chosenModel) ? { effort: 'low' as const } : {}),
        format: { type: 'json_schema', schema: PARSE_RESULT_JSON_SCHEMA as unknown as Record<string, unknown> },
      },
      ...(useFallbacks
        ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }
        : {}),
    },
    { timeout: timeoutMs, maxRetries: 0 }
  );

  if (response.stop_reason === 'refusal' || response.stop_reason === 'max_tokens') {
    throw new LlmUnusableResponseError(`Anthropic stop_reason ${response.stop_reason}`);
  }
  const text = response.content
    .map((block) => (block.type === 'text' ? block.text : ''))
    .join('')
    .trim();
  if (!text) throw new LlmUnusableResponseError('Anthropic returned no text');
  return text;
}
