import type { Unit } from '@/db/types';
import synonyms from '@/data/synonyms.json';

const UNIT_ALIASES: Record<string, Unit> = {
  kg: 'kg',
  kilo: 'kg',
  kilos: 'kg',
  kilogram: 'kg',
  kilograms: 'kg',
  g: 'g',
  gm: 'g',
  gms: 'g',
  gram: 'g',
  grams: 'g',
  l: 'l',
  ltr: 'l',
  ltrs: 'l',
  litre: 'l',
  litres: 'l',
  liter: 'l',
  liters: 'l',
  litar: 'l',
  ml: 'ml',
  millilitre: 'ml',
  milliliter: 'ml',
  pcs: 'pcs',
  pc: 'pcs',
  pis: 'pcs',
  piece: 'pcs',
  pieces: 'pcs',
  nag: 'pcs',
  packet: 'packet',
  packets: 'packet',
  paiket: 'packet',
  pkt: 'packet',
  pkts: 'packet',
  puda: 'packet',
  bag: 'bag',
  bags: 'bag',
  bora: 'bag',
  bori: 'bag',
  katta: 'bag',
  dozen: 'dozen',
  darjan: 'dozen',
  darzan: 'dozen',
  box: 'box',
  boxes: 'box',
  dabba: 'box',
  peti: 'box',
};

for (const [unit, aliases] of Object.entries(synonyms.units)) {
  for (const alias of aliases) {
    const key = alias.trim().toLowerCase();
    if (key && !(key in UNIT_ALIASES)) {
      UNIT_ALIASES[key] = unit as Unit;
    }
  }
}

export function normalizeUnit(raw: string): Unit | null {
  const key = raw.trim().toLowerCase();
  return UNIT_ALIASES[key] ?? null;
}

export function isUnitWord(raw: string): boolean {
  return normalizeUnit(raw) !== null;
}

/**
 * Normalizes dozen into pcs (1 dozen -> 12 pcs) when converting to standard countable units.
 */
export function normalizeQtyAndUnit(
  qty: number,
  rawUnit: string
): { qty: number; unit: Unit } {
  const unit = normalizeUnit(rawUnit) ?? 'pcs';
  if (unit === 'dozen') {
    return { qty: qty * 12, unit: 'pcs' };
  }
  return { qty, unit };
}
