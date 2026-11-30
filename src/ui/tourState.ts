import type { BolMunimDB } from '@/db/schema';

const TOUR_DISMISSED_KEY = 'bolmunim_tour_dismissed';

export function isTourDismissedLocally(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(TOUR_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function clearTourDismissedLocally(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(TOUR_DISMISSED_KEY);
  } catch {
    // ignore storage restriction
  }
}

export function dismissWelcomeTour(db: BolMunimDB): void {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(TOUR_DISMISSED_KEY, '1');
    } catch {
      // ignore storage restriction
    }
  }
  void db.appMeta.put({ key: 'tourPending', value: false });
}

export async function startWelcomeTour(db: BolMunimDB): Promise<void> {
  clearTourDismissedLocally();
  await db.appMeta.put({ key: 'tourPending', value: true });
}
