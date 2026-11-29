import type { Lang } from '@/db/types';
import hi from './hi.json';

export type I18nDict = typeof hi;

/**
 * Hindi (the default) ships in the main bundle. English, Tamil, Kannada and
 * Marathi are separate chunks loaded on demand, so a Hindi shop
 * on a slow phone does not download three scripts it never shows (spec 10.4:
 * home route under 200 KB). Call loadLanguage() before rendering a language;
 * until it arrives t() falls back to Hindi. tests/unit/i18n-coverage keeps
 * every language complete, so the fallback is only for that loading moment.
 */
export const DICTIONARIES: Partial<Record<Lang, I18nDict>> = { hi };

const LOADERS: Record<Exclude<Lang, 'hi'>, () => Promise<{ default: unknown }>> = {
  en: () => import('./en.json'),
  ta: () => import('./ta.json'),
  kn: () => import('./kn.json'),
  mr: () => import('./mr.json'),
};

const pending = new Map<Lang, Promise<void>>();

export function isLanguageLoaded(lang: Lang): boolean {
  return Boolean(DICTIONARIES[lang]);
}

export function loadLanguage(lang: Lang): Promise<void> {
  if (DICTIONARIES[lang]) return Promise.resolve();
  const loader = LOADERS[lang as keyof typeof LOADERS];
  if (!loader) return Promise.resolve();
  let p = pending.get(lang);
  if (!p) {
    p = loader().then((mod) => {
      DICTIONARIES[lang] = mod.default as I18nDict;
    });
    p.catch(() => pending.delete(lang));
    pending.set(lang, p);
  }
  return p;
}

export function loadLanguages(langs: Iterable<Lang>): Promise<void> {
  return Promise.all(Array.from(new Set(langs), (l) => loadLanguage(l))).then(() => undefined);
}

export function loadAllLanguages(): Promise<void> {
  return loadLanguages(['hi', 'en', 'ta', 'kn', 'mr']);
}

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
