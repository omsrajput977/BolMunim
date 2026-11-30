import type { Customer, Helper, Item, Supplier } from '@/db/types';
import synonyms from '@/data/synonyms.json';
import { phoneticKey, transliterateDevanagari } from './normaliser';

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const dp: number[] = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = i - 1;
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const temp = dp[j];
      if (a[i - 1] === b[j - 1]) {
        dp[j] = prev;
      } else {
        dp[j] = 1 + Math.min(prev, dp[j], dp[j - 1]);
      }
      prev = temp;
    }
  }
  return dp[b.length];
}

export function jaroWinkler(s1: string, s2: string): number {
  if (s1 === s2) return 1;
  const len1 = s1.length;
  const len2 = s2.length;
  if (len1 === 0 || len2 === 0) return 0;

  const matchDistance = Math.max(0, Math.floor(Math.max(len1, len2) / 2) - 1);
  const s1Matches = new Array<boolean>(len1).fill(false);
  const s2Matches = new Array<boolean>(len2).fill(false);

  let matches = 0;
  for (let i = 0; i < len1; i++) {
    const start = Math.max(0, i - matchDistance);
    const end = Math.min(i + matchDistance + 1, len2);
    for (let j = start; j < end; j++) {
      if (s2Matches[j]) continue;
      if (s1[i] !== s2[j]) continue;
      s1Matches[i] = true;
      s2Matches[j] = true;
      matches++;
      break;
    }
  }

  if (matches === 0) return 0;

  let k = 0;
  let transpositions = 0;
  for (let i = 0; i < len1; i++) {
    if (!s1Matches[i]) continue;
    while (!s2Matches[k]) k++;
    if (s1[i] !== s2[k]) transpositions++;
    k++;
  }

  const jaro =
    (matches / len1 + matches / len2 + (matches - transpositions / 2) / matches) / 3;

  let prefix = 0;
  for (let i = 0; i < Math.min(4, len1, len2); i++) {
    if (s1[i] === s2[i]) prefix++;
    else break;
  }

  return jaro + prefix * 0.1 * (1 - jaro);
}

function stripHonorificsRaw(raw: string): string {
  return transliterateDevanagari(raw)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/([a-z]{3,})(ji|bhaiya|bhai)\b/g, '$1 $2')
    .split(/\s+/)
    .filter(
      (t) =>
        t &&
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
        ].includes(t)
    )
    .join(' ')
    .trim();
}

const MATCH_THRESHOLD = 0.76;

function isPhoneticVowel(ch: string): boolean {
  return ch === 'a' || ch === 'i' || ch === 'u' || ch === 'o';
}

export function scoreNameMatch(query: string, candidate: string): number {
  const qOrig = query.trim().toLowerCase();
  const cOrig = candidate.trim().toLowerCase();
  if (!qOrig || !cOrig) return 0;
  if (qOrig === cOrig) return 1;

  const qRaw = stripHonorificsRaw(query);
  const cRaw = stripHonorificsRaw(candidate);
  if (!qRaw || !cRaw) {
    // Fallback for scripts (e.g. Tamil/Kannada) stripped by ASCII phonetic transliteration.
    return /[^\u0000-\u007F]/.test(qOrig) && /[^\u0000-\u007F]/.test(cOrig)
      ? jaroWinkler(qOrig, cOrig)
      : 0;
  }
  if (qRaw === cRaw) return 1;

  const qPhon = phoneticKey(query);
  const cPhon = phoneticKey(candidate);

  const rawJaro = jaroWinkler(qRaw, cRaw);
  const phonJaro = qPhon && cPhon ? jaroWinkler(qPhon, cPhon) : rawJaro;
  const maxLen = Math.max(qRaw.length, cRaw.length);
  const levSim = maxLen > 0 ? 1 - levenshtein(qRaw, cRaw) / maxLen : 0;

  // Blend phonetic and raw similarity so exact phonetic matches score high (>=0.86)
  // while close pairs (Sarda vs Sharma & Sharda) stay within 0.1 for safe disambiguation.
  let blended = 0.55 * phonJaro + 0.3 * rawJaro + 0.15 * levSim;

  if (qPhon && cPhon && qPhon !== cPhon) {
    // Differing initial consonants (e.g. Varma vs Sarma, Sita vs Anita) rarely denote the same person.
    if (
      qPhon[0] !== cPhon[0] &&
      (!isPhoneticVowel(qPhon[0]) || !isPhoneticVowel(cPhon[0]))
    ) {
      blended *= 0.78;
    }

    // Prevent multi-word queries ("Ankit Pandey") from matching unrelated short aliases ("Anita").
    const qWords = qPhon.split(/\s+/).filter(Boolean);
    const cWords = cPhon.split(/\s+/).filter(Boolean);
    if (
      qWords.length !== cWords.length &&
      !qWords.some((qw) => cWords.includes(qw))
    ) {
      blended *= 0.85;
    }

    // Cap score when phonetic strings differ by multiple edits across a short name
    // (e.g. Pandey vs Patil, Pathak vs Patil, Anil vs Anita) so new customers aren't hijacked.
    const phonLev = levenshtein(qPhon, cPhon);
    const maxPhon = Math.max(qPhon.length, cPhon.length);
    if (phonLev >= 2 && maxPhon > 0 && phonLev / maxPhon > 0.28) {
      blended = Math.min(blended, 1 - phonLev / maxPhon + 0.12);
    }
  }

  return Math.max(0, Math.min(1, blended));
}

export type ResolutionResult<T> =
  | { status: 'matched'; entity: T; score: number }
  | { status: 'ambiguous'; candidates: { entity: T; score: number }[] }
  | { status: 'new'; rawName: string; bestScore: number };

export interface ResolveOptions {
  recentIds?: string[];
  frequentIds?: string[];
}

function resolveGeneric<T extends { id: string; name: string; aliases?: string[] }>(
  rawQuery: string,
  entities: T[],
  extraSynonymsByCanonical?: Record<string, string[]>,
  options?: ResolveOptions
): ResolutionResult<T> {
  const cleaned = rawQuery.trim();
  if (!cleaned) {
    return { status: 'new', rawName: rawQuery, bestScore: 0 };
  }

  const recentSet = new Set(options?.recentIds ?? []);
  const frequentSet = new Set(options?.frequentIds ?? []);

  const scored = entities
    .map((entity) => {
      const names = [entity.name, ...(entity.aliases ?? [])];
      const canonicalLower = entity.name.toLowerCase();
      if (extraSynonymsByCanonical && extraSynonymsByCanonical[canonicalLower]) {
        names.push(...extraSynonymsByCanonical[canonicalLower]);
      }

      let best = 0;
      for (const n of names) {
        const s = scoreNameMatch(cleaned, n);
        if (s > best) best = s;
      }

      // Small context bias for recent/frequent when scores are close
      if (best >= MATCH_THRESHOLD) {
        if (recentSet.has(entity.id)) best = Math.min(1, best + 0.015);
        if (frequentSet.has(entity.id)) best = Math.min(1, best + 0.01);
      }

      return { entity, score: best };
    })
    .sort((a, b) => b.score - a.score);

  if (scored.length === 0 || scored[0].score < MATCH_THRESHOLD) {
    return {
      status: 'new',
      rawName: cleaned,
      bestScore: scored[0]?.score ?? 0,
    };
  }

  const top = scored[0];
  const second = scored[1];

  // Disambiguate when two candidates are within 0.1 of each other (and second is plausible),
  // unless the top match is exact while the runner-up is only a fuzzy neighbor.
  if (
    second &&
    second.score >= MATCH_THRESHOLD &&
    top.score - second.score <= 0.1 &&
    !(top.score >= 0.999 && second.score < 0.999)
  ) {
    const closeCandidates = scored
      .filter((c) => top.score - c.score <= 0.1 && c.score >= MATCH_THRESHOLD)
      .slice(0, 3);
    return {
      status: 'ambiguous',
      candidates: closeCandidates,
    };
  }

  if (top.score >= MATCH_THRESHOLD) {
    return {
      status: 'matched',
      entity: top.entity,
      score: top.score,
    };
  }

  return {
    status: 'new',
    rawName: cleaned,
    bestScore: top.score,
  };
}

export function resolveCustomer(
  rawName: string,
  customers: Customer[],
  options?: ResolveOptions
): ResolutionResult<Customer> {
  const active = customers.filter((c) => !c.archived);
  return resolveGeneric(rawName, active, undefined, options);
}

export function resolveItem(
  rawName: string,
  items: Item[],
  options?: ResolveOptions
): ResolutionResult<Item> {
  return resolveGeneric(
    rawName,
    items,
    synonyms.items as Record<string, string[]>,
    options
  );
}

export function resolveSupplier(
  rawName: string,
  suppliers: Supplier[],
  options?: ResolveOptions
): ResolutionResult<Supplier> {
  return resolveGeneric(rawName, suppliers, undefined, options);
}

export function resolveHelper(
  rawName: string,
  helpers: Helper[],
  options?: ResolveOptions
): ResolutionResult<Helper> {
  return resolveGeneric(
    rawName,
    helpers.filter((h) => h.active),
    undefined,
    options
  );
}
