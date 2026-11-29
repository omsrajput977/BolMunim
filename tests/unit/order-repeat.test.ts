import { describe, expect, it } from 'vitest';
import { BolMunimDB } from '@/db/schema';
import { seedDatabase } from '@/data/seed';
import {
  createCustomerOrder,
  repeatCustomerOrder,
  transitionCustomerOrderStatus,
} from '@/domain/order';

describe('O9 repeat order', () => {
  it('skips cancelled orders and re-prices lines at today\'s selling price', async () => {
    const db = new BolMunimDB(`test-repeat-${Date.now()}`);
    await seedDatabase(db, new Date('2026-11-29T06:00:00.000Z'));

    const gupta = (await db.customers.toArray()).find((c) => c.name === 'Gupta ji')!;
    const chawal = (await db.items.toArray()).find((i) => i.name === 'Chawal')!;

    // Same timestamp on purpose: ordering must not depend on clock resolution.
    const at = '2026-11-29T06:10:00.000Z';
    const kept = await createCustomerOrder(db, {
      customerId: gupta.id,
      customerNameRaw: gupta.name,
      source: 'owner_voice',
      transcript: '2 kilo chawal',
      rawLines: [{ name: 'Chawal', qty: 2, unit: 'kg' }],
      enteredBy: 'owner',
      nowIso: at,
    });
    const cancelled = await createCustomerOrder(db, {
      customerId: gupta.id,
      customerNameRaw: gupta.name,
      source: 'owner_voice',
      transcript: '1 kilo chawal',
      rawLines: [{ name: 'Chawal', qty: 1, unit: 'kg' }],
      enteredBy: 'owner',
      nowIso: at,
    });
    await transitionCustomerOrderStatus(db, cancelled.id, 'CANCELLED', 'owner');

    // The price went up since the original order.
    await db.items.put({ ...chawal, sellingPaise: 6000 });

    const repeated = await repeatCustomerOrder(db, gupta, 'owner');
    expect(repeated).not.toBeNull();
    expect(repeated!.id).not.toBe(kept.id);
    expect(repeated!.status).toBe('NEW');
    expect(repeated!.lines).toHaveLength(1);
    expect(repeated!.lines[0].itemId).toBe(chawal.id);
    expect(repeated!.lines[0].qty).toBe(2);
    expect(repeated!.totalPaise).toBe(12000);

    await db.delete();
  });

  it('returns null when every past order was cancelled', async () => {
    const db = new BolMunimDB(`test-repeat-none-${Date.now()}`);
    await seedDatabase(db, new Date('2026-11-29T06:00:00.000Z'));
    const anita = (await db.customers.toArray()).find((c) => c.name === 'Anita didi')!;
    const order = await createCustomerOrder(db, {
      customerId: anita.id,
      customerNameRaw: anita.name,
      source: 'owner_voice',
      transcript: '1 packet namak',
      rawLines: [{ name: 'Namak', qty: 1, unit: 'packet' }],
      enteredBy: 'owner',
    });
    await transitionCustomerOrderStatus(db, order.id, 'CANCELLED', 'owner');
    expect(await repeatCustomerOrder(db, anita, 'owner')).toBeNull();
    await db.delete();
  });
});
