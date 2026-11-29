import { createHash } from 'crypto';
import type { NextRequest } from 'next/server';

/**
 * Server-only helpers shared by the API routes. Never import from client code.
 */

/** A shop or device secret: 32+ url-safe characters (we generate 43 from 32 random bytes). */
export const SECRET_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;

/** Public shop slug used in /order/[slug]. */
export const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;

/** Public id of an owner inbox: first 128 bits of sha256(inbox key), hex. */
export const INBOX_ID_PATTERN = /^[0-9a-f]{32}$/;

export function inboxIdFromKey(inboxKey: string): string {
  return sha256Hex(inboxKey).slice(0, 32);
}

/** ULID: 26 Crockford base32 characters. */
export const ULID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/;

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function clientIp(req: NextRequest): string {
  return (
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip')?.trim() ||
    'local'
  );
}

/**
 * Fixed-window per-key rate limiter kept in process memory. Good enough for a
 * single instance; put a shared limiter (edge/WAF) in front for multi-instance.
 */
export function createRateLimiter(limit: number, windowMs: number) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return function allow(key: string, now = Date.now()): boolean {
    if (hits.size > 10_000) {
      for (const [k, v] of hits) if (v.resetAt < now) hits.delete(k);
    }
    const entry = hits.get(key);
    if (!entry || entry.resetAt < now) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      return true;
    }
    if (entry.count >= limit) return false;
    entry.count += 1;
    return true;
  };
}

/**
 * Supabase is used only from the server with the service-role key. The tables
 * have row level security on and no anon policies (supabase/migrations), so a
 * leaked anon key cannot read shop data.
 */
export function getSupabaseConfig(): { url: string; key: string } | null {
  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) return null;
  return { url: url.replace(/\/+$/, ''), key };
}

export function supabaseHeaders(key: string): Record<string, string> {
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
  };
}

/** Read a request body as text with a hard byte cap (Content-Length can lie). */
export async function readCappedText(req: NextRequest, maxBytes: number): Promise<string | null> {
  const declared = Number(req.headers.get('content-length') ?? '0');
  if (declared > maxBytes) return null;
  const text = await req.text();
  return Buffer.byteLength(text, 'utf8') > maxBytes ? null : text;
}
