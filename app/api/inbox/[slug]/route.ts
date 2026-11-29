import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { ulid } from 'ulid';
import type { CustomerOrder } from '@/db/types';
import { INBOX_KEY_HEADER } from '@/db/syncTables';
import {
  INBOX_ID_PATTERN,
  SECRET_PATTERN,
  SLUG_PATTERN,
  ULID_PATTERN,
  clientIp,
  createRateLimiter,
  getSupabaseConfig,
  inboxIdFromKey,
  readCappedText,
  supabaseHeaders,
} from '@/server/security';

const MAX_BODY_BYTES = 32_768;
const MAX_ORDERS_PER_SLUG = 200;

const PublicOrderBodySchema = z.object({
  // Public id from the shop's link/QR (?to=...). Orders are filed under it and
  // only the device holding the matching secret inbox key can read them.
  inboxId: z.string().regex(INBOX_ID_PATTERN),
  clientOrderId: z.string().regex(ULID_PATTERN).optional(),
  name: z.string().trim().min(1).max(80),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9 -]{6,20}$/)
    .optional()
    .or(z.literal('').transform(() => undefined)),
  lang: z.enum(['hi', 'en', 'ta', 'kn', 'mr']).default('hi'),
  transcript: z.string().trim().min(1).max(600),
  // Prices from the public page are a hint only; the owner's app re-prices
  // every line against its own catalogue when the order is imported.
  lines: z
    .array(
      z.object({
        itemId: z.string().max(64).optional(),
        rawName: z.string().trim().min(1).max(80),
        qty: z.number().positive().max(1000),
        unit: z.enum(['kg', 'g', 'l', 'ml', 'pcs', 'packet', 'bag', 'dozen', 'box']),
        pricePaise: z.number().int().nonnegative().max(10_000_000).optional(),
        status: z.enum(['matched', 'needs_price', 'out_of_stock', 'unknown_item']),
      })
    )
    .max(40)
    .default([]),
  totalPaise: z.number().int().nonnegative().max(100_000_000).default(0),
  companyWebsite: z.string().max(200).optional(), // honeypot
}).refine((d) => d.lines.length > 0 || d.transcript.trim().length > 0, {
  message: 'Order must include items or a message',
  path: ['transcript'],
});

const allowPost = createRateLimiter(25, 60_000);
const allowGet = createRateLimiter(30, 60_000);

// In-process fallback when Supabase is not configured (local demo).
const MAX_INBOXES = 5_000;
const memory = globalThis as unknown as {
  __bolmunimInbox?: Map<string, CustomerOrder[]>;
};
// Keyed by `${slug}:${inboxId}`.
const inboxes: Map<string, CustomerOrder[]> = (memory.__bolmunimInbox ??= new Map());

type RouteContext = { params: Promise<{ slug: string }> };

async function resolveSlug(context: RouteContext): Promise<string | null> {
  const { slug } = await context.params;
  const decoded = decodeURIComponent(slug).toLowerCase();
  return SLUG_PATTERN.test(decoded) ? decoded : null;
}

export async function POST(req: NextRequest, context: RouteContext) {
  const slug = await resolveSlug(context);
  if (!slug) {
    return NextResponse.json({ ok: false, error: 'Unknown shop' }, { status: 404 });
  }
  if (!allowPost(clientIp(req))) {
    return NextResponse.json(
      { ok: false, error: 'Too many requests, please wait a minute.' },
      { status: 429 }
    );
  }

  const raw = await readCappedText(req, MAX_BODY_BYTES);
  if (raw === null) {
    return NextResponse.json({ ok: false, error: 'Payload too large' }, { status: 413 });
  }
  let jsonBody: unknown;
  try {
    jsonBody = JSON.parse(raw);
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON' }, { status: 400 });
  }

  const parsed = PublicOrderBodySchema.safeParse(jsonBody);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message ?? 'Validation failed' },
      { status: 400 }
    );
  }

  // Honeypot trap: answer like a success so bots learn nothing, store nothing.
  if (parsed.data.companyWebsite && parsed.data.companyWebsite.trim().length > 0) {
    return NextResponse.json({ ok: true, data: { ignored: true } }, { status: 201 });
  }

  const now = new Date().toISOString();
  const order: CustomerOrder = {
    // Reusing the browser's id lets the owner app de-duplicate the copy that
    // also arrives over BroadcastChannel in same-browser demos.
    id: parsed.data.clientOrderId ?? ulid(),
    customerNameRaw: parsed.data.name,
    customerPhone: parsed.data.phone,
    customerLang: parsed.data.lang,
    source: 'public_link',
    transcript: parsed.data.transcript,
    lines: parsed.data.lines,
    deliveryRequired: true,
    deliveryChargePaise: 0,
    totalPaise: parsed.data.totalPaise,
    paymentMode: 'pending',
    status: 'NEW',
    statusHistory: [{ status: 'NEW', at: now, by: 'public_link' }],
    createdAt: now,
    updatedAt: now,
  };

  const supabase = getSupabaseConfig();
  if (supabase) {
    const res = await fetch(`${supabase.url}/rest/v1/public_orders?on_conflict=id`, {
      method: 'POST',
      signal: AbortSignal.timeout(8_000),
      headers: {
        ...supabaseHeaders(supabase.key),
        Prefer: 'resolution=ignore-duplicates,return=minimal',
      },
      body: JSON.stringify({
        id: order.id,
        slug,
        inbox_id: parsed.data.inboxId,
        payload: order,
        created_at: now,
      }),
    }).catch(() => null);
    if (!res || !res.ok) {
      return NextResponse.json(
        { ok: false, error: 'Could not save the order, please try again.' },
        { status: 502 }
      );
    }
  } else {
    const box = `${slug}:${parsed.data.inboxId}`;
    if (!inboxes.has(box) && inboxes.size >= MAX_INBOXES) {
      return NextResponse.json({ ok: false, error: 'Inbox store full' }, { status: 507 });
    }
    const existing = inboxes.get(box) ?? [];
    if (!existing.some((o) => o.id === order.id)) {
      inboxes.set(box, [...existing.slice(-(MAX_ORDERS_PER_SLUG - 1)), order]);
    }
  }

  return NextResponse.json({ ok: true, data: { orderId: order.id } }, { status: 201 });
}

export async function GET(req: NextRequest, context: RouteContext) {
  const slug = await resolveSlug(context);
  if (!slug) {
    return NextResponse.json({ ok: false, error: 'Unknown shop' }, { status: 404 });
  }
  const inboxKey = req.headers.get(INBOX_KEY_HEADER) ?? '';
  if (!SECRET_PATTERN.test(inboxKey)) {
    return NextResponse.json({ ok: false, error: 'Owner key required' }, { status: 401 });
  }
  if (!allowGet(clientIp(req))) {
    return NextResponse.json({ ok: false, error: 'Too many requests' }, { status: 429 });
  }
  // The key is never stored; its hash names the inbox, so holding the key is
  // the proof of ownership and no device can lock another out.
  const inboxId = inboxIdFromKey(inboxKey);

  const sinceRaw = req.nextUrl.searchParams.get('since');
  const since = sinceRaw && !Number.isNaN(Date.parse(sinceRaw)) ? new Date(sinceRaw).toISOString() : null;

  let orders: CustomerOrder[];
  const supabase = getSupabaseConfig();
  if (supabase) {
    const qs = new URLSearchParams({
      slug: `eq.${slug}`,
      inbox_id: `eq.${inboxId}`,
      select: 'payload',
      order: 'created_at.asc',
      limit: String(MAX_ORDERS_PER_SLUG),
    });
    if (since) qs.set('created_at', `gt.${since}`);
    const res = await fetch(`${supabase.url}/rest/v1/public_orders?${qs.toString()}`, {
      signal: AbortSignal.timeout(8_000),
      headers: supabaseHeaders(supabase.key),
    }).catch(() => null);
    if (!res || !res.ok) {
      return NextResponse.json({ ok: false, error: 'Inbox unavailable' }, { status: 502 });
    }
    orders = ((await res.json()) as { payload: CustomerOrder }[]).map((r) => r.payload);
  } else {
    orders = (inboxes.get(`${slug}:${inboxId}`) ?? []).filter((o) => !since || o.createdAt > since);
  }

  return NextResponse.json({ ok: true, data: { orders } });
}
