import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { ulid } from 'ulid';
import type { CustomerOrder } from '@/db/types';

const PublicOrderBodySchema = z.object({
  name: z.string().min(1).max(80),
  phone: z.string().max(20).optional(),
  lang: z.enum(['hi', 'en', 'ta', 'kn', 'mr']).default('hi'),
  transcript: z.string().min(1).max(600),
  lines: z
    .array(
      z.object({
        itemId: z.string().optional(),
        rawName: z.string().min(1).max(80),
        qty: z.number().positive().max(1000),
        unit: z.enum(['kg', 'g', 'l', 'ml', 'pcs', 'packet', 'bag', 'dozen', 'box']),
        pricePaise: z.number().int().nonnegative().optional(),
        status: z.enum(['matched', 'needs_price', 'out_of_stock', 'unknown_item']),
      })
    )
    .max(40),
  totalPaise: z.number().int().nonnegative().default(0),
  companyWebsite: z.string().optional(), // honeypot
});

// Simple per-process IP rate limiter & in-memory fallback inbox queue
const ipHits = new Map<string, { count: number; resetAt: number }>();
const memoryInboxBySlug = new Map<string, CustomerOrder[]>();

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = ipHits.get(ip);
  if (!entry || entry.resetAt < now) {
    ipHits.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (entry.count >= 25) return false;
  entry.count += 1;
  return true;
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  const { slug } = await context.params;
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
  if (!checkRateLimit(ip)) {
    return NextResponse.json(
      { ok: false, error: 'Too many requests, please wait a minute.' },
      { status: 429 }
    );
  }

  let rawText = '';
  try {
    rawText = await req.text();
    if (rawText.length > 32_768) {
      return NextResponse.json(
        { ok: false, error: 'Payload too large' },
        { status: 413 }
      );
    }
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid body' }, { status: 400 });
  }

  let jsonBody: unknown;
  try {
    jsonBody = JSON.parse(rawText);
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

  // Honeypot trap: silently accept bots without storing
  if (parsed.data.companyWebsite && parsed.data.companyWebsite.trim().length > 0) {
    return NextResponse.json({ ok: true, data: { ignored: true } });
  }

  const now = new Date().toISOString();
  const order: CustomerOrder = {
    id: ulid(),
    customerNameRaw: parsed.data.name,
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

  // Optional Supabase insert if configured
  const supaUrl = process.env.SUPABASE_URL;
  const supaKey = process.env.SUPABASE_ANON_KEY;
  if (supaUrl && supaKey) {
    try {
      await fetch(`${supaUrl}/rest/v1/public_orders`, {
        method: 'POST',
        headers: {
          apikey: supaKey,
          Authorization: `Bearer ${supaKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ id: order.id, slug, payload: order, created_at: now }),
      });
    } catch {
      // Fallback to in-memory below
    }
  }

  const existing = memoryInboxBySlug.get(slug) ?? [];
  memoryInboxBySlug.set(slug, [...existing.slice(-49), order]);

  return NextResponse.json({ ok: true, data: { order } }, { status: 201 });
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  const { slug } = await context.params;
  const since = req.nextUrl.searchParams.get('since');

  let orders = memoryInboxBySlug.get(slug) ?? [];
  const supaUrl = process.env.SUPABASE_URL;
  const supaKey = process.env.SUPABASE_ANON_KEY;
  if (supaUrl && supaKey) {
    try {
      const qs = since
        ? `slug=eq.${encodeURIComponent(slug)}&created_at=gt.${encodeURIComponent(since)}`
        : `slug=eq.${encodeURIComponent(slug)}`;
      const res = await fetch(`${supaUrl}/rest/v1/public_orders?${qs}&select=payload`, {
        headers: {
          apikey: supaKey,
          Authorization: `Bearer ${supaKey}`,
        },
      });
      if (res.ok) {
        const rows = (await res.json()) as { payload: CustomerOrder }[];
        const remoteOrders = rows.map((r) => r.payload);
        const map = new Map<string, CustomerOrder>();
        for (const o of [...orders, ...remoteOrders]) map.set(o.id, o);
        orders = Array.from(map.values());
      }
    } catch {
      // Fallback to memoryInbox
    }
  }

  if (since) {
    orders = orders.filter((o) => o.createdAt > since);
  }

  return NextResponse.json({ ok: true, data: { orders } });
}
