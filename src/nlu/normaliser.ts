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
    // Devanagari transliteration vs. how owners typed the name:
    // वर्मा -> "varma" (Verma), गौडा -> "gauda" (Gowda).
    // Normalize ow/au/ou before w -> v so "gowda" becomes "goda", not "govda".
    .replace(/ow|au|ou/g, 'o')
    .replace(/w/g, 'v')
    .replace(/z/g, 'j')
    .replace(/e/g, 'a')
    .replace(/(.)\1+/g, '$1');

  return joined.trim();
}

export interface NormalizedUtterance {
  raw: string;
  normalized: string;
  hasNonLatinScript: boolean;
}

const DEVANAGARI_LOANWORDS: [string, string][] = [
  ['गूगल पे', 'gpay'],
  ['फोन पे', 'phonepe'],
  ['फ़ोन पे', 'phonepe'],
  ['पे टी एम', 'paytm'],
  ['सर्फ एक्सेल', 'surf excel'],
  ['पारले जी', 'parle g'],
  ['गुड डे', 'good day'],
  ['चाय पत्ती', 'chai patti'],
  ['तूर दाल', 'toor dal'],
  ['यूपीआई', 'upi'],
  ['फोनपे', 'phonepe'],
  ['फ़ोनपे', 'phonepe'],
  ['पेटीएम', 'paytm'],
  ['जीपे', 'gpay'],
  ['ऑनलाइन', 'online'],
  ['कैश', 'cash'],
  ['नकद', 'nakad'],
  ['रुपयों', 'rupaye'],
  ['रुपये', 'rupaye'],
  ['रुपए', 'rupaye'],
  ['रुपया', 'rupaye'],
  ['रूपयों', 'rupaye'],
  ['रूपये', 'rupaye'],
  ['रूपए', 'rupaye'],
  ['रूपया', 'rupaye'],
  ['खाते', 'khate'],
  ['खाता', 'khata'],
  ['नाम', 'naam'],
  ['ऐड', 'add'],
  ['जोड़ो', 'jodo'],
  ['जोड़', 'jod'],
  ['नया', 'naya'],
  ['नए', 'naye'],
  ['पैकेट', 'packet'],
  ['पाकेट', 'packet'],
  ['किलोग्राम', 'kilogram'],
  ['किलो', 'kilo'],
  ['लीटर', 'litre'],
  ['लिटर', 'litre'],
  ['ग्राम', 'gram'],
  ['ग्रॅम', 'gram'],
  ['दर्जन', 'dozen'],
  ['डिब्बा', 'box'],
  ['डब्बा', 'box'],
  ['बोरी', 'bag'],
  ['कट्टा', 'bag'],
  ['पीस', 'pcs'],
  ['ऑर्डर', 'order'],
  ['आर्डर', 'order'],
  ['स्टॉक', 'stock'],
  ['कस्टमर', 'customer'],
  ['सप्लायर', 'supplier'],
  ['डिलीवरी', 'delivery'],
  ['डिलिवरी', 'delivery'],
  ['एक्सपायरी', 'expiry'],
  ['एक्सपायर', 'expire'],
  ['लिमिट', 'limit'],
  ['प्रॉफिट', 'profit'],
  ['टोटल', 'total'],
  ['सेल', 'sale'],
  ['बिल', 'bill'],
  ['स्कीम', 'scheme'],
  ['रेट', 'rate'],
  ['प्राइस', 'price'],
  ['कैंसिल', 'cancel'],
  ['रिमाइंडर', 'reminder'],
  ['स्टेटमेंट', 'statement'],
  ['इनवॉइस', 'invoice'],
  ['पासपोर्ट', 'passport'],
  ['जीएसटी', 'gst'],
  ['बैलेंस', 'balance'],
  ['ओके', 'ok'],
  ['यस', 'yes'],
  ['अंडू', 'undo'],
  ['हेल्प', 'help'],
  ['उधारी', 'udhaar'],
  ['उधार', 'udhaar'],
  ['लिखो', 'likho'],
  ['मैगी', 'maggi'],
  ['सर्फ', 'surf'],
  ['बिस्कुट', 'biscuit'],
  ['बिस्किट', 'biscuit'],
  ['पारले', 'parle'],
  ['लक्स', 'lux'],
  ['डाबर', 'dabur'],
  ['सनफीस्ट', 'sunfeast'],
  ['चीनी', 'cheeni'],
  ['चावल', 'chawal'],
  ['आटा', 'atta'],
  ['नमक', 'namak'],
  ['दूध', 'doodh'],
  ['दही', 'dahi'],
  ['हल्दी', 'haldi'],
  ['तेल', 'tel'],
  ['ब्रेड', 'bread'],
  ['अगरबत्ती', 'agarbatti'],
  ['बिजली', 'bijli'],
  ['किराया', 'kiraya'],
  ['सैलरी', 'salary'],
  ['ट्रांसपोर्ट', 'transport'],
  ['राइट ऑफ', 'write off'],
  ['राइट-ऑफ', 'write off'],
  ['एडवांस', 'advance'],
  ['एडवान्स', 'advance'],
  ['एंट्री', 'entry'],
  ['ऐंट्री', 'entry'],
  ['पेमेंट', 'payment'],
  ['क्रेडिट', 'credit'],
  ['कैंसल', 'cancel'],
  ['रिपीट', 'repeat'],
  ['समरी', 'summary'],
  ['हिसाब', 'hisaab'],
  ['याद', 'yaad'],
  ['ज़्यादा', 'zyada'],
  ['ज्यादा', 'zyada'],
  ['नहीं', 'nahi'],
  ['नही', 'nahi'],
  ['नाही', 'nahi'],
  ['हफ़्ते', 'hafte'],
  ['हफ्ते', 'hafte'],
  ['हफ़्ता', 'hafta'],
  ['हफ्ता', 'hafta'],
  ['मुनाफ़ा', 'munafa'],
  ['मुनाफा', 'munafa'],
  ['सामान', 'saman'],
  ['समान', 'saman'],
  ['लेकर', 'lekar'],
  ['लेके', 'leke'],
  ['रुपीज', 'rupaye'],
  ['ख़त्म', 'khatam'],
  ['खत्म', 'khatam'],
  ['ख़तम', 'khatam'],
  ['खतम', 'khatam'],
];

const REGIONAL_SCRIPT_LOANWORDS: [string, string][] = [
  ['ரூபாய்', 'rupaye'],
  ['கடன்', 'udhaar'],
  ['எழுது', 'likho'],
  ['நினைவூட்டு', 'ko yaad dilao'],
  ['நினைவூட்ட', 'ko yaad dilao'],
  ['நினைவூட்டல்', 'ko yaad dilao'],
  ['கொடுத்தார்', 'ne diye'],
  ['வரவு', 'diye'],
  ['ರೂಪಾಯಿ', 'rupaye'],
  ['ಸಾಲ', 'udhaar'],
  ['ಬರೆಯಿರಿ', 'likho'],
  ['ನೆನಪಿಸಿ', 'ko yaad dilao'],
  ['ಕೊಟ್ಟರು', 'ne diye'],
];

/**
 * Chrome's hi-IN / mr-IN recognisers return Devanagari, and letter-by-letter
 * transliteration spells words differently from the Hinglish the rules use
 * ("दिए" -> "die", "कितना" -> "kitana"). These map the transliterated forms
 * (and common Marathi verbs) to the canonical rule tokens.
 */
const SPOKEN_WORD_CANON: Record<string, string> = {
  die: 'diye',
  diyee: 'diye',
  diyae: 'diye',
  lie: 'liye',
  liyee: 'liye',
  gae: 'gaye',
  gai: 'gayi',
  kitana: 'kitna',
  kitane: 'kitne',
  kitani: 'kitni',
  kisaka: 'kiska',
  kisako: 'kisko',
  kisake: 'kiske',
  sabako: 'sabko',
  sabase: 'sabse',
  jyada: 'zyada',
  jyaada: 'zyada',
  jada: 'zyada',
  haphte: 'hafte',
  haphta: 'hafta',
  munapha: 'munafa',
  nahin: 'nahi',
  naheen: 'nahi',
  nahee: 'nahi',
  yad: 'yaad',
  hisab: 'hisaab',
  saaman: 'saman',
  saamaan: 'saman',
  samaan: 'saman',
  lege: 'leke',
  rupee: 'rupaye',
  roopaye: 'rupaye',
  roopay: 'rupaye',
  roopiya: 'rupaye',
  roopiye: 'rupaye',
  rupaiye: 'rupaye',
  rupye: 'rupaye',
  rupey: 'rupaye',
  udhar: 'udhaar',
  dilao: 'dilao',
  valon: 'walon',
  vale: 'wale',
  vala: 'wala',
  vali: 'wali',
  pichhali: 'pichli',
  pichhli: 'pichli',
  entri: 'entry',
  huaa: 'hua',
  hue: 'hue',
  galti: 'galat',
  mila: 'mila',
  bheji: 'bheje',
  // Marathi (mr-IN) verbs and particles -> Hindi rule tokens
  dile: 'diye',
  dilet: 'diye',
  pathavle: 'bheje',
  yanni: 'ne',
  yanne: 'ne',
  yanche: 'ke',
  yancha: 'ka',
  yanchi: 'ki',
  liha: 'likho',
  lihun: 'likh',
  kiti: 'kitna',
  ahe: 'hai',
  aahe: 'hai',
  sampla: 'khatam',
  sampale: 'khatam',
  sample: 'khatam',
  udhari: 'udhaar',
  // Sarvam translit spellings of Marathi particles
  yaanni: 'ne',
  yaanne: 'ne',
  yaanche: 'ke',
  yaancha: 'ka',
  yaanchi: 'ki',
  // Marathi hundreds / numbers -> Hindi number words (numberWords handles the rest)
  shambhar: 'sau',
  ekshe: 'ek sau',
  donashe: 'do sau',
  donshe: 'do sau',
  tinashe: 'teen sau',
  tinshe: 'teen sau',
  charashe: 'chaar sau',
  charshe: 'chaar sau',
  pachashe: 'paanch sau',
  pachshe: 'paanch sau',
  sahashe: 'chhah sau',
  satashe: 'saat sau',
  satshe: 'saat sau',
  aathashe: 'aath sau',
  aathshe: 'aath sau',
  naushe: 'nau sau',
  navashe: 'nau sau',
  hajar: 'hazaar',
  pannas: 'pachaas',
  vees: 'bees',
  dahaa: 'das',
  daha: 'das',
};

// Conversational filler and "from me" words that carry no ledger meaning:
// "Pande ji ne mujhse 300 liye yaar" -> "pande ji ne 300 liye".
const FILLER_WORDS = new Set([
  'yaar', 'yar', 'arre', 'are', 'arey', 'accha', 'achha', 'acha', 'matlab', 'bas', 'toh', 'to',
  'na', 'hmm', 'umm', 'uh', 'bhai', 'bhaiya', 'boss', 'dekho', 'suno', 'zara', 'jara',
  'mujhse', 'mujhase', 'mujhe', 'humse', 'humase', 'hamse', 'hamase', 'mere', 'mera', 'meri', 'dukaan', 'dukan', 'shop', 'abhi',
  'please', 'plz', 'okay', 'so',
]);
const FILLER_KEEP_WHOLE = /^(?:na|nahi|haan|ok|okay|to)$/;

function canonicalizeSpokenWords(text: string): string {
  const words = text
    .split(' ')
    .map((w) => SPOKEN_WORD_CANON[w] ?? w);
  // Never strip a one-word reply ("ok", "na") — it is the whole answer.
  if (words.length === 1 && FILLER_KEEP_WHOLE.test(words[0])) return words[0];
  return words
    .filter((w, i, arr) => {
      if (!FILLER_WORDS.has(w)) return true;
      // keep "mere se"/"dukaan se" out, but keep "to" inside "to upi" etc. only at edges
      if (w === 'to' || w === 'na') return !(i === arr.length - 1 || i === 0);
      return false;
    })
    .join(' ');
}

/**
 * Chrome's en-IN recogniser returns English sentences; rewrite the common
 * shop phrasings into the Hinglish shapes the rule parser understands.
 * Runs after number words are turned into digits.
 */
const ENGLISH_REWRITES: [RegExp, string][] = [
  [/^(?:yes|yeah|yep|correct|right|that s right|ok(?:ay)?|sure|confirm|save it)(?: please)?$/, 'haan'],
  [/^(?:no|nope|wrong|not correct)$/, 'nahi'],
  [/^(?:no|wrong|not)\s+(?:it s\s+|its\s+|make it\s+)?(\d+(?:\.\d+)?)(?:\s*(?:rupees|rs))?$/, 'nahi $1'],
  [/^(?:undo|undo (?:that|it|the last entry)|remove the last entry|last entry (?:is )?wrong)$/, 'undo'],
  [/^(?:cancel|stop|leave it|never mind)$/, 'cancel'],
  [/\b(?:who owes (?:me )?(?:how much|money|what)|(?:show )?(?:all )?pending (?:dues|list|payments)|who has to pay)\b/, 'kiska kitna baaki'],
  [/^(?:how much (?:does|do|did)\s+)(.+?)\s+(?:owe|have to pay|need to pay)(?: me)?$/, '$1 ka kitna baaki'],
  [/^(?:what is|what s|whats|show)\s+(.+?)(?: s|'s)? (?:balance|dues|due)$/, '$1 ka kitna baaki'],
  [/^(.+?)(?: s|'s) balance$/, '$1 ka kitna baaki'],
  [/^(?:send )?remind(?:ers?)?(?: to)? (?:everyone|everybody|all|all customers)$/, 'sabko yaad dilao'],
  [/^remind (?:everyone|all) (?:who|with) .*?(\d+) days?.*$/, '$1 din se zyada baaki walon ko yaad dilao'],
  [/^(?:send (?:a )?reminder to|remind)\s+(.+)$/, '$1 ko yaad dilao'],
  // Credit: "add 350 credit for X", "give X 200 on credit", "X 200 rupees credit"
  [/^(?:add|write|note|put|record)?\s*(?:rs\s+)?(\d+(?:\.\d+)?)\s*(?:rupaye|rupees|rs)?\s+(?:on\s+)?credit\s+(?:for|to|in|into)\s+(.+)$/, '$2 ke $1 udhaar'],
  [/^(?:gave|give)\s+(.+?)\s+(?:rs\s+)?(\d+(?:\.\d+)?)\s*(?:rupaye|rupees|rs)?\s+(?:on\s+)?(?:credit|udhaar)$/, '$1 ke $2 udhaar'],
  [/^(.+?)(?<!\b(?:ke|ka|ki|ko|ne))\s+(?:rs\s+)?(\d+(?:\.\d+)?)\s*(?:rupaye|rupees|rs)?\s+(?:on\s+)?(?:credit|udhaar)$/, '$1 ke $2 udhaar'],
  [/^(?:credit|udhaar)\s+(?:rs\s+)?(\d+(?:\.\d+)?)\s*(?:rupaye|rupees|rs)?\s+(?:for|to|in|into)\s+(.+)$/, '$2 ke $1 udhaar'],
  // Payments: "received 200 from X", "X gave 200"
  [/^(?:received|got|collected)\s+(?:rs\s+)?(\d+(?:\.\d+)?)\s*(?:rupaye|rupees|rs)?\s+from\s+(.+?)(\s+(?:by|on|via|through)\s+(?:upi|cash|gpay|phonepe|paytm))?$/, '$2 ne $1 diye$3'],
  [/^(.+?)\s+(?:gave|paid|paid back|returned|sent)\s+(?:me\s+)?(.+)$/, '$1 ne $2 diye'],
  [/\b(?:by|on|via|through)\s+(upi|cash|gpay|phonepe|paytm)\b/, '$1'],
  // Stock
  [/^(.+?)\s+(?:is |has )?(?:finished|over|sold out|run out|ran out)$/, '$1 khatam'],
  // Hisaab
  [/\b(?:today s|todays|today's) (?:profit|earnings)\b/, 'aaj ka profit'],
  [/\b(?:what sold (?:the )?most|best selling|top selling)\b/, 'sabse zyada kya bika'],
  [/\b(?:close (?:the )?day|day end|end of day)\b/, 'din ka hisaab band karo'],
  [/\b(?:start (?:the )?day|good morning|morning briefing)\b/, 'aaj ka hisaab shuru'],
];

const EXPENSE_HINT_RE = /\b(?:bijli|electricity|kiraya|rent|tankhwah|salary|gaadi|transport|bill|kharch|kharcha|expense)\b/;

function rewriteEnglishPhrases(text: string): string {
  let out = text.replace(/\b(?:the|a|an|please|rupees only)\b/g, ' ').replace(/\s+/g, ' ').trim();
  // Sarvam 'translate' (Tamil/Kannada -> English) & natural English add-money phrasings
  out = out
    .replace(/\bin (.+?) s name\b/g, 'for $1')
    .replace(/\b(?:debt|loan|dues?|borrowing)\b/g, 'credit')
    .replace(/\bas credit\b/g, 'credit')
    .replace(/(?:\s+s|\s*'s)?\s+(?:account|ledger)\b/g, '')
    .replace(/\b(?:write|add|record|note|give|put)\s+credit\s+of\s+/g, 'add ')
    .replace(/\b(?:write|add|record|note|put)\s+(?:rs\s+)?(\d+(?:\.\d+)?)\s*(?:rupaye|rupees|rs)?\s+(?:credit|udhaar)\s+(?:to|for|against|on|in|into)\s+/g, 'add $1 credit for ')
    .replace(/^(?:add|write|note|record|put)\s+(?:rs\s+)?(\d+(?:\.\d+)?)\s*(?:rupaye|rupees|rs)?\s+(?:to|for|against|on|in|into)\s+(.+)$/, 'add $1 credit for $2')
    .replace(/\s+/g, ' ')
    .trim();
  const addNameFirst = out.match(
    /^(?:add|write|note|record)\s+([a-z][a-z\s.]{1,35}?)\s+(?:(?:ka|ke|ki|ko)\s+)?(?:rs\s+)?(\d+(?:\.\d+)?)\s*(?:rupaye|rupees|rs)?(?:\s+(?:on\s+)?(?:credit|udhaar))?$/
  );
  if (addNameFirst && !EXPENSE_HINT_RE.test(addNameFirst[1])) {
    out = `${addNameFirst[1].trim()} ke ${addNameFirst[2]} udhaar`;
  }
  for (const [re, to] of ENGLISH_REWRITES) {
    out = out.replace(re, to);
  }
  return out.replace(/\s+/g, ' ').trim();
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeDevanagariLoanwords(text: string): string {
  let out = text;
  if (/[\u0900-\u097F]/.test(out)) {
    for (const [src, dst] of DEVANAGARI_LOANWORDS) {
      const re = new RegExp(`(?<![\\u0900-\\u097F])${escapeRegex(src)}(?![\\u0900-\\u097F])`, 'g');
      out = out.replace(re, dst);
    }
  }
  if (/[\u0B80-\u0BFF\u0C80-\u0CFF]/.test(out)) {
    for (const [src, dst] of REGIONAL_SCRIPT_LOANWORDS) {
      const re = new RegExp(
        `(?<![\\u0B80-\\u0BFF\\u0C80-\\u0CFF])${escapeRegex(src)}(?![\\u0B80-\\u0BFF\\u0C80-\\u0CFF])`,
        'g'
      );
      out = out.replace(re, ` ${dst} `);
    }
  }
  return out;
}

/**
 * Full utterance normalization pipeline (Section 6.1.3):
 * 1. Indic digits -> ASCII
 * 2. Devanagari loanword & currency canonicalization + Devanagari -> Roman transliteration
 * 3. Lowercase + punctuation cleanup
 * 4. Spoken Hindi/English number words -> digits
 */
export function normalizeUtterance(transcript: string): NormalizedUtterance {
  let text = normalizeDigits(transcript);
  text = normalizeDevanagariLoanwords(text);
  const hasIndicNonDevanagari = /[\u0B80-\u0BFF\u0C80-\u0CFF]/.test(text);
  text = transliterateDevanagari(text);
  text = text
    .toLowerCase()
    .replace(/₹/g, ' rs ')
    .replace(/[।,?!:;()"']/g, ' ')
    .replace(/\.+\s*$/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Separate joined currency & unit suffixes like "200rupee", "350rs", "rs350", "2kilo"
  text = text
    .replace(/(\d+(?:\.\d+)?)\s*(rs|rupees|rupaye|rupee|rupay|rupaya|rupiya|rupiye)\b/g, '$1 $2')
    .replace(/\b(rs|rupees|rupaye|rupee|rupay|rupaya|rupiya|rupiye)(\d+)/g, '$1 $2')
    .replace(/(\d+(?:\.\d+)?)(kg|kilo|kilos|gm|gms|g|ml|ltr|l|pkt|packet|pcs|pc)\b/g, '$1 $2')
    .replace(/\b(?:rupee|rupay|rupae|rupaya|rupiya|rupiye)\b/g, 'rupaye');

  // Separate fused honorifics like "sharmaji" -> "sharma ji" (avoid breaking items like sabji/suji/bhaji)
  text = text.replace(/([a-z]{3,})(?:ji|jee)\b/g, (full, stem: string) =>
    /^(?:sab|sub|soo|su|bha|fau|mag)$/i.test(stem) ? full : `${stem} ji`
  );

  text = canonicalizeSpokenWords(text);
  // "do" is also the number two: "udhaar likh do" must not become "likh 2"
  // (that turned Rs 200 into Rs 2). Fold polite "<verb> do" before numbers.
  text = text
    .replace(/\b(likh|kar|bhej|rakh|chhod|jod|bol|sun|daal|dal)\s+do\b/g, '$1o')
    .replace(/\b(dila|bata|hata|dikha|laga|mita)\s+do\b/g, '$1o')
    .replace(/\bde\s+do\b/g, 'de dijiye')
    .replace(/\b(likh|kar|bhej|rakh|de)\s+dijiye\b/g, '$1 dijiye');
  text = replaceSpokenNumbers(text);
  text = text.replace(/\s+/g, ' ').trim();
  text = rewriteEnglishPhrases(text);
  text = text.replace(/\s+/g, ' ').trim();

  return {
    raw: transcript,
    normalized: text,
    hasNonLatinScript: hasIndicNonDevanagari,
  };
}
