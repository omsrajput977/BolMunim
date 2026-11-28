const NUMBER_WORDS: Record<string, number> = {
  // 0 - 19 Hindi/Hinglish/English + common regional
  shunya: 0, zero: 0, sifar: 0,
  ek: 1, one: 1, ondru: 1, ondu: 1, eka: 1,
  do: 2, two: 2, don: 2, eradu: 2, irandu: 2,
  teen: 3, tin: 3, three: 3, moonu: 3, mooru: 3,
  chaar: 4, char: 4, four: 4,
  paanch: 5, panch: 5, five: 5,
  chhah: 6, chhe: 6, che: 6, six: 6,
  saat: 7, sat: 7, seven: 7,
  aath: 8, ath: 8, eight: 8,
  nau: 9, nine: 9,
  das: 10, dus: 10, ten: 10,
  gyarah: 11, gyara: 11, eleven: 11,
  barah: 12, bara: 12, twelve: 12,
  terah: 13, tera: 13, thirteen: 13,
  chaudah: 14, chauda: 14, fourteen: 14,
  pandrah: 15, pandra: 15, fifteen: 15,
  solah: 16, sola: 16, sixteen: 16,
  satrah: 17, satra: 17, seventeen: 17,
  atharah: 18, athara: 18, eighteen: 18,
  unnis: 19, unnees: 19, nineteen: 19,

  // 20 - 99 Hindi/Hinglish & English tens
  bees: 20, bis: 20, twenty: 20,
  ikkees: 21, ikkis: 21, bais: 22, baees: 22, teis: 23, teees: 23,
  chaubis: 24, chobis: 24, pachchis: 25, pachees: 25, pachis: 25,
  chhabbis: 26, chhabis: 26, sattais: 27, sattaees: 27, atthais: 28,
  untis: 29, untees: 29,
  tees: 30, tis: 30, thirty: 30,
  ikattis: 31, battis: 32, taintis: 33, chautis: 34, paintis: 35,
  chhattis: 36, saintis: 37, adtis: 38, untalis: 39,
  chalis: 40, chaalis: 40, forty: 40,
  iktalis: 41, bayalis: 42, taintalis: 43, chawalis: 44, paintalis: 45,
  chhiyalis: 46, saintalis: 47, adtalis: 48, unchas: 49,
  pachas: 50, pachaas: 50, fifty: 50,
  ikyawan: 51, bawan: 52, tirpan: 53, chauwan: 54, pachpan: 55,
  chhappan: 56, sattawan: 57, atthawan: 58, unsath: 59,
  saath: 60, sath: 60, sixty: 60,
  iksath: 61, basath: 62, tirsath: 63, chausath: 64, painsath: 65,
  chhiyasath: 66, sadsath: 67, adsath: 68, unhattar: 69,
  sattar: 70, seventy: 70,
  ikhattar: 71, bahattar: 72, tihattar: 73, chauhattar: 74, pachhattar: 75,
  chhihattar: 76, sathattar: 77, athhattar: 78, unasi: 79,
  assi: 80, eighty: 80,
  ikyasi: 81, bayasi: 82, tirasi: 83, chaurasi: 84, pachasi: 85,
  chhiyasi: 86, sattasi: 87, athasi: 88, nawasi: 89,
  nabbe: 90, ninety: 90,
  ikyanbe: 91, banbe: 92, tiranbe: 93, chauranbe: 94, pachanbe: 95,
  chhiyanbe: 96, satanbe: 97, athanbe: 98, ninyanbe: 99,
};

const MULTIPLIERS: Record<string, number> = {
  sau: 100,
  so: 100,
  hundred: 100,
  hazaar: 1000,
  hazar: 1000,
  thousand: 1000,
  lakh: 100000,
  lac: 100000,
  crore: 10000000,
};

const FRACTION_PREFIXES: Record<string, { base?: number; delta?: number }> = {
  aadha: { base: 0.5 },
  adha: { base: 0.5 },
  ardha: { base: 0.5 },
  half: { base: 0.5 },
  dedh: { base: 1.5 },
  derh: { base: 1.5 },
  dhai: { base: 2.5 },
  adhaai: { base: 2.5 },
  sawa: { delta: 0.25 },
  saadhe: { delta: 0.5 },
  sadhe: { delta: 0.5 },
  sade: { delta: 0.5 },
  paune: { delta: -0.25 },
  pone: { delta: -0.25 },
};

function isNumericToken(tok: string): boolean {
  return (
    /^\d+(?:\.\d+)?$/.test(tok) ||
    tok in NUMBER_WORDS ||
    tok in MULTIPLIERS ||
    tok in FRACTION_PREFIXES
  );
}

/**
 * Evaluates a span of numeric/word tokens into a number.
 * Handles:
 *  - "teen sau pachas" -> 350
 *  - "saadhe teen sau" -> 350
 *  - "dedh sau" -> 150
 *  - "dhai sau" -> 250
 *  - "sawa sau" -> 125
 *  - "paune do sau" -> 175
 *  - "do hazaar paanch sau" -> 2500
 *  - "dedh" -> 1.5
 *  - "aadha" -> 0.5
 */
export function parseNumberTokens(tokens: string[]): number | null {
  if (tokens.length === 0) return null;

  let i = 0;
  let total = 0;
  let current = 0;
  let pendingFractionDelta: number | null = null;
  let seenAny = false;

  while (i < tokens.length) {
    const tok = tokens[i];

    if (/^\d+(?:\.\d+)?$/.test(tok)) {
      const val = Number(tok);
      if (pendingFractionDelta !== null) {
        current += val + pendingFractionDelta;
        pendingFractionDelta = null;
      } else {
        current += val;
      }
      seenAny = true;
      i++;
      continue;
    }

    if (tok in FRACTION_PREFIXES) {
      const spec = FRACTION_PREFIXES[tok];
      seenAny = true;
      if (spec.base !== undefined) {
        current += spec.base;
      } else if (spec.delta !== undefined) {
        // Look ahead: if next token is a multiplier directly (e.g. "sawa sau", "paune sau")
        const nextTok = tokens[i + 1];
        if (!nextTok || nextTok in MULTIPLIERS) {
          current += 1 + spec.delta;
        } else {
          pendingFractionDelta = spec.delta;
        }
      }
      i++;
      continue;
    }

    if (tok in NUMBER_WORDS) {
      const val = NUMBER_WORDS[tok];
      seenAny = true;
      if (pendingFractionDelta !== null) {
        current += val + pendingFractionDelta;
        pendingFractionDelta = null;
      } else {
        current += val;
      }
      i++;
      continue;
    }

    if (tok in MULTIPLIERS) {
      const mult = MULTIPLIERS[tok];
      seenAny = true;
      if (pendingFractionDelta !== null) {
        current = (1 + pendingFractionDelta) * mult;
        pendingFractionDelta = null;
      } else {
        current = (current === 0 ? 1 : current) * mult;
      }
      if (mult >= 1000) {
        total += current;
        current = 0;
      }
      i++;
      continue;
    }

    break;
  }

  if (!seenAny) return null;
  const result = total + current;
  return Number.isFinite(result) ? result : null;
}

/**
 * Parses a standalone spoken number string (e.g. "saadhe teen sau", "250").
 */
export function parseSpokenNumber(input: string): number | null {
  const cleaned = input
    .toLowerCase()
    .replace(/[,₹]/g, ' ')
    .trim();
  if (!cleaned) return null;
  const tokens = cleaned.split(/\s+/);
  const val = parseNumberTokens(tokens);
  return val;
}

/**
 * Replaces spoken number phrases inside a normalised lowercase sentence with digits.
 * Preserves spacing and non-number words.
 */
export function replaceSpokenNumbers(text: string): string {
  const tokens = text.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let i = 0;

  while (i < tokens.length) {
    // Handle "and" inside English numbers like "two hundred and fifty"
    if (isNumericToken(tokens[i])) {
      let j = i;
      const span: string[] = [];
      while (j < tokens.length) {
        const tok = tokens[j];
        if (isNumericToken(tok)) {
          // Stop splitting if we hit a plain digit immediately after a non-multiplier plain digit
          if (
            /^\d+(?:\.\d+)?$/.test(tok) &&
            span.length > 0 &&
            /^\d+(?:\.\d+)?$/.test(span[span.length - 1])
          ) {
            break;
          }
          // Stop if we already formed a complete >=100 phrase and next is a standalone small quantity for a following item
          // e.g. "2 kilo chawal aur 1 packet namak" doesn't share span, and "atta ka rate 42 se 45" stops at "se"
          span.push(tok);
          j++;
        } else if (
          tok === 'and' &&
          j + 1 < tokens.length &&
          isNumericToken(tokens[j + 1]) &&
          span.some((s) => s in MULTIPLIERS)
        ) {
          j++;
        } else {
          break;
        }
      }

      // Special guard: if span is purely ["ek"] before "customer" -> keep "ek" or numeric 1 (parser handles both)
      const hasWord = span.some((s) => !/^\d+(?:\.\d+)?$/.test(s));
      if (hasWord) {
        const value = parseNumberTokens(span);
        if (value !== null) {
          out.push(String(value));
          i = j;
          continue;
        }
      }
      out.push(tokens[i]);
      i++;
      continue;
    }

    out.push(tokens[i]);
    i++;
  }

  return out.join(' ');
}
