import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { SYNC_TABLES, VAULT_HEADER } from '@/db/syncTables';
import {
  SECRET_PATTERN,
  clientIp,
  createRateLimiter,
  getSupabaseConfig,
  readCappedText,
  sha256Hex,
  supabaseHeaders,
} from '@/server/security';
import { getVaultMirror, type SyncMirrorRecord } from '../mirror';

const MAX_BODY_BYTES = 2_000_000;

const SyncItemSchema = z.object({
  id: z.string().min(1).max(64),
  table: z.enum(SYNC_TABLES),
  op: z.enum(['put', 'delete']),
  payload: z.object({ id: z.string().min(1).max(64) }).passthrough(),
  createdAt: z.string().max(40),
});

const PushBodySchema = z.object({
  items: z.array(SyncItemSchema).max(500),
});

const allow = createRateLimiter(60, 60_000);

export async function POST(req: NextRequest) {
  const vaultKey = req.headers.get(VAULT_HEADER) ?? '';
  if (!SECRET_PATTERN.test(vaultKey)) {
    return NextResponse.json({ ok: false, error: 'Missing or invalid backup code' }, { status: 401 });
  }
  if (!allow(clientIp(req))) {
    return NextResponse.json({ ok: false, error: 'Too many requests' }, { status: 429 });
  }

  const raw = await readCappedText(req, MAX_BODY_BYTES);
  if (raw === null) {
    return NextResponse.json({ ok: false, error: 'Payload too large' }, { status: 413 });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON' }, { status: 400 });
  }

  const parsed = PushBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid sync batch' },
      { status: 400 }
    );
  }

  const vaultId = sha256Hex(vaultKey);
  const syncedAt = new Date().toISOString();
  const items = parsed.data.items;
  const supabase = getSupabaseConfig();

  if (supabase) {
    if (items.length > 0) {
      const res = await fetch(`${supabase.url}/rest/v1/sync_events?on_conflict=vault_id,id`, {
        method: 'POST',
        signal: AbortSignal.timeout(10_000),
        headers: {
          ...supabaseHeaders(supabase.key),
          Prefer: 'resolution=ignore-duplicates,return=minimal',
        },
        body: JSON.stringify(
          items.map((it) => ({
            vault_id: vaultId,
            id: it.id,
            table_name: it.table,
            op: it.op,
            payload: it.payload,
            created_at: it.createdAt,
            synced_at: syncedAt,
          }))
        ),
      }).catch(() => null);
      // Report failure so the client keeps its outbox and retries later.
      if (!res || !res.ok) {
        return NextResponse.json({ ok: false, error: 'Backup store unavailable' }, { status: 502 });
      }
    }
  } else {
    const mirror = getVaultMirror(vaultId);
    if (!mirror) {
      return NextResponse.json({ ok: false, error: 'Backup store full' }, { status: 507 });
    }
    for (const it of items) {
      if (!mirror.has(it.id)) {
        const rec: SyncMirrorRecord = {
          id: it.id,
          table: it.table,
          op: it.op,
          payload: it.payload,
          syncedAt,
        };
        mirror.set(it.id, rec);
      }
    }
  }

  return NextResponse.json({
    ok: true,
    data: {
      syncedIds: items.map((it) => it.id),
      syncedAt,
      mode: supabase ? 'supabase' : 'local-mirror',
    },
  });
}
