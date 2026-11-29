import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'fs';
import path from 'path';
import { DICTIONARIES } from '@/i18n';
import type { Lang } from '@/db/types';

const LANGS: Lang[] = ['hi', 'en', 'ta', 'kn', 'mr'];

function flatKeys(obj: unknown, prefix = ''): string[] {
  if (!obj || typeof obj !== 'object') return [];
  return Object.entries(obj as Record<string, unknown>).flatMap(([k, v]) =>
    typeof v === 'object' && v !== null ? flatKeys(v, `${prefix}${k}.`) : [`${prefix}${k}`]
  );
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(name) ? [full] : [];
  });
}

const root = path.resolve(__dirname, '../..');
const files = [...sourceFiles(path.join(root, 'app')), ...sourceFiles(path.join(root, 'src'))];
const usedKeys = new Set<string>();
for (const file of files) {
  const src = readFileSync(file, 'utf8');
  // t(lang, 'some.key') with a literal key
  for (const m of src.matchAll(/\bt\(\s*[\w.?]+\s*,\s*'([a-z_]+(?:\.[A-Za-z_]+)+)'/g)) usedKeys.add(m[1]);
}

describe('translations', () => {
  it('every language has exactly the same keys as English', () => {
    const en = new Set(flatKeys(DICTIONARIES.en).filter((k) => !k.startsWith('_meta')));
    for (const lang of LANGS) {
      const keys = new Set(flatKeys(DICTIONARIES[lang]).filter((k) => !k.startsWith('_meta')));
      expect([...en].filter((k) => !keys.has(k)), `${lang} is missing`).toEqual([]);
      expect([...keys].filter((k) => !en.has(k)), `${lang} has extra`).toEqual([]);
    }
  });

  it('every literal key used in the code exists', () => {
    const en = new Set(flatKeys(DICTIONARIES.en));
    expect(usedKeys.size).toBeGreaterThan(200);
    expect([...usedKeys].filter((k) => !en.has(k))).toEqual([]);
  });

  it('keys built at runtime from stored values exist', () => {
    const en = new Set(flatKeys(DICTIONARIES.en));
    const dynamic = [
      ...['CREDIT_GIVEN', 'PAYMENT_RECEIVED', 'SALE', 'EXPENSE', 'PERSONAL_WITHDRAWAL', 'SUPPLIER_PURCHASE', 'SUPPLIER_PAYMENT', 'WRITE_OFF', 'HELPER_ADVANCE'].map((x) => `labels.entry.${x}`),
      ...['rent', 'electricity', 'salary', 'transport', 'other'].map((x) => `labels.category.${x}`),
      ...['cash', 'upi', 'credit', 'owner', 'helper'].map((x) => `common.${x}`),
      ...['NEW', 'CONFIRMED', 'PACKED', 'OUT_FOR_DELIVERY', 'DELIVERED', 'PAID', 'CANCELLED'].map((x) => `order.status.${x}`),
      ...['owner_voice', 'voice_note', 'public_link', 'sample'].map((x) => `order.source.${x}`),
      ...['DRAFT', 'SENT', 'PARTIALLY_RECEIVED', 'RECEIVED'].map((x) => `stock.order_status.${x}`),
      ...['FSSAI', 'SHOP_ACT', 'TRADE', 'GST', 'OTHER'].map((x) => `hisaab.licence_type.${x}`),
      ...['saved', 'cancelled', 'error', 'query'].map((x) => `settings.log_outcome.${x}`),
      ...['unsupported', 'no_speech', 'blocked', 'insecure', 'network', 'no_mic', 'generic'].map((x) => `mic_errors.${x}`),
    ];
    expect(dynamic.filter((k) => !en.has(k))).toEqual([]);
  });

  it('templates keep the same {placeholders} in every language', () => {
    const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
    const get = (lang: Lang, key: string) =>
      key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], DICTIONARIES[lang]);
    const mismatched: string[] = [];
    for (const key of flatKeys(DICTIONARIES.en)) {
      const en = get('en', key);
      if (typeof en !== 'string') continue;
      for (const lang of LANGS) {
        const v = get(lang, key);
        if (typeof v === 'string' && vars(v) !== vars(en)) mismatched.push(`${lang}:${key}`);
      }
    }
    expect(mismatched).toEqual([]);
  });
});
