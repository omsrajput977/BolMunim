import type { Lang } from '@/db/types';

const NATIVE_DIGIT_MAPS: Partial<Record<Lang, string[]>> = {
  hi: ['०', '१', '२', '३', '४', '५', '६', '७', '८', '९'],
  mr: ['०', '१', '२', '३', '४', '५', '६', '७', '८', '९'],
  ta: ['௦', '௧', '௨', '௩', '௪', '௫', '௬', '௭', '௮', '௯'],
  kn: ['೦', '೧', '೨', '೩', '೪', '೫', '೬', '೭', '೮', '೯'],
};

export function toDisplayDigits(
  input: string,
  lang: Lang,
  nativeDigits = false
): string {
  if (!nativeDigits) return input;
  const map = NATIVE_DIGIT_MAPS[lang];
  if (!map) return input;
  return input.replace(/[0-9]/g, (d) => map[Number(d)] ?? d);
}

/**
 * Formats integer paise using Indian numbering system (e.g. 1,23,456).
 */
export function formatRupeesNumber(
  paise: number,
  options?: { showDecimalsIfNonZero?: boolean; lang?: Lang; nativeDigits?: boolean }
): string {
  const rupees = paise / 100;
  const hasPaise = Math.abs(paise % 100) !== 0;
  const showDecimals = Boolean(options?.showDecimalsIfNonZero && hasPaise);
  const formatted = new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: showDecimals ? 2 : 0,
    maximumFractionDigits: showDecimals ? 2 : 0,
  }).format(showDecimals ? rupees : Math.round(rupees));

  if (options?.nativeDigits && options.lang) {
    return toDisplayDigits(formatted, options.lang, true);
  }
  return formatted;
}

export function formatPaise(
  paise: number,
  options?: { lang?: Lang; nativeDigits?: boolean; showDecimalsIfNonZero?: boolean }
): string {
  const sign = paise < 0 ? '-' : '';
  const absFormatted = formatRupeesNumber(Math.abs(paise), options);
  return `${sign}₹${absFormatted}`;
}

export function formatPhoneGrouped(phone?: string): string {
  if (!phone) return '';
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 10) {
    return `${digits.slice(0, 5)} ${digits.slice(5)}`;
  }
  return phone;
}

/**
 * Normalizes an Indian phone string to `91XXXXXXXXXX` for `wa.me`,
 * returning `''` when fewer than 10 digits exist.
 */
export function normalizeWhatsAppDigits(phone?: string): string {
  if (!phone) return '';
  const digits = phone.replace(/\D/g, '');
  return digits.length >= 10 ? `91${digits.slice(-10)}` : '';
}

export function formatWhatsAppUrl(phone: string | undefined, text: string): string {
  return `https://wa.me/${normalizeWhatsAppDigits(phone)}?text=${encodeURIComponent(text)}`;
}

export function formatLocalDate(iso: string, lang: Lang = 'hi'): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const localeMap: Record<Lang, string> = {
    hi: 'hi-IN',
    en: 'en-IN',
    ta: 'ta-IN',
    kn: 'kn-IN',
    mr: 'mr-IN',
  };
  return new Intl.DateTimeFormat(localeMap[lang], {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
  }).format(d);
}

export function formatLocalTime(iso: string, lang: Lang = 'hi'): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const localeMap: Record<Lang, string> = {
    hi: 'hi-IN',
    en: 'en-IN',
    ta: 'ta-IN',
    kn: 'kn-IN',
    mr: 'mr-IN',
  };
  return new Intl.DateTimeFormat(localeMap[lang], {
    timeZone: 'Asia/Kolkata',
    hour: 'numeric',
    minute: '2-digit',
  }).format(d);
}
