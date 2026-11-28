import type { CustomerOrder, CustomerOrderLine, Lang } from '@/db/types';
import { ulid } from 'ulid';

export interface PublicOrderSubmission {
  slug: string;
  customerName: string;
  phone?: string;
  lang: Lang;
  transcript: string;
  lines: CustomerOrderLine[];
  totalPaise: number;
  honeypot?: string;
}

export interface InboxStore {
  submitPublicOrder(submission: PublicOrderSubmission): Promise<CustomerOrder>;
  subscribe(slug: string, onOrder: (order: CustomerOrder) => void): () => void;
  pullPending(slug: string, sinceIso?: string): Promise<CustomerOrder[]>;
}

const STORAGE_KEY_PREFIX = 'bolmunim_demo_inbox_';

function readLocalQueue(slug: string): CustomerOrder[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(`${STORAGE_KEY_PREFIX}${slug}`);
    return raw ? (JSON.parse(raw) as CustomerOrder[]) : [];
  } catch {
    return [];
  }
}

function writeLocalQueue(slug: string, orders: CustomerOrder[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${STORAGE_KEY_PREFIX}${slug}`, JSON.stringify(orders));
  } catch {
    // ignore storage quota
  }
}

export class LocalDemoInbox implements InboxStore {
  async submitPublicOrder(sub: PublicOrderSubmission): Promise<CustomerOrder> {
    const now = new Date().toISOString();
    const order: CustomerOrder = {
      id: ulid(),
      customerNameRaw: sub.customerName.trim() || 'Guest customer',
      source: 'public_link',
      transcript: sub.transcript,
      lines: sub.lines,
      deliveryRequired: true,
      deliveryChargePaise: 0,
      totalPaise: sub.totalPaise,
      paymentMode: 'pending',
      status: 'NEW',
      statusHistory: [{ status: 'NEW', at: now, by: 'public_link' }],
      createdAt: now,
      updatedAt: now,
    };

    // Persist in localStorage for same-browser reload pickup
    const existing = readLocalQueue(sub.slug);
    writeLocalQueue(sub.slug, [...existing, order]);

    // Broadcast instantly to open owner tabs
    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      const channel = new BroadcastChannel(`bolmunim-inbox-${sub.slug}`);
      channel.postMessage({ type: 'NEW_PUBLIC_ORDER', order });
      channel.close();
    }

    // Also post to /api/inbox/[slug] best-effort for server validation & cross-tab fallback
    try {
      await fetch(`/api/inbox/${encodeURIComponent(sub.slug)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: sub.customerName,
          phone: sub.phone,
          lang: sub.lang,
          transcript: sub.transcript,
          lines: sub.lines,
          totalPaise: sub.totalPaise,
          companyWebsite: sub.honeypot ?? '',
        }),
      });
    } catch {
      // Offline / demo safe
    }

    return order;
  }

  subscribe(slug: string, onOrder: (order: CustomerOrder) => void): () => void {
    if (typeof window === 'undefined') return () => undefined;

    let channel: BroadcastChannel | null = null;
    if ('BroadcastChannel' in window) {
      channel = new BroadcastChannel(`bolmunim-inbox-${slug}`);
      channel.onmessage = (ev) => {
        if (ev.data?.type === 'NEW_PUBLIC_ORDER' && ev.data.order) {
          onOrder(ev.data.order as CustomerOrder);
        }
      };
    }

    const onStorage = (ev: StorageEvent) => {
      if (ev.key === `${STORAGE_KEY_PREFIX}${slug}` && ev.newValue) {
        try {
          const list = JSON.parse(ev.newValue) as CustomerOrder[];
          for (const ord of list) onOrder(ord);
        } catch {
          // ignore
        }
      }
    };
    window.addEventListener('storage', onStorage);

    return () => {
      channel?.close();
      window.removeEventListener('storage', onStorage);
    };
  }

  async pullPending(slug: string, sinceIso?: string): Promise<CustomerOrder[]> {
    const local = readLocalQueue(slug);
    let remote: CustomerOrder[] = [];
    try {
      const qs = sinceIso ? `?since=${encodeURIComponent(sinceIso)}` : '';
      const res = await fetch(`/api/inbox/${encodeURIComponent(slug)}${qs}`);
      const json = (await res.json()) as { ok: boolean; data?: { orders: CustomerOrder[] } };
      if (json.ok && json.data?.orders) {
        remote = json.data.orders;
      }
    } catch {
      // offline
    }

    const merged = new Map<string, CustomerOrder>();
    for (const o of [...local, ...remote]) {
      merged.set(o.id, o);
    }
    return Array.from(merged.values());
  }
}

export class SupabaseInbox extends LocalDemoInbox {}

export function createInboxStore(hasSupabase = false): InboxStore {
  return hasSupabase ? new SupabaseInbox() : new LocalDemoInbox();
}

export function clearLocalInboxQueue(slug: string, idsToRemove: string[]): void {
  const removeSet = new Set(idsToRemove);
  const existing = readLocalQueue(slug);
  writeLocalQueue(
    slug,
    existing.filter((o) => !removeSet.has(o.id))
  );
}
