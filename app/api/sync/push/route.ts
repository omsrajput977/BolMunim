import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

const SyncItemSchema = z.object({
  id: z.string().min(1),
  table: z.string().min(1).max(60),
  op: z.enum(['put', 'delete']),
  payload: z.unknown(),
  createdAt: z.string(),
});

const PushBodySchema = z.object({
  items: z.array(SyncItemSchema).max(500),
});

export interface SyncMirrorRecord {
  id: string;
  table: string;
  op: 'put' | 'delete';
  payload: unknown;
  syncedAt: string;
}

// Process-level idempotent mirror when Supabase keys aren't set
const globalMirror = globalThis as unknown as {
  __bolmunimSyncMirror?: Map<string, SyncMirrorRecord>;
};
function getMirror(): Map<string, SyncMirrorRecord> {
  if (!globalMirror.__bolmunimSyncMirror) {
    globalMirror.__bolmunimSyncMirror = new Map();
  }
  return globalMirror.__bolmunimSyncMirror;
}

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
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

  const syncedAt = new Date().toISOString();
  const mirror = getMirror();
  const syncedIds: string[] = [];

  for (const item of parsed.data.items) {
    if (!mirror.has(item.id)) {
      mirror.set(item.id, {
        id: item.id,
        table: item.table,
        op: item.op,
        payload: item.payload,
        syncedAt,
      });
    }
    syncedIds.push(item.id);
  }

  const supaUrl = process.env.SUPABASE_URL;
  const supaKey = process.env.SUPABASE_ANON_KEY;
  if (supaUrl && supaKey && parsed.data.items.length > 0) {
    try {
      await fetch(`${supaUrl}/rest/v1/sync_events`, {
        method: 'POST',
        headers: {
          apikey: supaKey,
          Authorization: `Bearer ${supaKey}`,
          'Content-Type': 'application/json',
          Prefer: 'resolution=ignore-duplicates',
        },
        body: JSON.stringify(
          parsed.data.items.map((it) => ({
            id: it.id,
            table_name: it.table,
            op: it.op,
            payload: it.payload,
            created_at: it.createdAt,
            synced_at: syncedAt,
          }))
        ),
      });
    } catch {
      // Keep local mirror success if upstream temporarily unreachable
    }
  }

  return NextResponse.json({
    ok: true,
    data: {
      syncedIds,
      syncedAt,
      mode: supaUrl && supaKey ? 'supabase' : 'local-mirror',
    },
  });
}
