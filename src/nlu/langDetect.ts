import type { Lang } from '@/db/types';

const MARATHI_DEVANAGARI_RE =
  /(?:आहे|आहेत|नाही|यांचे|यांनी|यांचा|यांची|लिहा|लिहून|दिले|दिलेत|किती|सांगा|पाठवले|संपला|संपले|नको|बरोबर|रोख|तुमचे|माझे)/;

const MARATHI_LATIN_RE =
  /\b(?:yaanni|yanni|yanne|yaanche|yanche|yaancha|yancha|yaanchi|yanchi|liha|lihun|dile|dilet|pathavle|kiti|aahe|ahe|sampla|sampale|naahi|nako|barobar|shambhar|donashe|donshe|tinshe|charshe|pachshe|pannas|vees|daha|hoy)\b/g;

const HINDI_LATIN_RE =
  /\b(?:ka|ke|ki|ko|ne|se|pe|par|mein|me|main|hai|hain|hua|hui|hue|likho|likh|likha|jodo|jod|dalo|daalo|daal|dal|chadhao|chadha|batao|bataiye|dikhao|samjhao|kitna|kitne|kitni|kiska|kisko|kiske|kaun|kya|sabse|sabko|walon|baaki|baki|udhaar|udhar|hisaab|hisab|khata|khaata|khate|khaate|bika|bike|bikri|becha|bechi|munafa|kamai|kharcha|kharch|bijli|kiraya|nikale|nikala|diye|diya|liye|liya|leke|lekar|lege|gaye|gayi|gaya|uthaya|bhejo|bheje|rakho|maaf|karo|karna|karni|hona|chahiye|aaj|kal|parso|abhi|baad|unke|unka|unki|unko|uske|uska|uski|inke|inka|rupaye|rupiye|rupaya|haan|han|haa|hanji|nahi|nahin|nahee|sahi|theek|thik|galat|naam|paisa|paise|mila|mile|khatam|khatm|zyada|jada|jyaada|kam|dukaan|dukan|yaar|arre|arey|bhai|bhaiya|kaka|didi|saman|saaman|wapas|rehne|chhodo|band|shuru|denge|dega|degi|dunga|banao|mangao|aaya|aayi|pahla|dusra|doosra)\b/g;

const ENGLISH_LATIN_RE =
  /\b(?:what|whats|how|who|which|where|when|add|write|note|record|put|credit|paid|pay|received|collected|gave|give|owe|owes|balance|dues|due|profit|earnings|sales|sale|expenses|expense|total|today|todays|yesterday|week|month|summary|report|reminder|reminders|remind|everyone|everybody|all|from|for|into|account|ledger|yes|no|cancel|confirm|correct|wrong|please|is|are|was|does|do|did|have|has|out|stock|by|via|new|customer|amount|rupees|sold|bought|price|rate|cost|first|second|repeat|undo|help)\b/g;

export function normalizeSttLangCode(code?: string | null): Lang | null {
  if (!code) return null;
  const base = code.trim().toLowerCase().split(/[-_]/)[0];
  if (base === 'hi' || base === 'en' || base === 'ta' || base === 'kn' || base === 'mr') {
    return base;
  }
  return null;
}

/**
 * Detects which supported language (`hi`, `en`, `ta`, `kn`, `mr`) the speaker used
 * so spoken/visual replies match the user's utterance language regardless of UI settings.
 */
export function detectUtteranceLang(
  transcript: string,
  fallbackLang: Lang = 'hi',
  sttDetectedLang?: string | null
): Lang {
  const trimmed = transcript.trim();
  if (!trimmed) return fallbackLang;

  // 1. Native script signals are unambiguous.
  if (/[\u0B80-\u0BFF]/.test(trimmed)) return 'ta';
  if (/[\u0C80-\u0CFF]/.test(trimmed)) return 'kn';
  const sttLang = normalizeSttLangCode(sttDetectedLang);
  if (/[\u0900-\u097F]/.test(trimmed)) {
    if (MARATHI_DEVANAGARI_RE.test(trimmed)) return 'mr';
    if (sttLang === 'mr') return 'mr';
    if (fallbackLang === 'mr' && !/(?:है|हैं|नहीं|रुपये|लिखो|उधार|कितना|क्या|दिए|लिए)/.test(trimmed)) {
      return 'mr';
    }
    return 'hi';
  }

  // 2. Tamil / Kannada STT translations arrive as English text with detectedLanguage ta/kn.
  if (sttLang === 'ta' || sttLang === 'kn') {
    return sttLang;
  }

  // 3. Romanized / ASCII lexical scoring (Hinglish vs English vs Roman Marathi).
  const lower = trimmed
    .toLowerCase()
    .replace(/(?:'s|’s)\b/g, '')
    .replace(/[^a-z\s]/g, ' ');

  const mrHits = (lower.match(MARATHI_LATIN_RE) ?? []).length;
  const hiHits = (lower.match(HINDI_LATIN_RE) ?? []).length;
  const enHits = (lower.match(ENGLISH_LATIN_RE) ?? []).length;

  if (mrHits > 0 && mrHits >= hiHits && mrHits > enHits) return 'mr';
  if (hiHits > 0 && hiHits >= enHits) return 'hi';
  if (enHits > 0 && enHits > hiHits) return 'en';

  // Neutral utterances ("300", "Pandey ji", "ok") stay in the active conversation language.
  return fallbackLang;
}
