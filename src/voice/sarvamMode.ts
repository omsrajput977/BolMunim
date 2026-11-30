import type { Lang } from '@/db/types';

/**
 * Output mode per shop language. The rule parser reads Roman Hinglish and
 * English, so Hindi/Marathi come back transliterated ("sharma ji ne 200
 * diye") and, without an LLM key, Tamil/Kannada come back in English, which
 * the parser also understands. With an LLM key those keep native script.
 */
export function sarvamModeFor(lang: Lang, hasLlm: boolean): string {
  if (lang === 'hi' || lang === 'mr') return 'translit';
  if (lang === 'ta' || lang === 'kn') return hasLlm ? 'codemix' : 'translate';
  return 'transcribe';
}
