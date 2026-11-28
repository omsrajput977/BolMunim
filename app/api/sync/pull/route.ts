import { NextRequest, NextResponse } from 'next/server';
import type { SyncMirrorRecord } from '../push/route';

export async function GET(req: NextRequest) {
  const since = req.nextUrl.searchParams.get('since') || '';
  const globalMirror = globalThis as unknown as {
    __bolmunimSyncMirror?: Map<string, SyncMirrorRecord>;
  };
  const mirror = globalMirror.__bolmunimSyncMirror ?? new Map<string, SyncMirrorRecord>();

  let changes = Array.from(mirror.values());
  if (since) {
    changes = changes.filter((c) => c.syncedAt > since);
  }

  const supaUrl = process.env.SUPABASE_URL;
  const supaKey = process.env.SUPABASE_ANON_KEY;
  if (supaUrl && supaKey) {
    try {
      const qs = since ? `synced_at=gt.${encodeURIComponent(since)}` : '';
      const res = await fetch(`${supaUrl}/rest/v1/sync_events?${qs}`, {
        headers: {
          apikey: supaKey,
          Authorization: `Bearer ${supaKey}`,
        },
      });
      if (res.ok) {
        const rows = (await res.json()) as {
          id: string;
          table_name: string;
          op: 'put' | 'delete';
          payload: unknown;
          synced_at: string;
        }[];
        const map = new Map<string, SyncMirrorRecord>();
        for (const c of changes) map.set(c.id, c);
        for (const r of rows) {
          map.set(r.id, {
            id: r.id,
            table: r.table_name,
            op: r.op,
            payload: r.payload,
            syncedAt: r.synced_at,
          });
        }
        changes = Array.from(map.values());
      }
    } catch {
      // Fallback to mirror
    }
  }

  return NextResponse.json({
    ok: true,
    data: {
      changes,
      serverTime: new Date().toISOString(),
    },
  });
}
