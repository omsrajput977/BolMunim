import { NextRequest, NextResponse } from 'next/server';
import { VAULT_HEADER, isSyncTable } from '@/db/syncTables';
import {
  SECRET_PATTERN,
  clientIp,
  createRateLimiter,
  getSupabaseConfig,
  sha256Hex,
  supabaseHeaders,
} from '@/server/security';
import { readVaultMirror, type SyncMirrorRecord } from '../mirror';

const PAGE_SIZE = 1000;
const allow = createRateLimiter(60, 60_000);

/**
 * Returns only the rows pushed with the same backup code. A request without a
 * valid code gets 401, never another shop's data.
 */
export async function GET(req: NextRequest) {
  const vaultKey = req.headers.get(VAULT_HEADER) ?? '';
  if (!SECRET_PATTERN.test(vaultKey)) {
    return NextResponse.json({ ok: false, error: 'Missing or invalid backup code' }, { status: 401 });
  }
  if (!allow(clientIp(req))) {
    return NextResponse.json({ ok: false, error: 'Too many requests' }, { status: 429 });
  }

  // Cursor is (since, after): the sync time and id of the last row already
  // applied. Rows pushed in one batch share a sync time, so the id breaks ties.
  const sinceRaw = req.nextUrl.searchParams.get('since') ?? '';
  const since = sinceRaw && !Number.isNaN(Date.parse(sinceRaw)) ? new Date(sinceRaw).toISOString() : '';
  const afterRaw = req.nextUrl.searchParams.get('after') ?? '';
  const after = /^[A-Za-z0-9_-]{1,64}$/.test(afterRaw) ? afterRaw : '';
  const isAfterCursor = (c: { syncedAt: string; id: string }) =>
    !since || c.syncedAt > since || (c.syncedAt === since && after !== '' && c.id > after);
  const vaultId = sha256Hex(vaultKey);
  let changes: SyncMirrorRecord[];

  const supabase = getSupabaseConfig();
  if (supabase) {
    const qs = new URLSearchParams({
      vault_id: `eq.${vaultId}`,
      select: 'id,table_name,op,payload,synced_at',
      order: 'synced_at.asc,id.asc',
      limit: String(PAGE_SIZE),
    });
    if (since) {
      qs.set(
        'or',
        after
          ? `(synced_at.gt.${since},and(synced_at.eq.${since},id.gt.${after}))`
          : `(synced_at.gt.${since})`
      );
    }
    const res = await fetch(`${supabase.url}/rest/v1/sync_events?${qs.toString()}`, {
      signal: AbortSignal.timeout(10_000),
      headers: supabaseHeaders(supabase.key),
    }).catch(() => null);
    if (!res || !res.ok) {
      return NextResponse.json({ ok: false, error: 'Backup store unavailable' }, { status: 502 });
    }
    const rows = (await res.json()) as {
      id: string;
      table_name: string;
      op: 'put' | 'delete';
      payload: unknown;
      synced_at: string;
    }[];
    changes = rows.map((r) => ({
      id: r.id,
      table: r.table_name,
      op: r.op,
      payload: r.payload,
      syncedAt: r.synced_at,
    }));
  } else {
    changes = readVaultMirror(vaultId)
      .filter(isAfterCursor)
      .sort((a, b) => a.syncedAt.localeCompare(b.syncedAt) || a.id.localeCompare(b.id))
      .slice(0, PAGE_SIZE);
  }

  const hasMore = changes.length >= PAGE_SIZE;
  const last = changes[changes.length - 1];
  // Next cursor: the last row returned. With nothing new, keep the old cursor.
  const cursor = last
    ? { since: last.syncedAt, after: last.id }
    : { since, after };
  changes = changes.filter((c) => isSyncTable(c.table));

  return NextResponse.json({
    ok: true,
    data: { changes, cursor, hasMore },
  });
}
