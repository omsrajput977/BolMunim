import type {
  ExpenseCategory,
  Intent,
  Lang,
  ParseResult,
  Unit,
} from '@/db/types';
import synonyms from '@/data/synonyms.json';
import { normalizeUtterance } from './normaliser';
import { normalizeQtyAndUnit, normalizeUnit } from './unitMap';

export interface RuleParserContext {
  customers?: string[];
  items?: string[];
  suppliers?: string[];
  helpers?: string[];
  today?: Date;
}

const WEEKDAY_ALIASES: Record<string, number> = {
  sunday: 0, raviwar: 0, itwar: 0,
  monday: 1, somwar: 1, somvar: 1,
  tuesday: 2, mangalwar: 2, mangalvar: 2,
  wednesday: 3, budhwar: 3, budhvar: 3,
  thursday: 4, guruwar: 4, brihaspatiwar: 4,
  friday: 5, shukrawar: 5, shukravar: 5,
  saturday: 6, shaniwar: 6, shanivar: 6,
};

const MONTHS: Record<string, number> = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

function toIstDateString(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d);
}

export function resolveRelativeDate(text: string, today = new Date()): string | undefined {
  const lower = text.toLowerCase();

  if (/\b(today|aaj)\b/.test(lower)) {
    return toIstDateString(today);
  }
  if (/\b(kal|tomorrow)\b/.test(lower)) {
    return toIstDateString(new Date(today.getTime() + 86400000));
  }
  if (/\b(parso|day after)\b/.test(lower)) {
    return toIstDateString(new Date(today.getTime() + 2 * 86400000));
  }

  for (const [word, targetDow] of Object.entries(WEEKDAY_ALIASES)) {
    if (new RegExp(`\\b${word}\\b`).test(lower)) {
      const currentDow = today.getDay();
      const delta = (targetDow - currentDow + 7) % 7 || 7;
      return toIstDateString(new Date(today.getTime() + delta * 86400000));
    }
  }

  // "15 march" / "march 15"
  const monthPattern = Object.keys(MONTHS).join('|');
  const dmMatch = lower.match(new RegExp(`\\b(\\d{1,2})\\s+(${monthPattern})\\b`));
  if (dmMatch) {
    const day = Number(dmMatch[1]);
    const month = MONTHS[dmMatch[2]];
    let year = today.getFullYear();
    const candidate = new Date(Date.UTC(year, month, day));
    if (candidate.getTime() + 86400000 < today.getTime()) {
      year += 1;
    }
    const mm = String(month + 1).padStart(2, '0');
    const dd = String(day).padStart(2, '0');
    return `${year}-${mm}-${dd}`;
  }

  // "28 tarikh" / "28 tareekh" / "28 date"
  const tarikhMatch = lower.match(/\b(\d{1,2})\s*(?:tarikh|tareekh|tareek|date|th|st|nd|rd)?\b/);
  if (tarikhMatch && /\b(tarikh|tareekh|tareek|expiry|expire|date)\b/.test(lower)) {
    const day = Number(tarikhMatch[1]);
    if (day >= 1 && day <= 31) {
      let year = today.getFullYear();
      let month = today.getMonth();
      if (day < today.getDate()) {
        month += 1;
        if (month > 11) {
          month = 0;
          year += 1;
        }
      }
      const mm = String(month + 1).padStart(2, '0');
      const dd = String(day).padStart(2, '0');
      return `${year}-${mm}-${dd}`;
    }
  }

  return undefined;
}

function detectPeriod(norm: string): 'today' | 'yesterday' | 'week' | 'month' {
  if (/\b(yesterday|kal)\b/.test(norm)) return 'yesterday';
  if (/\b(week|hafta|hafte|saptah)\b/.test(norm)) return 'week';
  if (/\b(month|mahina|mahine|maheena)\b/.test(norm)) return 'month';
  return 'today';
}

function detectMode(norm: string): 'cash' | 'upi' | undefined {
  if (/\b(upi|gpay|google pay|phonepe|paytm|online|qr)\b/.test(norm)) return 'upi';
  if (/\b(cash|nakad|naqad|rokad)\b/.test(norm)) return 'cash';
  return undefined;
}

function detectExpenseCategory(norm: string): ExpenseCategory {
  const cats = synonyms.expenseCategories as Record<ExpenseCategory, string[]>;
  for (const [cat, words] of Object.entries(cats)) {
    for (const w of words) {
      if (norm.includes(w)) return cat as ExpenseCategory;
    }
  }
  return 'other';
}

function titleCaseName(raw: string): string {
  return raw
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => {
      const lower = w.toLowerCase();
      if (['ji', 'bhai', 'bhaiya', 'kaka', 'didi', 'anna'].includes(lower)) {
        return lower;
      }
      if (lower === 'mrs' || lower === 'mrs.') return 'Mrs.';
      return w.charAt(0).toUpperCase() + w.slice(1);
    })
    .join(' ');
}

function cleanEntityPhrase(raw: string): string {
  return raw
    .replace(
      /\b(aaj|kal|parso|rupaye|rupees|rs|cash|upi|se|ke|ka|ki|ko|ne|mein|me|aur|and|total|bika|bike|udhaar|udhar|baaki|baki|likho|likh|diya|diye|di|bheje|bhejo|order|delivery|karni|hai|hain|karo|do|de|dijiye|dedo|le|gaye|gaya|gayi|liye|liya|lie|uthaya|jodo|jod|baad|mein|denge|hua)\b/gi,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();
}

export interface ParsedItemLine {
  name: string;
  qty: number;
  unit: Unit;
  linePaise?: number;
}

const KNOWN_UNITS = [
  'kg', 'kilo', 'kilos', 'kilogram', 'kilograms',
  'g', 'gm', 'gms', 'gram', 'grams',
  'l', 'ltr', 'ltrs', 'litre', 'litres', 'liter', 'liters', 'litar',
  'ml', 'millilitre', 'milliliter',
  'packet', 'packets', 'paiket', 'pkt', 'pkts', 'puda',
  'pcs', 'pc', 'pis', 'piece', 'pieces', 'nag',
  'bag', 'bags', 'bora', 'bori', 'katta',
  'dozen', 'darjan', 'darzan',
  'box', 'boxes', 'dabba', 'peti',
];

const CONJUNCTION_WORDS = new Set(['aur', 'and', 'மற்றும்', 'ಮತ್ತು', 'आणि', 'और']);
const STOP_ITEM_WORDS = new Set([
  'bika', 'bike', 'bikri', 'sale', 'udhaar', 'udhar', 'baaki', 'baki',
  'likho', 'likh', 'add', 'karo', 'kar', 'note', 'write', 'order', 'bhej', 'bhejo',
  'delivery', 'karni', 'hai', 'hain', 'de', 'dijiye',
  'le', 'gaye', 'gaya', 'gayi', 'liye', 'liya', 'jodo', 'jod', 'daalo', 'dalo',
  'chadhao', 'chadha', 'baad', 'denge', 'hua', 'hui', 'hue',
  'total', 'cash', 'upi', 'rupaye', 'rupees', 'rupee', 'rs', 'ka', 'ki', 'ke', 'ko',
  'se', 'di', 'diya', 'diye', 'aa', 'pack', 'nikal', 'nikale',
  'leke', 'lekar', 'lege', 'saman', 'saaman',
  'naam', 'khate', 'khaate', 'khata', 'khaata', 'hisaab', 'hisab', 'account',
  'mein', 'me', 'main', 'par', 'pe', 'for', 'to', 'in', 'into',
  'customer', 'grahak', 'naya', 'naye', 'new',
  'unke', 'unka', 'unki', 'unko', 'unhe', 'unse', 'unhone',
  'inke', 'inka', 'inki', 'inko', 'inhone',
  'uske', 'uska', 'uski', 'usko', 'usne',
  'iske', 'iska', 'iski', 'isko', 'apne', 'their', 'his', 'her', 'them',
]);

function collectItemNameTokens(
  tokens: string[],
  start: number
): { nameTokens: string[]; nextIdx: number } {
  let j = start;
  const nameTokens: string[] = [];
  while (j < tokens.length && nameTokens.length < 3) {
    const tok = tokens[j];
    if (/^\d+(?:\.\d+)?$/.test(tok) || CONJUNCTION_WORDS.has(tok) || STOP_ITEM_WORDS.has(tok)) {
      break;
    }
    nameTokens.push(tok);
    j++;
  }
  return { nameTokens, nextIdx: j };
}

/**
 * Extracts item lines such as:
 *  - "12 packet Maggi"
 *  - "2 kg cheeni"
 *  - "1.5 kg chawal aur 1 packet namak"
 *  - "1 Surf Excel"
 */
export function extractItemLines(norm: string): ParsedItemLine[] {
  const lines: ParsedItemLine[] = [];
  const cleaned = norm
    .replace(/(?<!\d)\.(?!\d)/g, ' ')
    .replace(/\b(aaj|delivery\s+karni\s+hai|bhej\s+do|order\s+aa\s+gaya|ka\s+order)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const tokens = cleaned.split(/\s+/).filter(Boolean);
  let i = 0;

  while (i < tokens.length) {
    const tok = tokens[i];
    if (!/^\d+(?:\.\d+)?$/.test(tok)) {
      i++;
      continue;
    }

    const qtyRaw = Number(tok);
    const prev = i > 0 ? tokens[i - 1] : '';
    const next = tokens[i + 1] ?? '';

    // Skip numbers that represent totals, currency amounts, dates, or day counts
    if (
      prev === 'total' ||
      prev === 'rs' ||
      ['rupaye', 'rupees', 'rupee', 'rs', 'din', 'days', 'tarikh', 'tareekh', 'date', 'se', 'pe', 'par', 'ka', 'ki', 'ke', 'leke', 'lekar', 'lege', 'saman', 'saaman'].includes(next)
    ) {
      i++;
      continue;
    }

    const maybeUnit = normalizeUnit(next);
    if (maybeUnit) {
      const { nameTokens, nextIdx } = collectItemNameTokens(tokens, i + 2);
      if (nameTokens.length > 0) {
        const { qty, unit } = normalizeQtyAndUnit(qtyRaw, next);
        lines.push({
          name: titleCaseName(nameTokens.join(' ')),
          qty,
          unit,
        });
        i = nextIdx;
        continue;
      }
    } else if (next && !STOP_ITEM_WORDS.has(next) && !CONJUNCTION_WORDS.has(next)) {
      // Bare countable item without unit word (e.g. "1 surf excel")
      const { nameTokens, nextIdx } = collectItemNameTokens(tokens, i + 1);
      if (nameTokens.length > 0) {
        lines.push({
          name: titleCaseName(nameTokens.join(' ')),
          qty: qtyRaw,
          unit: 'packet',
        });
        i = nextIdx;
        continue;
      }
    }

    i++;
  }

  return lines;
}

const NON_NAME_WORDS = new Set([
  'ke', 'ka', 'ki', 'ko', 'ne', 'se', 'pe', 'par', 'mein', 'me', 'hai', 'hain', 'hua', 'hui',
  'for', 'to', 'of', 'on', 'from', 'by', 'with', 'the', 'and', 'aur', 'hi', 'bhi',
  'kiska', 'kisko', 'kis', 'kaun', 'kya', 'kitna', 'kitne', 'kitni', 'din', 'aaj', 'kal',
  'parso', 'today', 'yesterday', 'tomorrow', 'ghar', 'is', 'sabse', 'total', 'saman',
  'saaman', 'order', 'cash', 'upi', 'rs', 'rupaye', 'rupees', 'credit', 'udhaar', 'udhar',
  'profit', 'sale', 'sales', 'bikri', 'bijli', 'kiraya', 'tankhwah', 'salary', 'transport',
  'bill', 'kharch', 'kharcha', 'item', 'rate', 'price', 'stock', 'scheme', 'expiry',
  'reminder', 'hisaab', 'hisab', 'write', 'add', 'note', 'put', 'give', 'gave',
  'received', 'got', 'paid', 'please', 'remind',
  'unke', 'unka', 'unki', 'unko', 'unhe', 'unse', 'unhone',
  'inke', 'inka', 'inki', 'inko', 'inhone',
  'uske', 'uska', 'uski', 'usko', 'usne',
  'iske', 'iska', 'iski', 'isko', 'apne', 'khate', 'khaate', 'khata', 'khaata',
  'their', 'his', 'her', 'them',
]);

const BARE_ITEM_WORDS = new Set([
  'cheeni', 'sugar', 'chawal', 'rice', 'atta', 'namak', 'salt', 'doodh', 'milk',
  'dahi', 'haldi', 'tel', 'oil', 'bread', 'maggi', 'biscuit', 'agarbatti', 'tea', 'chai',
]);

const LEADING_CUSTOMER_INTRO_RE =
  /^(?:(?:1|ek)\s+)?(?:(?:naya|naye|new)\s+)?(?:customer|grahak)\s+/;

const LEADING_CUSTOMER_ACTION_PREFIX_RE =
  /^(?:(?:1|ek|koi|aaj|kal|parso|abhi|naya|naye|new|customer|grahak|add|write|note|put|record|likho|likh|jodo|jod|daalo|dalo|chadhao|chadha|udhaar|udhar|baaki|baki|khate|khaate|khata|khaata|hisaab|hisab|naam|mein|me|main|karo|for|to|in|into)\s+)+/;

function stripCustomerIntro(norm: string): string {
  return norm.replace(LEADING_CUSTOMER_INTRO_RE, '').trim();
}

function cleanCandidateCustomer(raw: string): string | undefined {
  const candidate = raw
    .replace(LEADING_CUSTOMER_ACTION_PREFIX_RE, ' ')
    .replace(/\b(aaj|kal|parso|abhi|ek|koi|naya|naye|new|customer|grahak)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!candidate) return undefined;
  const words = candidate.split(/\s+/);
  if (words.length > 3) return undefined;
  if (words.some((w) => NON_NAME_WORDS.has(w))) return undefined;
  if (words.length === 1 && BARE_ITEM_WORDS.has(words[0])) return undefined;
  return titleCaseName(candidate);
}

function extractCustomerPrefix(
  norm: string,
  options?: { allowAccountPrepositions?: boolean }
): string | undefined {
  // Matches "<Name> ke/ka/ki/ko/ne ..." before any digit so middle "ka" in
  // "Sharma ji 2 kilo cheeni 200 rupaye ka leke gaye" isn't grabbed as the name.
  const withoutIntro = stripCustomerIntro(norm);
  const beforeDigit = withoutIntro.split(/\d/)[0] ?? withoutIntro;
  const prep = options?.allowAccountPrepositions
    ? 'ke|ka|ki|ko|ne|par|pe|mein|me|main'
    : 'ke|ka|ki|ko|ne';
  const match = beforeDigit.match(
    new RegExp(`^([a-z\\s.]{2,40}?)\\s+(?:${prep})\\b`)
  );
  if (!match) return undefined;
  return cleanCandidateCustomer(match[1]);
}

function extractLeadingCustomer(
  norm: string,
  context?: RuleParserContext,
  options?: { allowAccountPrepositions?: boolean }
): string | undefined {
  const explicit = extractCustomerPrefix(norm, options);
  if (explicit) return explicit;
  const withoutIntro = stripCustomerIntro(norm);
  const headMatch = withoutIntro.match(
    /^([a-z][a-z\s.]{1,35}?)\s+(?=\d|\b(?:saman|saaman)\b)/
  );
  if (!headMatch) return undefined;
  const candidate = cleanCandidateCustomer(headMatch[1]);
  if (!candidate) return undefined;
  if (
    context?.items?.some(
      (it) => it.toLowerCase() === candidate.toLowerCase()
    )
  ) {
    return undefined;
  }
  return candidate;
}

/** "Sharma ji 500 ka saamaan le gaye" -> "Sharma ji" (name before the first number). */
function extractLeadingName(norm: string): string | undefined {
  const withoutIntro = stripCustomerIntro(norm);
  const m = withoutIntro.match(/^([a-z][a-z\s.]{1,40}?)\s+(?:rs\s+)?\d/);
  if (!m) return undefined;
  const candidate = cleanCandidateCustomer(m[1]);
  if (!candidate) return undefined;
  if (/^(maine|humne|hum|main)$/i.test(candidate)) return undefined;
  return candidate;
}

function extractCreditCustomer(
  norm: string,
  context?: RuleParserContext
): string | undefined {
  const leading = extractLeadingCustomer(norm, context, {
    allowAccountPrepositions: true,
  });
  if (leading) return leading;
  const afterDigits = norm.replace(/^.*\d+(?:\.\d+)?\s*/, '').trim();
  if (!afterDigits) return undefined;
  const stripped = afterDigits
    .replace(
      /\b(?:rupaye|rupees|rupee|rs|udhaar|udhar|baaki|baki|likho|likh|add|karo|jodo|jod|daalo|dalo|chadhao|chadha|note|write|diya|diye|di|kar|do|dijiye)\b/g,
      ' '
    )
    .replace(
      /(?:\s+(?:ka|ke|ki|ko|ne|par|pe|mein|me|main|naam|khate|khaate|khata|khaata|account))+\s*$/,
      ''
    )
    .replace(/\s+/g, ' ')
    .trim();
  if (!stripped) return undefined;
  const candidate = cleanCandidateCustomer(stripped);
  if (!candidate) return undefined;
  if (context?.items?.some((it) => it.toLowerCase() === candidate.toLowerCase())) {
    return undefined;
  }
  return candidate;
}

function extractAmountRupees(norm: string, excludeValues: number[] = []): number | undefined {
  // Prefer explicit currency-labeled number or "total <num>"
  const totalMatch = norm.match(/\btotal\s+(\d+(?:\.\d+)?)\b/);
  if (totalMatch) return Number(totalMatch[1]);

  const currencyMatch = norm.match(
    /(?:(\d+(?:\.\d+)?)\s*(?:rupaye|rupees|rs)\b|\b(?:rs|rupaye|rupees)\s*(\d+(?:\.\d+)?))/
  );
  if (currencyMatch) {
    return Number(currencyMatch[1] ?? currencyMatch[2]);
  }

  // Extract all numbers not tied directly to a unit/date/days
  const unitPattern = new RegExp(`^(${KNOWN_UNITS.join('|')}|din|days|tarikh|tareekh)$`);
  const tokens = norm.split(/\s+/);
  const candidates: number[] = [];

  for (let i = 0; i < tokens.length; i++) {
    if (!/^\d+(?:\.\d+)?$/.test(tokens[i])) continue;
    const val = Number(tokens[i]);
    const next = tokens[i + 1] ?? '';
    if (unitPattern.test(next)) continue;
    if (excludeValues.includes(val)) continue;
    candidates.push(val);
  }

  if (candidates.length === 0) return undefined;
  return candidates[candidates.length - 1];
}

function isSupplierName(name: string, suppliers?: string[]): boolean {
  if (!suppliers || suppliers.length === 0) return false;
  const lower = name.toLowerCase();
  return suppliers.some((s) => {
    const sLower = s.toLowerCase();
    return sLower.includes(lower) || lower.includes(sLower.split(' ')[0]);
  });
}

function buildAddCreditIntent(
  rawTranscript: string,
  norm: string,
  customer: string | undefined,
  confidence: number
): { intent: Intent; items: ParsedItemLine[]; amt: number | undefined } {
  let items = extractItemLines(stripCustomerIntro(norm));
  let amt = extractAmountRupees(
    norm,
    items.map((l) => l.qty)
  );
  if (amt === undefined && items.length > 0 && /\d/.test(norm)) {
    // e.g. "300 jodo" is an amount, not 300 packets of "Jodo".
    const fallbackAmt = extractAmountRupees(norm);
    if (fallbackAmt !== undefined) {
      amt = fallbackAmt;
      items = [];
    }
  }
  return {
    items,
    amt,
    intent: {
      type: 'ADD_CREDIT',
      confidence,
      slots: {
        customer,
        amountPaise: amt !== undefined ? Math.round(amt * 100) : undefined,
        items: items.length > 0 ? items : undefined,
        note: rawTranscript.trim(),
      },
    },
  };
}

function parseSingleClause(
  rawTranscript: string,
  rawNorm: string,
  context?: RuleParserContext
): Intent | null {
  const norm = rawNorm
    .replace(/(?<!\d)\.(?!\d)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const today = context?.today ?? new Date();

  // 1. Short confirmation / control utterances
  if (
    /^(haan|ha|haa|han|hanji|yes|yes please|yes add|add|add it|add karo|jaan|haan ji|han ji|ji haan|ji han|sahi|sahi hai|bilkul sahi|theek hai|thik hai|theek|thik|ok|okay|bilkul|kar do|karo|haan karo|haan add karo|kar dijiye|likh do|likho|likh dijiye|haan likh do|haan likho|haan ji likho|dalo|daalo|haan dalo|haan daalo|jodo|haan jodo|ho|hoy|ho ji|chalega|save karo|save|save it|confirm)$/.test(
      norm
    )
  ) {
    return { type: 'CONFIRM_YES', confidence: 0.98, slots: {} };
  }

  // Amendment like "nahi 300" or "galat 300"
  const amendMatch = norm.match(/^(?:nahi|na|galat|no)\s+(\d+(?:\.\d+)?)(?:\s*(?:rupaye|rs|rupees))?$/);
  if (amendMatch) {
    const amtPaise = Math.round(Number(amendMatch[1]) * 100);
    return {
      type: 'CONFIRM_NO',
      confidence: 0.95,
      slots: { amendmentAmountPaise: amtPaise },
    };
  }

  if (/^(nahi|na|no|galat|mat|nahi ji)$/.test(norm)) {
    return { type: 'CONFIRM_NO', confidence: 0.98, slots: {} };
  }
  if (/^(cancel|cancel karo|rehne do|chhodo|band karo)$/.test(norm)) {
    return { type: 'CANCEL', confidence: 0.96, slots: {} };
  }
  if (/^(undo|wapas|wapas lo)$/.test(norm)) {
    return { type: 'UNDO', confidence: 0.98, slots: {} };
  }
  const undoAmendMatch = norm.match(/pichli entry.*\b(\d+(?:\.\d+)?)\b/);
  if (undoAmendMatch) {
    return {
      type: 'UNDO',
      confidence: 0.92,
      slots: { amendmentAmountPaise: Math.round(Number(undoAmendMatch[1]) * 100) },
    };
  }
  if (/\b(pichli entry galat|pichli entry hata|undo last)\b/.test(norm)) {
    return { type: 'UNDO', confidence: 0.94, slots: {} };
  }
  if (/^(dobara bolo|phir se|repeat)$/.test(norm)) {
    return { type: 'REPEAT', confidence: 0.95, slots: {} };
  }
  if (/^(help|madad|kya bol sakte hain)$/.test(norm)) {
    return { type: 'HELP', confidence: 0.95, slots: {} };
  }

  // Language switch
  const langMap: Record<string, Lang> = {
    english: 'en', angrezi: 'en',
    hindi: 'hi',
    tamil: 'ta',
    kannada: 'kn',
    marathi: 'mr',
  };
  const langSwitchMatch = norm.match(
    /^(?:(english|angrezi|hindi|tamil|kannada|marathi)(?:\s+mein\s+(?:bolo|karo|badlo))?|switch\s+to\s+(english|hindi|tamil|kannada|marathi))$/
  );
  if (langSwitchMatch) {
    const picked = (langSwitchMatch[1] ?? langSwitchMatch[2]) as string;
    return {
      type: 'SWITCH_LANGUAGE',
      confidence: 0.96,
      slots: { language: langMap[picked] ?? 'hi' },
    };
  }

  // 2a. Morning briefing ("Aaj ka hisaab shuru")
  if (
    /\b(?:hisaab|hisab|din|dukaan)\s+shur(?:u|oo)\b/.test(norm) ||
    /\b(?:subah ki report|aaj kya zaroori hai|good morning)\b/.test(norm)
  ) {
    return { type: 'DAY_BRIEFING', confidence: 0.94, slots: {} };
  }

  // 2. Day close
  if (/\b(din ka hisaab band|day close|hisaab band karo)\b/.test(norm)) {
    const cashMatch = norm.match(/\bcash\s+(\d+(?:\.\d+)?)\b/);
    const upiMatch = norm.match(/\bupi\s+(\d+(?:\.\d+)?)\b/);
    return {
      type: 'DAY_CLOSE',
      confidence: 0.94,
      slots: {
        cashCountedPaise: cashMatch ? Math.round(Number(cashMatch[1]) * 100) : undefined,
        upiTotalPaise: upiMatch ? Math.round(Number(upiMatch[1]) * 100) : undefined,
      },
    };
  }

  // 3. License reminder
  if (/\b(fssai|shop act|trade|license|licence|gst)\b/.test(norm) && /\b(renewal|yaad|renew)\b/.test(norm)) {
    let licenseType: 'FSSAI' | 'SHOP_ACT' | 'TRADE' | 'GST' | 'OTHER' = 'OTHER';
    if (norm.includes('fssai')) licenseType = 'FSSAI';
    else if (norm.includes('shop act')) licenseType = 'SHOP_ACT';
    else if (norm.includes('trade')) licenseType = 'TRADE';
    else if (norm.includes('gst')) licenseType = 'GST';
    const dueDate = resolveRelativeDate(norm, today);
    return {
      type: 'SET_LICENSE_REMINDER',
      confidence: 0.92,
      slots: { licenseType, dueDate },
    };
  }

  // 4. Reports & Hisaab queries
  if (/\b(gst summary|financial passport|passport|invoice)\b/.test(norm)) {
    let reportType = 'gst_summary';
    if (norm.includes('passport')) reportType = 'passport';
    else if (norm.includes('invoice')) reportType = 'invoice';
    return {
      type: 'EXPORT_REPORT',
      confidence: 0.9,
      slots: { type: reportType, period: detectPeriod(norm) },
    };
  }

  if (/\b(hisaab bhejo|statement bhejo)\b/.test(norm)) {
    return {
      type: 'EXPORT_REPORT',
      confidence: 0.92,
      slots: { type: 'statement', customer: extractCustomerPrefix(norm) },
    };
  }

  if (/\b(profit|kamai|munafa|kitna kamaya)\b/.test(norm)) {
    return {
      type: 'QUERY_PROFIT',
      confidence: 0.93,
      slots: { period: detectPeriod(norm) },
    };
  }

  if (/\b(sabse zyada kya bika|sabse jada kya bika|top item|best seller)\b/.test(norm)) {
    return {
      type: 'QUERY_TOP_ITEMS',
      confidence: 0.93,
      slots: { period: detectPeriod(norm), metric: 'qty' },
    };
  }

  if (/\b(sabse zyada bheed|peak hour|bheed kab)\b/.test(norm)) {
    return {
      type: 'QUERY_PEAK_HOURS',
      confidence: 0.91,
      slots: { period: detectPeriod(norm) },
    };
  }

  if (/\b(kharcha kitna|expense kitna|kitna kharcha)\b/.test(norm)) {
    return {
      type: 'QUERY_EXPENSES',
      confidence: 0.92,
      slots: { period: detectPeriod(norm), category: detectExpenseCategory(norm) },
    };
  }

  const isShopPeriodHisaab =
    (/^(?:aaj|today|kal|yesterday|is\s+hafte|hafte|hafta|week|is\s+mahine|mahine|mahina|month|din|dukaan|shop|total)\b/.test(
      norm
    ) &&
      /\b(?:hisaab|bikri|sale|sales|business|kitna\s+(?:hua|hui)|kya\s+hua|batao|bataiye|dikhao)\b/.test(
        norm
      )) ||
    /^(?:total\s+hisaab|hisaab\s+(?:kitna|kya|batao|bataiye|dikhao))\b/.test(norm);

  if (
    /\b(kitna bika|hafta ka summary|hafte ka summary|total sale|sales kitni|cash kitna hona chahiye)\b/.test(
      norm
    ) ||
    (isShopPeriodHisaab &&
      !/\b(?:udhaar|udhar|baaki|baki|kharcha|expense|profit|kamai|munafa)\b/.test(norm))
  ) {
    return {
      type: 'QUERY_SALES',
      confidence: 0.92,
      slots: {
        period: detectPeriod(norm),
        summary: norm.includes('summary'),
        hisaabSummary:
          norm.includes('hisaab') || /\b(?:total\s+kitna|business)\b/.test(norm),
        cashCheck: norm.includes('cash kitna'),
      },
    };
  }

  // 5. Stock & Supplier intents
  if (/\b(maang raha|maang rahi|maangte hain jo nahi|nahi tha)\b/.test(norm)) {
    if (/\b(kya maangte|missed demand|kya nahi hai)\b/.test(norm)) {
      return { type: 'QUERY_STOCK', confidence: 0.9, slots: { filter: 'missed' } };
    }
    const demandMatch = norm.match(/\bcustomer\s+(.+?)\s+maang/);
    const rawItem = demandMatch
      ? titleCaseName(demandMatch[1])
      : titleCaseName(cleanEntityPhrase(norm.replace(/\bek\s+customer\b/g, '')));
    return {
      type: 'LOG_MISSED_DEMAND',
      confidence: 0.9,
      slots: { itemOrBrand: rawItem },
    };
  }

  if (/\bscheme\b/.test(norm)) {
    // "Ramesh ki scheme 10 atta pe 1 free"
    const supplier = extractCustomerPrefix(norm);
    const schemeMatch = norm.match(
      /(\d+)\s+([a-z0-9\s]+?)\s+(?:pe|par|on)\s+(\d+)\s+free/
    );
    return {
      type: 'RECORD_SCHEME',
      confidence: 0.92,
      slots: {
        supplier,
        item: schemeMatch ? titleCaseName(schemeMatch[2]) : undefined,
        buyQty: schemeMatch ? Number(schemeMatch[1]) : undefined,
        freeQty: schemeMatch ? Number(schemeMatch[3]) : undefined,
      },
    };
  }

  if (/\b(ka rate|rate .* hua|price .* hua|kharid rate)\b/.test(norm)) {
    // "atta ka rate 42 se 45 hua Ramesh ke yahan"
    const itemMatch = norm.match(/^([a-z0-9\s]+?)\s+(?:ka\s+)?rate\b/);
    const rateMatch = norm.match(/(?:(\d+(?:\.\d+)?)\s+se\s+)?(\d+(?:\.\d+)?)\s*(?:hua|hai|rupaye)?/);
    const supMatch = norm.match(/\b([a-z]+)\s+ke\s+yahan\b/);
    const newRate = rateMatch ? Number(rateMatch[2]) : extractAmountRupees(norm);
    return {
      type: 'UPDATE_PRICE',
      confidence: 0.91,
      slots: {
        item: itemMatch ? titleCaseName(itemMatch[1]) : undefined,
        costPaise: newRate !== undefined ? Math.round(newRate * 100) : undefined,
        supplier: supMatch ? titleCaseName(supMatch[1]) : undefined,
      },
    };
  }

  if (/\b(kis se sasta|sabse sasta|price compare)\b/.test(norm)) {
    const itemMatch = norm.match(/^([a-z0-9\s]+?)\s+(?:kis\s+se|sabse)\b/);
    return {
      type: 'QUERY_PRICE_COMPARE',
      confidence: 0.91,
      slots: { item: itemMatch ? titleCaseName(itemMatch[1]) : undefined },
    };
  }

  if (/\b(order aa gaya|delivery aa|maal aa gaya)\b/.test(norm)) {
    const lines = extractItemLines(norm);
    const amt = extractAmountRupees(norm, lines.map((l) => l.qty));
    return {
      type: 'RECEIVE_DELIVERY',
      confidence: 0.92,
      slots: {
        lines,
        amountPaise: amt !== undefined ? Math.round(amt * 100) : undefined,
        mode: detectMode(norm),
      },
    };
  }

  if (/\b(jo kam hai sab ka order banao|sab ka order banao|reorder all)\b/.test(norm)) {
    return {
      type: 'CREATE_SUPPLIER_ORDER',
      confidence: 0.92,
      slots: { reorderAll: true, lines: [] },
    };
  }

  if (/\border\s+(?:bhejo|banao|karo)\b/.test(norm) && /\bko\b/.test(norm)) {
    // "atta kam hai Ramesh ko 5 bag ka order bhejo"
    const lines = extractItemLines(norm);
    const afterHaiMatch = norm.match(/\b(?:hai|hain)\s+([a-z\s]+?)\s+ko\s+\d/);
    const koMatch =
      afterHaiMatch ?? norm.match(/\b([a-z]+(?:\s+(?:traders|wholesale|distributors))?)\s+ko\s+\d/);
    let supplier = koMatch ? titleCaseName(cleanEntityPhrase(koMatch[1])) : undefined;
    if (!supplier && context?.suppliers) {
      for (const s of context.suppliers) {
        if (norm.includes(s.toLowerCase().split(' ')[0])) {
          supplier = s;
          break;
        }
      }
    }
    // If lines didn't capture item name (because "atta" appeared earlier: "atta kam hai Ramesh ko 5 bag ka order bhejo"), patch item name!
    if (lines.length === 0) {
      const qtyUnitMatch = norm.match(
        new RegExp(`(\\d+(?:\\.\\d+)?)\\s+(${KNOWN_UNITS.join('|')})`)
      );
      const itemPrefix = norm.match(/^([a-z0-9\s]+?)\s+(?:kam|khatam)\b/);
      if (qtyUnitMatch && itemPrefix) {
        const { qty, unit } = normalizeQtyAndUnit(Number(qtyUnitMatch[1]), qtyUnitMatch[2]);
        lines.push({ name: titleCaseName(itemPrefix[1]), qty, unit });
      }
    }
    return {
      type: 'CREATE_SUPPLIER_ORDER',
      confidence: 0.91,
      slots: { supplier, lines },
    };
  }

  if (/\b(expiry|expire)\b/.test(norm)) {
    if (/\b(kitna aane wala|kya expire|expiring)\b/.test(norm)) {
      return { type: 'QUERY_STOCK', confidence: 0.9, slots: { filter: 'expiring' } };
    }
    const itemMatch = norm.match(/^([a-z0-9\s]+?)\s+(?:ka|ki)\s+expiry\b/);
    return {
      type: 'SET_EXPIRY',
      confidence: 0.91,
      slots: {
        item: itemMatch ? titleCaseName(itemMatch[1]) : undefined,
        expiryDate: resolveRelativeDate(norm, today),
      },
    };
  }

  if (/\b(khatam|khatm|out of stock)\b/.test(norm)) {
    const itemName = titleCaseName(
      norm.replace(/\b(khatam|khatm|ho gaya|ho gayi|hai|out of stock)\b/g, ' ').trim()
    );
    return {
      type: 'MARK_LOW_STOCK',
      confidence: 0.93,
      slots: { item: itemName },
    };
  }

  if (/\bse\s+kam\s+ho\s+to\b/.test(norm)) {
    const m = norm.match(/^([a-z0-9\s]+?)\s+(\d+(?:\.\d+)?)\s+se\s+kam/);
    return {
      type: 'SET_LOW_STOCK_LEVEL',
      confidence: 0.91,
      slots: {
        item: m ? titleCaseName(m[1]) : undefined,
        qty: m ? Number(m[2]) : undefined,
      },
    };
  }

  if (/\bka\s+stock\b/.test(norm) || /\bstock\s+\d+/.test(norm)) {
    const itemMatch = norm.match(/^([a-z0-9\s]+?)\s+ka\s+stock/);
    const qtyMatch = norm.match(
      new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(${KNOWN_UNITS.join('|')})?\\s*(?:hai)?$`)
    );
    const qty = qtyMatch ? Number(qtyMatch[1]) : undefined;
    const rawUnit = qtyMatch?.[2];
    const unit = rawUnit ? normalizeUnit(rawUnit) ?? 'pcs' : undefined;
    return {
      type: 'SET_STOCK',
      confidence: 0.92,
      slots: {
        item: itemMatch ? titleCaseName(itemMatch[1]) : undefined,
        qty,
        unit,
      },
    };
  }

  if (/\b(kya kya kam hai|low stock|nahi bik raha|dead stock|stock batao)\b/.test(norm)) {
    const filter = /\b(nahi bik raha|dead)\b/.test(norm) ? 'dead' : 'low';
    return { type: 'QUERY_STOCK', confidence: 0.92, slots: { filter } };
  }

  // 6. Bol-Order intents
  if (/\b(pichla order dubara|repeat order|pichla order)\b/.test(norm)) {
    return {
      type: 'REPEAT_ORDER',
      confidence: 0.92,
      slots: { customer: extractCustomerPrefix(norm) },
    };
  }

  if (/\border\b/.test(norm) && /\b(pack ho gaya|nikal gaya|pahunch gaya|deliver ho gaya|paisa mil gaya|cancel)\b/.test(norm)) {
    let status = 'CONFIRMED';
    if (norm.includes('pack')) status = 'PACKED';
    else if (norm.includes('nikal')) status = 'OUT_FOR_DELIVERY';
    else if (norm.includes('pahunch') || norm.includes('deliver')) status = 'DELIVERED';
    else if (norm.includes('paisa mil')) status = 'PAID';
    else if (norm.includes('cancel')) status = 'CANCELLED';
    return {
      type: 'UPDATE_ORDER_STATUS',
      confidence: 0.92,
      slots: {
        customer: extractCustomerPrefix(norm),
        status,
      },
    };
  }

  if (/\bka\s+order\b/.test(norm) || /^order\b/.test(norm)) {
    const customer = extractCustomerPrefix(norm);
    const afterOrder = norm.replace(/^.*?\border\b\s*/, '');
    const lines = extractItemLines(afterOrder);
    const delivery = /\b(delivery|deliver|bhej|ghar)\b/.test(norm);
    return {
      type: 'CREATE_ORDER',
      confidence: 0.91,
      slots: {
        customer,
        lines,
        delivery,
      },
    };
  }

  // 7. Bol-Vasooli intents
  if (/\breminder\s+mat\s+bhejo\b|\breminder\s+band\b/.test(norm)) {
    return {
      type: 'OPT_OUT_REMINDERS',
      confidence: 0.94,
      slots: { customer: extractCustomerPrefix(norm) },
    };
  }

  if (/\b(yaad dilao|reminder bhejo)\b/.test(norm)) {
    const daysMatch = norm.match(/\b(\d+)\s*din\b/);
    const customer = /\bsabko\b|\bwalon\b/.test(norm)
      ? undefined
      : extractCustomerPrefix(norm);
    return {
      type: 'SEND_REMINDERS',
      confidence: 0.92,
      slots: {
        minDays: daysMatch ? Number(daysMatch[1]) : undefined,
        customer,
        all: /\bsabko\b/.test(norm),
      },
    };
  }

  if (/\b(ne kaha|bola .* denge|promise)\b/.test(norm)) {
    const customer = extractCustomerPrefix(norm);
    const date = resolveRelativeDate(norm, today);
    const amt = extractAmountRupees(norm);
    return {
      type: 'PROMISE_TO_PAY',
      confidence: 0.91,
      slots: {
        customer,
        date,
        amountPaise: amt !== undefined ? Math.round(amt * 100) : undefined,
      },
    };
  }

  if (/\b(write off|maaf karo)\b/.test(norm)) {
    const customer = extractCustomerPrefix(norm);
    const amt = extractAmountRupees(norm);
    return {
      type: 'WRITE_OFF',
      confidence: 0.93,
      slots: {
        customer,
        amountPaise: amt !== undefined ? Math.round(amt * 100) : undefined,
      },
    };
  }

  if (/\b(ki limit|credit limit)\b/.test(norm)) {
    const customer = extractCustomerPrefix(norm);
    const amt = extractAmountRupees(norm);
    return {
      type: 'SET_CREDIT_LIMIT',
      confidence: 0.92,
      slots: {
        customer,
        amountPaise: amt !== undefined ? Math.round(amt * 100) : undefined,
      },
    };
  }

  // 8. Bol-Khata intents
  // Helper events
  if (/\badvance\b/.test(norm) && /\b(diya|diye|liya|liye)\b/.test(norm)) {
    const koMatch = norm.match(/^([a-z\s]+?)\s+(?:ko|ne)\b/);
    const amt = extractAmountRupees(norm);
    return {
      type: 'HELPER_EVENT',
      confidence: 0.93,
      slots: {
        helper: koMatch ? titleCaseName(koMatch[1]) : undefined,
        type: 'advance',
        amountPaise: amt !== undefined ? Math.round(amt * 100) : undefined,
        date: toIstDateString(today),
      },
    };
  }
  if (/\b(aaj nahi aaya|nahi aayi|absent)\b/.test(norm)) {
    const nameMatch = norm.match(/^([a-z\s]+?)\s+(?:aaj|nahi|absent)\b/);
    return {
      type: 'HELPER_EVENT',
      confidence: 0.91,
      slots: {
        helper: nameMatch ? titleCaseName(nameMatch[1]) : undefined,
        type: 'absent',
        date: toIstDateString(today),
      },
    };
  }

  // Set customer phone or reminder language
  const phoneMatch = norm.match(/\b(\d{10})\b/);
  if (phoneMatch && /\b(number|phone|mobile)\b/.test(norm)) {
    return {
      type: 'SET_CUSTOMER_INFO',
      confidence: 0.94,
      slots: {
        customer: extractCustomerPrefix(norm),
        phone: phoneMatch[1],
      },
    };
  }
  if (/\b(tamil|kannada|marathi|hindi|english)\s+mein\s+reminder\b/.test(norm)) {
    const m = norm.match(/\b(tamil|kannada|marathi|hindi|english)\s+mein\s+reminder\b/);
    const target = m ? langMap[m[1]] : 'hi';
    return {
      type: 'SET_CUSTOMER_INFO',
      confidence: 0.92,
      slots: {
        customer: extractCustomerPrefix(norm),
        language: target,
      },
    };
  }

  // Queries: pending list, vasooli summary, balance
  if (/\b(kiska kitna baa?ki|kisko kitna baa?ki|kiske kitne baa?ki|vasooli ka haal)\b/.test(norm)) {
    return {
      type: 'QUERY_PENDING',
      confidence: 0.95,
      slots: { vasooliSummary: norm.includes('vasooli') },
    };
  }

  if (/\b(kitna baa?ki|kitne baa?ki|kitna dena hai|kitna lena hai|ka balance|ka hisaab)\b/.test(norm)) {
    const entityName = extractCustomerPrefix(norm);
    // Check if Raju / helper hisaab
    if (
      entityName &&
      context?.helpers?.some((h) => h.toLowerCase() === entityName.toLowerCase())
    ) {
      return {
        type: 'HELPER_EVENT',
        confidence: 0.9,
        slots: { helper: entityName, type: 'query' },
      };
    }
    return {
      type: 'QUERY_BALANCE',
      confidence: 0.93,
      slots: {
        customer: entityName,
        isSupplier: entityName ? isSupplierName(entityName, context?.suppliers) : false,
      },
    };
  }

  // Personal withdrawal
  if (/\b(ghar ke liye|apne liye|personal)\b/.test(norm) && /\b(nikale|nikala|liya|liye)\b/.test(norm)) {
    const amt = extractAmountRupees(norm);
    return {
      type: 'PERSONAL_WITHDRAWAL',
      confidence: 0.94,
      slots: {
        amountPaise: amt !== undefined ? Math.round(amt * 100) : undefined,
        note: rawTranscript.trim(),
      },
    };
  }

  // Expense
  if (/\b(bijli|electricity|kiraya|rent|tankhwah|salary|gaadi|transport|bill|kharch|kharcha)\b/.test(norm)) {
    const amt = extractAmountRupees(norm);
    return {
      type: 'RECORD_EXPENSE',
      confidence: 0.92,
      slots: {
        category: detectExpenseCategory(norm),
        amountPaise: amt !== undefined ? Math.round(amt * 100) : undefined,
        mode: detectMode(norm) ?? 'cash',
        note: rawTranscript.trim(),
      },
    };
  }

  // Credit (udhaar) — check before bare sale when "udhaar" / "baaki" is present!
  if (/\b(udhaar|udhar|baaki|baki)\b/.test(norm)) {
    const customer = extractCreditCustomer(norm, context);
    const built = buildAddCreditIntent(rawTranscript, norm, customer, 0.95);
    const ok = Boolean(customer && built.amt !== undefined && built.amt > 0);
    return {
      ...built.intent,
      confidence: ok ? 0.95 : 0.78,
    };
  }

  // Natural Hindi/Hinglish credit: "baad mein denge", "khate mein ... add/jod do",
  // goods/cash taken without paying ("liye", "leke gaye", "uthaya"), or
  // direct add/likho rupee for any customer ("pandeyji ka 300 add karo", "pandeyji ke naam 300 likho").
  const explicitMode = detectMode(norm);
  const hasPaymentVerb = /\b(diye|diya|bheje|bheja|jama|mila|mile|paid|received)\b/.test(norm);
  const hasCreditVerb =
    /\b(?:add(?:\s+karo?)?|likho|likh|jodo|jod|daalo|dalo|chadhao|chadha|note(?:\s+karo?)?)\b/.test(
      norm
    );
  const isDeferredOrAccount =
    /\bbaad (?:mein|me|main)\b.*\b(?:denge|dega|degi|dunga|de denge|chukayenge)\b/.test(norm) ||
    (/\b(?:khate|khaate|khata|khaata|hisaab|hisab)\s+(?:mein|me|main)\b/.test(norm) &&
      hasCreditVerb);
  const isCreditByTake =
    (/\b(?:liye|liya|li|lie|(?:leke|lekar|lege|le)\s*(?:gaye|gayi|gaya|gae|liye|liya|ja)|(?:saman|saaman)\s+(?:liya|liye|gaye|gayi|gaya)|uthaya|uthaye|uthaaya)\b/.test(
      norm
    ) ||
      /\bka\s+(?:saman|saaman)\b/.test(norm)) &&
    !/\b(?:advance|ghar|apne liye|personal|wapas|vapas)\b/.test(norm);

  if (!explicitMode && /\d/.test(norm)) {
    const customer =
      extractCreditCustomer(norm, context) ??
      extractLeadingName(norm);

    if (isDeferredOrAccount || isCreditByTake) {
      const conf = isCreditByTake ? (customer ? 0.92 : 0.78) : customer ? 0.9 : 0.78;
      const built = buildAddCreditIntent(rawTranscript, norm, customer, conf);
      const hasSaman = isCreditByTake && /\b(saman|saaman)\b/.test(norm);
      if (
        (customer && (built.amt !== undefined || built.items.length > 0)) ||
        (hasSaman && built.amt !== undefined) ||
        (isDeferredOrAccount && built.amt !== undefined && built.amt > 0)
      ) {
        return built.intent;
      }
    }

    if (
      !hasPaymentVerb &&
      hasCreditVerb &&
      !/\b(?:bika|bike|bikri|sale|becha|bechi|order|stock|rate|price|kiska|kitna)\b/.test(norm)
    ) {
      const built = buildAddCreditIntent(rawTranscript, norm, customer, customer ? 0.91 : 0.78);
      if (built.items.length === 0 && built.amt !== undefined && built.amt > 0) {
        return built.intent;
      }
    }
  }

  // Supplier payment ("Ramesh ko 2000 diye") vs Customer payment ("Sharma ji ne 200 diye")
  if (/\b(diye|diya|bheje|bheja|jama|mila|mile|paid|received)\b/.test(norm)) {
    const entity = extractCustomerPrefix(norm);
    const amt = extractAmountRupees(norm);
    const amountPaise = amt !== undefined ? Math.round(amt * 100) : undefined;
    const mode = explicitMode ?? 'cash';

    if (
      entity &&
      (/\bko\b/.test(norm) || isSupplierName(entity, context?.suppliers)) &&
      isSupplierName(entity, context?.suppliers)
    ) {
      return {
        type: 'SUPPLIER_PAYMENT',
        confidence: 0.93,
        slots: { supplier: entity, amountPaise, mode },
      };
    }

    if (entity || amountPaise !== undefined) {
      return {
        type: 'RECORD_PAYMENT',
        confidence: entity && amountPaise !== undefined ? 0.94 : 0.78,
        slots: {
          customer: entity,
          amountPaise,
          mode,
        },
      };
    }
  }

  // Record Sale (item lines or "bika" / "sale")
  const saleLines = extractItemLines(norm);
  if (/\b(bika|bike|bikri|sale|becha|bechi)\b/.test(norm) || saleLines.length > 0) {
    const amt = extractAmountRupees(
      norm,
      saleLines.map((l) => l.qty)
    );
    const mode = explicitMode ?? 'cash';
    const customer = /\b(aaj)\b/.test(norm)
      ? undefined
      : explicitMode
        ? extractLeadingCustomer(norm, context)
        : extractCustomerPrefix(norm);
    return {
      type: 'RECORD_SALE',
      confidence: saleLines.length > 0 || amt !== undefined ? 0.92 : 0.72,
      slots: {
        items: saleLines,
        amountPaise: amt !== undefined ? Math.round(amt * 100) : undefined,
        mode,
        customer,
      },
    };
  }

  return null;
}

// Words that finish a ledger action ("...200 diye", "...90 cash", "...udhaar likho").
const CLAUSE_END =
  /\b(?:diye|diya|di|bheje|bheja|jama|mile|mila|udhaar|udhar|likho|likh do|likha|bika|bike|becha|bechi|cash|upi|nikale|nikala|kharcha|advance|gaye|gayi|gaya|liya)$/;
// Words that start or carry a ledger action on the right-hand side.
const CLAUSE_ACTION =
  /\b(?:diye|diya|di|bheje|bheja|jama|mile|mila|udhaar|udhar|baaki|baki|likho|bika|bike|becha|bechi|sale|nikale|nikala|kharcha|bill|advance|saman|saaman|leke|lekar|lege)\b/;

/**
 * Splits "A aur B" into two clauses only when A is a finished action and B
 * carries its own action, e.g. "Sharma ji ne 200 diye aur Verma ji ke 100
 * udhaar". Item lists joined by "aur" ("2 kilo chawal aur 1 litre tel") stay
 * one clause because the left side does not end in an action word.
 */
export function splitIntoClauses(normalized: string): string[] {
  const coarse = normalized
    .split(/\s*(?:,\s*(?:aur|and|phir)\s+|\.\s+|;\s*)/i)
    .map((part) => part.trim())
    .filter(Boolean);

  const clauses: string[] = [];
  for (const part of coarse) {
    const pieces = part.split(/\s+(?:aur|and|phir|fir)\s+/i);
    let current = pieces[0];
    for (let i = 1; i < pieces.length; i++) {
      const left = current.replace(/[,\s]+$/, '');
      const right = pieces[i];
      if (CLAUSE_END.test(left) && CLAUSE_ACTION.test(right)) {
        clauses.push(left);
        current = right;
      } else {
        current = `${current} aur ${right}`;
      }
    }
    clauses.push(current.replace(/[,\s]+$/, ''));
  }
  return clauses.filter(Boolean);
}

const PRONOUN_REF_RE =
  /\b(?:unke|unka|unki|unko|unhe|uske|uska|uski|usko|inke|inka|inki|inko|their|his|her|them)\b/;

/**
 * Combines follow-up pronoun clauses ("Om bhai ne 4 kilo cheeni liya. 500 rupee
 * dal do unke khate mein.") into the preceding customer's entry instead of asking
 * for a customer a second time.
 */
function mergePronounCreditClauses(
  clauses: string[],
  parsedPairs: { clause: string; intent: Intent }[]
): Intent[] {
  const merged: Intent[] = [];
  for (const { clause, intent } of parsedPairs) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      prev.type === 'ADD_CREDIT' &&
      prev.slots.customer &&
      intent.type === 'ADD_CREDIT' &&
      !intent.slots.customer
    ) {
      const prevHasAmount =
        typeof prev.slots.amountPaise === 'number' && prev.slots.amountPaise > 0;
      const currHasAmount =
        typeof intent.slots.amountPaise === 'number' && intent.slots.amountPaise > 0;
      if (!prevHasAmount && currHasAmount) {
        merged[merged.length - 1] = {
          ...prev,
          confidence: Math.max(prev.confidence, 0.92),
          slots: {
            ...prev.slots,
            amountPaise: intent.slots.amountPaise,
            items: prev.slots.items ?? intent.slots.items,
          },
        };
        continue;
      }
      if (PRONOUN_REF_RE.test(clause) || clauses.length > 1) {
        merged.push({
          ...intent,
          confidence: Math.max(intent.confidence, 0.9),
          slots: { ...intent.slots, customer: prev.slots.customer },
        });
        continue;
      }
    }
    merged.push(intent);
  }
  return merged;
}

/**
 * Deterministic rule parser (fast path + offline fallback).
 */
export function parseWithRules(
  transcript: string,
  langHint: Lang = 'hi',
  context?: RuleParserContext
): ParseResult {
  const { normalized, hasNonLatinScript } = normalizeUtterance(transcript);

  if (!normalized || hasNonLatinScript) {
    return {
      transcript,
      language: hasNonLatinScript ? langHint : 'mixed',
      confidence: 0.25,
      intents: [{ type: 'UNKNOWN', confidence: 0.25, slots: {} }],
    };
  }

  // Check if utterance has two distinct clauses (e.g. a sale + a credit in one sentence)
  const splitCandidates = splitIntoClauses(normalized);

  let intents: Intent[] = [];
  if (splitCandidates.length > 1) {
    const parsedPairs: { clause: string; intent: Intent }[] = [];
    for (const part of splitCandidates) {
      const intent = parseSingleClause(transcript, part, context);
      if (intent && intent.type !== 'UNKNOWN') {
        parsedPairs.push({ clause: part, intent });
      }
    }
    intents = mergePronounCreditClauses(splitCandidates, parsedPairs);
  }

  if (intents.length === 0) {
    const single = parseSingleClause(transcript, normalized, context);
    if (single) {
      intents.push(single);
    }
  }

  if (intents.length === 0) {
    return {
      transcript,
      language: langHint,
      confidence: 0.2,
      intents: [{ type: 'UNKNOWN', confidence: 0.2, slots: {} }],
    };
  }

  // Check missing slots for clarify hints
  const first = intents[0];
  let needsClarification: ParseResult['needsClarification'];

  if (first.type === 'ADD_CREDIT') {
    if (!first.slots.customer) {
      needsClarification = { slot: 'customer', question_key: 'replies.ask_customer' };
    } else if (
      typeof first.slots.amountPaise !== 'number' ||
      first.slots.amountPaise <= 0
    ) {
      needsClarification = { slot: 'amount', question_key: 'replies.ask_amount' };
    }
  } else if (first.type === 'RECORD_PAYMENT') {
    if (!first.slots.customer) {
      needsClarification = { slot: 'customer', question_key: 'replies.ask_customer' };
    } else if (
      typeof first.slots.amountPaise !== 'number' ||
      first.slots.amountPaise <= 0
    ) {
      needsClarification = { slot: 'amount', question_key: 'replies.ask_amount' };
    }
  }

  const avgConf =
    intents.reduce((acc, it) => acc + it.confidence, 0) / intents.length;

  return {
    transcript,
    language: langHint,
    confidence: Number(avgConf.toFixed(2)),
    intents,
    needsClarification,
  };
}
