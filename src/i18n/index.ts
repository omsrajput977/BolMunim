import type { Lang } from '@/db/types';
import hi from './hi.json';
import en from './en.json';
import ta from './ta.json';
import kn from './kn.json';
import mr from './mr.json';

export type I18nDict = typeof hi;

export const DICTIONARIES: Record<Lang, I18nDict> = {
  hi,
  en,
  ta: ta as I18nDict,
  kn: kn as I18nDict,
  mr: mr as I18nDict,
};

export const SUPPORTED_LANGS: { code: Lang; nativeName: string; speechCode: string }[] = [
  { code: 'hi', nativeName: 'हिन्दी', speechCode: 'hi-IN' },
  { code: 'en', nativeName: 'English', speechCode: 'en-IN' },
  { code: 'ta', nativeName: 'தமிழ்', speechCode: 'ta-IN' },
  { code: 'kn', nativeName: 'ಕನ್ನಡ', speechCode: 'kn-IN' },
  { code: 'mr', nativeName: 'मराठी', speechCode: 'mr-IN' },
];

function getNestedValue(obj: unknown, keyPath: string): string | undefined {
  const parts = keyPath.split('.');
  let curr: unknown = obj;
  for (const part of parts) {
    if (curr && typeof curr === 'object' && part in curr) {
      curr = (curr as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return typeof curr === 'string' ? curr : undefined;
}

export function t(
  lang: Lang,
  key: string,
  params?: Record<string, string | number>
): string {
  const dict = DICTIONARIES[lang] ?? DICTIONARIES.hi;
  const template =
    getNestedValue(dict, key) ??
    getNestedValue(DICTIONARIES.hi, key) ??
    getNestedValue(DICTIONARIES.en, key) ??
    key;

  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (_, k) => {
    const val = params[k];
    return val !== undefined ? String(val) : `{${k}}`;
  });
}

export function getSpeechLocale(lang: Lang): string {
  return SUPPORTED_LANGS.find((l) => l.code === lang)?.speechCode ?? 'hi-IN';
}
