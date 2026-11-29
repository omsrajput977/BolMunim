import festivalsData from '@/data/festivals.json';
import type { Lang } from '@/db/types';

/**
 * H9 seasonal hints. Festival dates move every year (lunisolar calendars), so
 * the app never guesses them: a date counts only when the owner has confirmed
 * it (stored in shop settings), or, marked unconfirmed, when festivals.json
 * carries a provisional fixed date (e.g. Sankranti, 14 January).
 */

const DAY_MS = 24 * 60 * 60 * 1000;

export interface FestivalInfo {
  id: string;
  name: string;
  categories: string[];
  suggestedItems: string[];
  nudge: Partial<Record<Lang, string>>;
}

export interface UpcomingFestival extends FestivalInfo {
  date: string;
  daysLeft: number;
  /** false when the date is only the provisional one from festivals.json */
  confirmed: boolean;
}

export function listFestivals(): FestivalInfo[] {
  return festivalsData.festivals.map((f) => ({
    id: f.id,
    name: f.name,
    categories: f.categories,
    suggestedItems: f.suggestedItems,
    nudge: f.sampleNudge as Partial<Record<Lang, string>>,
  }));
}

function istToday(nowDate: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(nowDate);
}

/** Next occurrence of MM-DD on or after today (IST), as YYYY-MM-DD. */
function nextOccurrence(monthDay: string, today: string): string {
  const year = Number(today.slice(0, 4));
  const thisYear = `${year}-${monthDay}`;
  return thisYear >= today ? thisYear : `${year + 1}-${monthDay}`;
}

/**
 * Festivals with a known date that falls within `withinDays` from today,
 * soonest first. Dates the owner confirmed win over provisional ones.
 */
export function getUpcomingFestivals(
  nowDate: Date,
  ownerDates: Record<string, string> = {},
  withinDays = 14
): UpcomingFestival[] {
  const today = istToday(nowDate);
  const result: UpcomingFestival[] = [];
  for (const f of festivalsData.festivals) {
    const ownerDate = ownerDates[f.id];
    const confirmed = typeof ownerDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(ownerDate);
    const date = confirmed
      ? ownerDate
      : f.provisionalMonthDay
        ? nextOccurrence(f.provisionalMonthDay, today)
        : null;
    if (!date || date < today) continue;
    const daysLeft = Math.round((Date.parse(date) - Date.parse(today)) / DAY_MS);
    if (daysLeft > withinDays) continue;
    result.push({
      id: f.id,
      name: f.name,
      categories: f.categories,
      suggestedItems: f.suggestedItems,
      nudge: f.sampleNudge as Partial<Record<Lang, string>>,
      date,
      daysLeft,
      confirmed,
    });
  }
  return result.sort((a, b) => a.daysLeft - b.daysLeft);
}

/** Customer message in their language, falling back to Hindi, then English. */
export function festivalNudgeText(f: FestivalInfo, lang: Lang): string {
  return f.nudge[lang] ?? f.nudge.hi ?? f.nudge.en ?? '';
}
