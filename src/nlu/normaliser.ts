import { replaceSpokenNumbers } from './numberWords';

const INDIC_DIGIT_MAP: Record<string, string> = {
  // Devanagari
  '०': '0', '१': '1', '२': '2', '३': '3', '४': '4',
  '५': '5', '६': '6', '७': '7', '८': '8', '९': '9',
  // Tamil
  '௦': '0', '௧': '1', '௨': '2', '௩': '3', '௪': '4',
  '௫': '5', '௬': '6', '௭': '7', '௮': '8', '௯': '9',
  // Kannada
  '೦': '0', '೧': '1', '೨': '2', '೩': '3', '೪': '4',
  '೫': '5', '೬': '6', '೭': '7', '೮': '8', '೯': '9',
};

const DEVANAGARI_CONSONANTS: Record<string, string> = {
  'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'n',
  'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'n',
  'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n',
  'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n',
  'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm',
  'य': 'y', 'र': 'r', 'ल': 'l', 'ळ': 'l', 'व': 'v',
  'श': 'sh', 'ष': 'sh', 'स': 's', 'ह': 'h',
  'क़': 'q', 'ख़': 'kh', 'ग़': 'g', 'ज़': 'z', 'ड़': 'd', 'ढ़': 'dh', 'फ़': 'f',
};

const DEVANAGARI_VOWELS: Record<string, string> = {
  'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ee', 'उ': 'u', 'ऊ': 'oo',
  'ऋ': 'ri', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au', 'ऑ': 'o', 'ॲ': 'a',
};

const DEVANAGARI_MATRAS: Record<string, string> = {
  'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'oo',
  'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o', 'ॅ': 'a',
};

const VIRAMA = '्';
const NUKTA = '़';
const ANUSVARA = 'ं';
const CHANDRABINDU = 'ँ';
const VISARGA = 'ः';

function transliterateDevanagariWord(word: string): string {
  if (!/[\u0900-\u097F]/.test(word)) return word;
  let out = '';
  const chars = Array.from(word);

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const next = chars[i + 1];

    // Check nukta combination
    if (next === NUKTA && `${ch}${next}` in DEVANAGARI_CONSONANTS) {
      const cons = DEVANAGARI_CONSONANTS[`${ch}${next}`];
      const afterNukta = chars[i + 2];
      i++;
      if (afterNukta === VIRAMA) {
        out += cons;
        i++;
      } else if (afterNukta && afterNukta in DEVANAGARI_MATRAS) {
        out += cons + DEVANAGARI_MATRAS[afterNukta];
        i++;
      } else {
        out += cons + (i < chars.length - 1 ? 'a' : '');
      }
      continue;
    }

    if (ch in DEVANAGARI_CONSONANTS) {
      const cons = DEVANAGARI_CONSONANTS[ch];
      if (next === VIRAMA) {
        out += cons;
        i++;
      } else if (next && next in DEVANAGARI_MATRAS) {
        out += cons + DEVANAGARI_MATRAS[next];
        i++;
      } else {
        // Inherent schwa except at word end (keep at single char)
        const isLast = i === chars.length - 1;
        out += isLast && out.length > 0 ? cons : cons + 'a';
      }
      continue;
    }

    if (ch in DEVANAGARI_VOWELS) {
      out += DEVANAGARI_VOWELS[ch];
      continue;
    }

    if (ch in DEVANAGARI_MATRAS) {
      out += DEVANAGARI_MATRAS[ch];
      continue;
    }

    if (ch === ANUSVARA || ch === CHANDRABINDU) {
      out += 'n';
      continue;
    }

    if (ch === VISARGA) {
      out += 'h';
      continue;
    }

    if (ch === '।') {
      out += ' ';
      continue;
    }

    out += ch;
  }

  return out;
}

export function normalizeDigits(text: string): string {
  return text.replace(/[०-९௦-௯೦-೯]/g, (d) => INDIC_DIGIT_MAP[d] ?? d);
}

export function transliterateDevanagari(text: string): string {
  if (!/[\u0900-\u097F]/.test(text)) return text;
  return text
    .split(/(\s+)/)
    .map((part) => (/[\u0900-\u097F]/.test(part) ? transliterateDevanagariWord(part) : part))
    .join('');
}

/**
 * Strips honorific variants (ji, bhaiya, etc.) and collapses double letters/vowel variances
 * for entity fuzzy matching while keeping original display names intact elsewhere.
 */
export function phoneticKey(raw: string): string {
  let s = transliterateDevanagari(normalizeDigits(raw))
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .trim();

  // Normalize common fused honorifics like "sharmaji" -> "sharma ji"
  s = s.replace(/([a-z]{3,})(ji|bhaiya|bhai)\b/g, '$1 $2');

  // Remove honorific tokens for phonetic key
  const tokens = s
    .split(/\s+/)
    .filter(Boolean)
    .filter(
      (t) =>
        ![
          'ji',
          'jee',
          'bhaiya',
          'bhai',
          'kaka',
          'didi',
          'anna',
          'madam',
          'sir',
          'mrs',
          'mr',
          'ms',
          'traders',
          'wholesale',
          'distributors',
        ].includes(t)
    );

  let joined = tokens.join(' ');
  // Normalize common Indian Romanization variances:
  joined = joined
    .replace(/sh/g, 's')
    .replace(/ph/g, 'f')
    .replace(/bh/g, 'b')
    .replace(/dh/g, 'd')
    .replace(/kh/g, 'k')
    .replace(/gh/g, 'g')
    .replace(/th/g, 't')
    .replace(/ee/g, 'i')
    .replace(/oo/g, 'u')
    .replace(/aa/g, 'a')
    .replace(/w/g, 'v')
    .replace(/z/g, 'j')
    .replace(/(.)\1+/g, '$1');

  return joined.trim();
}

export interface NormalizedUtterance {
  raw: string;
  normalized: string;
  hasNonLatinScript: boolean;
}

/**
 * Full utterance normalization pipeline (Section 6.1.3):
 * 1. Indic digits -> ASCII
 * 2. Devanagari -> Roman phonetic equivalence
 * 3. Lowercase + punctuation cleanup
 * 4. Spoken Hindi/English number words -> digits
 */
export function normalizeUtterance(transcript: string): NormalizedUtterance {
  const hasIndicNonDevanagari = /[\u0B80-\u0BFF\u0C80-\u0CFF]/.test(transcript);
  let text = normalizeDigits(transcript);
  text = transliterateDevanagari(text);
  text = text
    .toLowerCase()
    .replace(/₹/g, ' rs ')
    .replace(/[।,?!:;()"']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Separate joined currency like "350rs" or "rs350"
  text = text
    .replace(/(\d+)(rs|rupaye|rupees)/g, '$1 $2')
    .replace(/\b(rs|rupaye|rupees)(\d+)/g, '$1 $2');

  // Separate fused honorifics like "sharmaji" -> "sharma ji"
  text = text.replace(/([a-z]{3,})ji\b/g, '$1 ji');

  text = replaceSpokenNumbers(text);
  text = text.replace(/\s+/g, ' ').trim();

  return {
    raw: transcript,
    normalized: text,
    hasNonLatinScript: hasIndicNonDevanagari,
  };
}
