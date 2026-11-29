import { describe, expect, it, beforeEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { ulid } from 'ulid';
import { POST as syncPush } from '../../app/api/sync/push/route';
import { GET as syncPull } from '../../app/api/sync/pull/route';
import { GET as inboxGet, POST as inboxPost } from '../../app/api/inbox/[slug]/route';
import { BolMunimDB } from '@/db/schema';
import { LocalDemoInbox } from '@/db/inboxStore';
import { seedDatabase } from '@/data/seed';
import {
  VaultRestoreError,
  computeInboxId,
  enableCloudSync,
  generateVaultKey,
  restoreFromVault,
  runSyncCycle,
} from '@/db/sync';
import { importPublicOrder } from '@/domain/order';

const BASE = 'http://localhost';
let ipCounter = 0;
// Each request gets its own IP so rate limiters never interfere between tests.
const freshIp = () => `10.0.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`;

function pushReq(key: string | null, items: unknown[]) {
  const headers: Record<string, string> = { 'content-type': 'application/json', 'x-forwarded-for': freshIp() };
  if (key) headers['x-bolmunim-vault'] = key;
  return new NextRequest(`${BASE}/api/sync/push`, { method: 'POST', headers, body: JSON.stringify({ items }) });
}
function pullReq(key: string | null, qs = '') {
  const headers: Record<string, string> = { 'x-forwarded-for': freshIp() };
  if (key) headers['x-bolmunim-vault'] = key;
  return new NextRequest(`${BASE}/api/sync/pull${qs}`, { headers });
}
const ctx = (slug: string) => ({ params: Promise.resolve({ slug }) });

describe('cloud backup is scoped to its own backup code', () => {
  beforeEach(() => {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  });

  it('rejects push and pull without a valid code', async () => {
    expect((await syncPush(pushReq(null, []))).status).toBe(401);
    expect((await syncPush(pushReq('short', []))).status).toBe(401);
    expect((await syncPull(pullReq(null))).status).toBe(401);
  });

  it('never returns one shop\'s rows to another code', async () => {
    const shopA = generateVaultKey();
    const shopB = generateVaultKey();
    const row = { id: ulid(), table: 'customers', op: 'put', payload: { id: 'c1', name: 'Sharma ji', phone: '9000000001' }, createdAt: new Date().toISOString() };
    const res = await syncPush(pushReq(shopA, [row]));
    expect(res.status).toBe(200);

    const forA = await (await syncPull(pullReq(shopA))).json();
    expect(forA.data.changes.map((c: { id: string }) => c.id)).toContain(row.id);

    const forB = await (await syncPull(pullReq(shopB))).json();
    expect(forB.data.changes).toHaveLength(0);
  });

  it('rejects tables outside the allowlist', async () => {
    const res = await syncPush(
      pushReq(generateVaultKey(), [
        { id: ulid(), table: 'appMeta', op: 'put', payload: { id: 'x' }, createdAt: new Date().toISOString() },
      ])
    );
    expect(res.status).toBe(400);
  });

  it('pages with a (time, id) cursor without skipping rows in one batch', async () => {
    const key = generateVaultKey();
    const now = new Date().toISOString();
    const rows = Array.from({ length: 30 }, () => ({ id: ulid(), table: 'items', op: 'put', payload: { id: ulid() }, createdAt: now }));
    await syncPush(pushReq(key, rows));
    const first = await (await syncPull(pullReq(key))).json();
    expect(first.data.changes).toHaveLength(30);
    const { since, after } = first.data.cursor;
    const again = await (await syncPull(pullReq(key, `?since=${encodeURIComponent(since)}&after=${after}`))).json();
    expect(again.data.changes).toHaveLength(0);
  });
});

describe('runSyncCycle respects consent', () => {
  it('sends nothing and drops the outbox while backup is off', async () => {
    const db = new BolMunimDB(`test-consent-${Date.now()}`);
    await seedDatabase(db, new Date('2026-11-29T06:00:00.000Z'));
    await db.syncOutbox.put({ id: ulid(), table: 'customers', op: 'put', payload: { id: 'x' }, createdAt: new Date().toISOString(), attempts: 0 });
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('navigator', { onLine: true });
    const result = await runSyncCycle(db);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result.pushed).toBe(0);
    expect(await db.syncOutbox.count()).toBe(0);
    vi.unstubAllGlobals();
    await db.delete();
  });

  it('queues a full snapshot when backup is turned on', async () => {
    const db = new BolMunimDB(`test-snapshot-${Date.now()}`);
    await seedDatabase(db, new Date('2026-11-29T06:00:00.000Z'));
    const key = await enableCloudSync(db);
    expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const queued = await db.syncOutbox.toArray();
    expect(queued.filter((q) => q.table === 'customers')).toHaveLength(await db.customers.count());
    expect(queued.some((q) => q.table === 'appMeta' || q.table === 'pendingVoices')).toBe(false);
    expect((await db.shops.toArray())[0].settings.cloudSyncConsent).toBe(true);
    await db.delete();
  });

  it('restoreFromVault replaces dummy shop with single restored Shop without pushing local dummy rows', async () => {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    // Phone A backs up its real shop
    const dbA = new BolMunimDB(`test-restore-src-${Date.now()}`);
    await seedDatabase(dbA, new Date('2026-11-29T06:00:00.000Z'));
    const realShop = (await dbA.shops.toArray())[0];
    await dbA.shops.put({ ...realShop, name: 'Real Kirana Palace', updatedAt: '2026-11-29T08:00:00.000Z' });
    const vaultKey = await enableCloudSync(dbA);

    const routeFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const headers = new Headers(init?.headers);
      headers.set('x-forwarded-for', freshIp());
      if (url.startsWith('/api/sync/push')) {
        return syncPush(new NextRequest(`${BASE}${url}`, { method: 'POST', headers, body: init?.body as string }));
      }
      if (url.startsWith('/api/sync/pull')) {
        return syncPull(new NextRequest(`${BASE}${url}`, { headers }));
      }
      throw new Error(`Unexpected fetch ${url}`);
    });
    vi.stubGlobal('fetch', routeFetch);
    vi.stubGlobal('navigator', { onLine: true });

    await runSyncCycle(dbA);

    // Phone B starts with its own dummy shop (different id and even newer updatedAt)
    const dbB = new BolMunimDB(`test-restore-dst-${Date.now()}`);
    await seedDatabase(dbB, new Date('2026-11-29T09:00:00.000Z'));
    const seededB = (await dbB.shops.toArray())[0];
    const dummyShop = {
      ...seededB,
      id: ulid(),
      name: 'New Phone Dummy Shop',
      updatedAt: '2026-11-30T01:00:00.000Z',
    };
    await dbB.shops.clear();
    await dbB.shops.put(dummyShop);
    expect(dummyShop.id).not.toBe(realShop.id);

    const pushCallsBefore = routeFetch.mock.calls.filter(([u]) => String(u).includes('/push')).length;
    const restored = await restoreFromVault(dbB, vaultKey);
    const pushCallsAfter = routeFetch.mock.calls.filter(([u]) => String(u).includes('/push')).length;

    expect(pushCallsAfter).toBe(pushCallsBefore);
    expect(restored.key).toBe(vaultKey);
    expect(restored.pulled).toBeGreaterThan(0);

    const shopsB = await dbB.shops.toArray();
    expect(shopsB).toHaveLength(1);
    expect(shopsB[0].id).toBe(realShop.id);
    expect(shopsB[0].name).toBe('Real Kirana Palace');
    expect(shopsB[0].settings.cloudSyncConsent).toBe(true);
    expect(await dbB.syncOutbox.count()).toBe(0);

    // Ensure the server vault still holds only Phone A's shop (dummy shop was never pushed)
    const verifyPull = await (await syncPull(pullReq(vaultKey))).json();
    const pulledShopIds = verifyPull.data.changes
      .filter((c: { table: string }) => c.table === 'shops')
      .map((c: { payload: { id: string } }) => c.payload.id);
    expect(pulledShopIds).not.toContain(dummyShop.id);

    vi.unstubAllGlobals();
    await dbA.delete();
    await dbB.delete();
  });

  it('restoreFromVault keeps local data intact when vault is empty or pull fails', async () => {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    const db = new BolMunimDB(`test-restore-safe-${Date.now()}`);
    await seedDatabase(db, new Date('2026-11-29T06:00:00.000Z'));
    const existingShop = (await db.shops.toArray())[0];
    const customerCount = await db.customers.count();

    vi.stubGlobal('navigator', { onLine: true });
    vi.stubGlobal('fetch', vi.fn(async () =>
      syncPull(new NextRequest(`${BASE}/api/sync/pull`, {
        headers: { 'x-bolmunim-vault': generateVaultKey(), 'x-forwarded-for': freshIp() },
      }))
    ));

    await expect(restoreFromVault(db, generateVaultKey())).rejects.toThrow(VaultRestoreError);
    expect((await db.shops.toArray())[0].id).toBe(existingShop.id);
    expect(await db.customers.count()).toBe(customerCount);

    vi.stubGlobal('fetch', vi.fn(async () => new Response('Server error', { status: 500 })));
    await expect(restoreFromVault(db, generateVaultKey())).rejects.toThrow(VaultRestoreError);
    expect((await db.shops.toArray())[0].id).toBe(existingShop.id);
    expect(await db.customers.count()).toBe(customerCount);

    vi.unstubAllGlobals();
    await db.delete();
  });
});

describe('public order inbox', () => {
  const order = (overrides: Record<string, unknown> = {}) => ({
    clientOrderId: ulid(),
    name: 'Ravi',
    phone: '9000000099',
    lang: 'hi',
    transcript: '2 kilo chawal',
    lines: [{ rawName: 'Chawal', qty: 2, unit: 'kg', pricePaise: 1, status: 'matched' }],
    totalPaise: 1,
    ...overrides,
  });
  const post = (slug: string, body: unknown) =>
    inboxPost(
      new NextRequest(`${BASE}/api/inbox/${slug}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': freshIp() },
        body: JSON.stringify(body),
      }),
      ctx(slug)
    );
  const get = (slug: string, key?: string) =>
    inboxGet(
      new NextRequest(`${BASE}/api/inbox/${slug}`, {
        headers: { 'x-forwarded-for': freshIp(), ...(key ? { 'x-bolmunim-inbox-key': key } : {}) },
      }),
      ctx(slug)
    );

  it('only the device holding the inbox key can read its orders', async () => {
    const slug = `shop-${Date.now()}`;
    const ownerKey = generateVaultKey();
    const inboxId = await computeInboxId(ownerKey);
    expect((await post(slug, order({ inboxId }))).status).toBe(201);

    // Knowing the public slug and inbox id (both on the QR poster) is not enough.
    expect((await get(slug)).status).toBe(401);
    const strangerRes = await get(slug, generateVaultKey());
    expect((await strangerRes.json()).data.orders).toHaveLength(0);

    const ownerRes = await get(slug, ownerKey);
    expect(ownerRes.status).toBe(200);
    const body = await ownerRes.json();
    expect(body.data.orders).toHaveLength(1);
    expect(body.data.orders[0].customerPhone).toBe('9000000099');
  });

  it('a second phone of the same shop is never locked out', async () => {
    const slug = `shared-${Date.now()}`;
    const phoneA = generateVaultKey();
    const phoneB = generateVaultKey();
    await post(slug, order({ inboxId: await computeInboxId(phoneA) }));
    await post(slug, order({ inboxId: await computeInboxId(phoneB) }));
    expect((await (await get(slug, phoneA)).json()).data.orders).toHaveLength(1);
    expect((await (await get(slug, phoneB)).json()).data.orders).toHaveLength(1);
  });

  it('rejects orders without a valid inbox id', async () => {
    expect((await post(`no-inbox-${Date.now()}`, order())).status).toBe(400);
  });

  it('rejects bad slugs and keeps the browser order id for de-duplication', async () => {
    const inboxId = await computeInboxId(generateVaultKey());
    expect((await post('Bad Slug!', order({ inboxId }))).status).toBe(404);
    const id = ulid();
    const res = await post(`dedupe-${Date.now()}`, order({ clientOrderId: id, inboxId }));
    expect((await res.json()).data.orderId).toBe(id);
  });

  it('owner import ignores client prices and re-prices from the catalogue', async () => {
    const db = new BolMunimDB(`test-import-${Date.now()}`);
    await seedDatabase(db, new Date('2026-11-29T06:00:00.000Z'));
    const chawal = (await db.items.toArray()).find((i) => i.name === 'Chawal')!;
    const incoming = {
      id: ulid(),
      customerNameRaw: 'Gupta ji',
      customerPhone: undefined,
      transcript: '2 kilo chawal',
      lines: [{ rawName: 'Chawal', qty: 2, unit: 'kg', pricePaise: 1, status: 'matched' }],
      totalPaise: 1,
      status: 'PAID',
      customerId: 'attacker-chosen',
    };
    const saved = await importPublicOrder(db, incoming);
    expect(saved).not.toBeNull();
    expect(saved!.status).toBe('NEW');
    expect(saved!.totalPaise).toBe(chawal.sellingPaise! * 2);
    expect(saved!.customerId).toBe((await db.customers.toArray()).find((c) => c.name === 'Gupta ji')!.id);
    expect(await importPublicOrder(db, incoming)).toBeNull(); // second copy is ignored
    await db.delete();
  });

  it('accepts free-text public orders without parsed lines and imports them cleanly', async () => {
    const slug = `freetext-${Date.now()}`;
    const ownerKey = generateVaultKey();
    const inboxId = await computeInboxId(ownerKey);

    expect((await post(slug, order({ inboxId, transcript: '   ', lines: [] }))).status).toBe(400);

    const freeRes = await post(
      slug,
      order({ inboxId, transcript: 'Monthly ration pack bhej do', lines: [] })
    );
    expect(freeRes.status).toBe(201);

    const ownerOrders = (await (await get(slug, ownerKey)).json()).data.orders;
    expect(ownerOrders).toHaveLength(1);
    expect(ownerOrders[0].lines).toEqual([]);
    expect(ownerOrders[0].transcript).toBe('Monthly ration pack bhej do');

    const db = new BolMunimDB(`test-freetext-import-${Date.now()}`);
    await seedDatabase(db, new Date('2026-11-29T06:00:00.000Z'));
    const imported = await importPublicOrder(db, ownerOrders[0]);
    expect(imported).not.toBeNull();
    expect(imported!.lines).toEqual([]);
    expect(imported!.transcript).toBe('Monthly ration pack bhej do');
    await db.delete();
  });

  it('LocalDemoInbox.submitPublicOrder throws server errors instead of faking confirmation', async () => {
    const inboxId = await computeInboxId(generateVaultKey());
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ ok: false, error: 'Validation failed on phone' }), {
          status: 400,
          headers: { 'content-type': 'application/json' },
        })
      )
    );

    const store = new LocalDemoInbox();
    await expect(
      store.submitPublicOrder({
        slug: 'sai-kirana',
        inboxId,
        customerName: 'Rohan',
        phone: '12',
        lang: 'hi',
        transcript: '2 kilo chawal',
        lines: [{ rawName: 'Chawal', qty: 2, unit: 'kg', status: 'matched' }],
        totalPaise: 11000,
      })
    ).rejects.toThrow('Validation failed on phone');

    vi.unstubAllGlobals();
  });
});
