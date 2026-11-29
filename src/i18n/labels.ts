import type { Item, Lang, LedgerEntry } from '@/db/types';
import { t } from './index';

/** Owner-facing names for stored enums. Never show raw values like "SALE". */

export function entryTypeLabel(lang: Lang, type: LedgerEntry['type']): string {
  return t(lang, `labels.entry.${type}`);
}

export function modeLabel(lang: Lang, mode: LedgerEntry['mode'] | undefined): string {
  return mode ? t(lang, `common.${mode}`) : '';
}

export function categoryLabel(lang: Lang, category: LedgerEntry['category'] | undefined): string {
  return category ? t(lang, `labels.category.${category}`) : '';
}

/**
 * Main line for a ledger row: the customer for credit and payments, the items
 * for a sale ("Cheeni, Maggi"), the category for an expense, else the type.
 */
export function entryTitle(
  lang: Lang,
  entry: LedgerEntry,
  lookups: { customerName?: string; itemsById?: Map<string, Item> }
): string {
  if (lookups.customerName) return lookups.customerName;
  if (entry.lines?.length && lookups.itemsById) {
    const names = entry.lines
      .map((l) => lookups.itemsById!.get(l.itemId)?.name)
      .filter((n): n is string => Boolean(n));
    if (names.length > 0) {
      const shown = names.slice(0, 3).join(', ');
      return names.length > 3 ? `${shown} +${names.length - 3}` : shown;
    }
  }
  if (entry.type === 'EXPENSE' && entry.category) return categoryLabel(lang, entry.category);
  return entryTypeLabel(lang, entry.type);
}

/** Second line: type and payment mode, e.g. "बिक्री · कैश". */
export function entrySubtitle(lang: Lang, entry: LedgerEntry): string {
  return [entryTypeLabel(lang, entry.type), modeLabel(lang, entry.mode)].filter(Boolean).join(' · ');
}
