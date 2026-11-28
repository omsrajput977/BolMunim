import type { Lang } from '@/db/types';

const EN_ONES = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
  'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen',
  'seventeen', 'eighteen', 'nineteen',
];
const EN_TENS = [
  '', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety',
];

function enUnder100(n: number): string {
  if (n < 20) return EN_ONES[n];
  const ten = Math.floor(n / 10);
  const rem = n % 10;
  return rem === 0 ? EN_TENS[ten] : `${EN_TENS[ten]} ${EN_ONES[rem]}`;
}

function enUnder1000(n: number): string {
  if (n < 100) return enUnder100(n);
  const hundreds = Math.floor(n / 100);
  const rem = n % 100;
  return rem === 0
    ? `${EN_ONES[hundreds]} hundred`
    : `${EN_ONES[hundreds]} hundred ${enUnder100(rem)}`;
}

export function numberToWordsEn(rupees: number): string {
  const n = Math.floor(Math.abs(rupees));
  if (n === 0) return 'zero';
  const parts: string[] = [];
  let rem = n;
  if (rem >= 10000000) {
    const crore = Math.floor(rem / 10000000);
    parts.push(`${enUnder1000(crore)} crore`);
    rem %= 10000000;
  }
  if (rem >= 100000) {
    const lakh = Math.floor(rem / 100000);
    parts.push(`${enUnder100(lakh)} lakh`);
    rem %= 100000;
  }
  if (rem >= 1000) {
    const thousand = Math.floor(rem / 1000);
    parts.push(`${enUnder100(thousand)} thousand`);
    rem %= 1000;
  }
  if (rem > 0) {
    parts.push(enUnder1000(rem));
  }
  return parts.join(' ');
}

const HI_0_TO_99: string[] = [
  'शून्य', 'एक', 'दो', 'तीन', 'चार', 'पाँच', 'छह', 'सात', 'आठ', 'नौ',
  'दस', 'ग्यारह', 'बारह', 'तेरह', 'चौदह', 'पंद्रह', 'सोलह', 'सत्रह', 'अठारह', 'उन्नीस',
  'बीस', 'इक्कीस', 'बाईस', 'तेईस', 'चौबीस', 'पच्चीस', 'छब्बीस', 'सत्ताईस', 'अट्ठाईस', 'उनतीस',
  'तीस', 'इकतीस', 'बत्तीस', 'तैंतीस', 'चौंतीस', 'पैंतीस', 'छत्तीस', 'सैंतीस', 'अड़तीस', 'उनतालीस',
  'चालीस', 'इकतालीस', 'बयालीस', 'तैंतालीस', 'चवालीस', 'पैंतालीस', 'छियालीस', 'सैंतालीस', 'अड़तालीस', 'उनचास',
  'पचास', 'इक्यावन', 'बावन', 'तिरेपन', 'चौवन', 'पचपन', 'छप्पन', 'सत्तावन', 'अट्ठावन', 'उनसठ',
  'साठ', 'इकसठ', 'बासठ', 'तिरेसठ', 'चौंसठ', 'पैंसठ', 'छियासठ', 'सड़सठ', 'अड़सठ', 'उनहत्तर',
  'सत्तर', 'इकहत्तर', 'बहत्तर', 'तिहत्तर', 'चौहत्तर', 'पचहत्तर', 'छिहत्तर', 'सतहत्तर', 'अठहत्तर', 'उनासी',
  'अस्सी', 'इक्यासी', 'बयासी', 'तिरासी', 'चौरासी', 'पचासी', 'छियासी', 'सत्तासी', 'अट्ठासी', 'नवासी',
  'नब्बे', 'इक्यानबे', 'बानबे', 'तिरानबे', 'चौरानबे', 'पचानबे', 'छियानबे', 'सत्तानबे', 'अट्ठानबे', 'निन्यानबे',
];

function hiUnder1000(n: number): string {
  if (n < 100) return HI_0_TO_99[n];
  const hundreds = Math.floor(n / 100);
  const rem = n % 100;
  return rem === 0
    ? `${HI_0_TO_99[hundreds]} सौ`
    : `${HI_0_TO_99[hundreds]} सौ ${HI_0_TO_99[rem]}`;
}

export function numberToWordsHi(rupees: number): string {
  const n = Math.floor(Math.abs(rupees));
  if (n === 0) return HI_0_TO_99[0];
  const parts: string[] = [];
  let rem = n;
  if (rem >= 10000000) {
    const crore = Math.floor(rem / 10000000);
    parts.push(`${hiUnder1000(crore)} करोड़`);
    rem %= 10000000;
  }
  if (rem >= 100000) {
    const lakh = Math.floor(rem / 100000);
    parts.push(`${HI_0_TO_99[lakh] ?? hiUnder1000(lakh)} लाख`);
    rem %= 100000;
  }
  if (rem >= 1000) {
    const thousand = Math.floor(rem / 1000);
    parts.push(`${HI_0_TO_99[thousand] ?? hiUnder1000(thousand)} हज़ार`);
    rem %= 1000;
  }
  if (rem > 0) {
    parts.push(hiUnder1000(rem));
  }
  return parts.join(' ');
}

export function numberToWords(rupees: number, lang: Lang): string {
  if (lang === 'en') return numberToWordsEn(rupees);
  return numberToWordsHi(rupees);
}
