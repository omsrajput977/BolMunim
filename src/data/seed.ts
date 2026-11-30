import type { BolMunimDB } from '@/db/schema';
import type {
  Customer,
  CustomerOrder,
  Helper,
  HelperEvent,
  Item,
  LedgerEntry,
  LedgerLine,
  LicenseReminder,
  MissedDemand,
  Profile,
  Scheme,
  Shop,
  StockBatch,
  StockMovement,
  Supplier,
  SupplierOrder,
  SupplierQuote,
  Unit,
} from '@/db/types';

function createRng(seed = 42): () => number {
  let a = seed >>> 0;
  return function () {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function deterministicId(prefix: string, index: number): string {
  const padded = String(index).padStart(6, '0');
  return `01SEED${prefix.toUpperCase().slice(0, 6).padEnd(6, '0')}${padded}`;
}

/** True for the built-in sample shop ("Sai Kirana Store" demo data). */
export function isSampleShopId(id: string | undefined): boolean {
  return Boolean(id && id.startsWith('01SEED'));
}

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

function istDateAtHour(baseDate: Date, daysAgo: number, hourIst: number, minuteIst = 0): string {
  // Construct date in Asia/Kolkata (+05:30)
  const istOffsetMs = 5.5 * HOUR_MS;
  const targetIst = new Date(baseDate.getTime() + istOffsetMs - daysAgo * DAY_MS);
  const y = targetIst.getUTCFullYear();
  const m = targetIst.getUTCMonth();
  const d = targetIst.getUTCDate();
  const utcMs = Date.UTC(y, m, d, hourIst, minuteIst, 0, 0) - istOffsetMs;
  return new Date(utcMs).toISOString();
}

function nextFridayIso(baseDate: Date): string {
  const day = baseDate.getUTCDay(); // 0=Sun..5=Fri..6=Sat
  const delta = (5 - day + 7) % 7 || 7;
  const d = new Date(baseDate.getTime() + delta * DAY_MS);
  return d.toISOString().slice(0, 10);
}

function daysFromNowDateStr(baseDate: Date, daysAhead: number): string {
  const d = new Date(baseDate.getTime() + daysAhead * DAY_MS);
  return d.toISOString().slice(0, 10);
}

export interface SeedDataset {
  shop: Shop;
  profiles: Profile[];
  helpers: Helper[];
  helperEvents: HelperEvent[];
  customers: Customer[];
  suppliers: Supplier[];
  items: Item[];
  supplierQuotes: SupplierQuote[];
  schemes: Scheme[];
  supplierOrders: SupplierOrder[];
  stockBatches: StockBatch[];
  missedDemands: MissedDemand[];
  licenseReminders: LicenseReminder[];
  ledgerEntries: LedgerEntry[];
  stockMovements: StockMovement[];
  customerOrders: CustomerOrder[];
}

export function generateSeedDataset(referenceDate = new Date()): SeedDataset {
  const rng = createRng(42);
  const nowIso = referenceDate.toISOString();

  const shopId = deterministicId('SHOP', 1);
  const ownerProfileId = deterministicId('PROF', 1);
  const helperProfileId = deterministicId('PROF', 2);
  const rajuHelperId = deterministicId('HELP', 1);

  const shop: Shop = {
    id: shopId,
    name: 'Sai Kirana Store',
    ownerName: 'Suresh',
    phone: '9000000001',
    address: 'Main Bazaar Road',
    upiId: 'sai.kirana@upi',
    slug: 'sai-kirana',
    language: 'hi',
    openingCashPaise: 200000,
    settings: {
      fastMode: false,
      highAmountThresholdPaise: 1000000,
      overdueAfterDays: 7,
      reminderQuietHours: { from: '21:00', to: '08:00' },
      maxRemindersPerWeek: 1,
      voiceRate: 0.9,
      targetMarginPct: 15,
      nativeDigits: false,
      cloudSyncConsent: false,
    },
    updatedAt: nowIso,
  };

  const profiles: Profile[] = [
    { id: ownerProfileId, name: 'Suresh', role: 'owner', updatedAt: nowIso },
    { id: helperProfileId, name: 'Raju', role: 'helper', updatedAt: nowIso },
  ];

  const helpers: Helper[] = [
    {
      id: rajuHelperId,
      name: 'Raju',
      monthlySalaryPaise: 600000,
      active: true,
      updatedAt: nowIso,
    },
  ];

  const fiveDaysAgoIso = new Date(referenceDate.getTime() - 5 * DAY_MS - 2 * HOUR_MS).toISOString();
  const sixDaysAgoDate = daysFromNowDateStr(referenceDate, -6);
  const helperEvents: HelperEvent[] = [
    {
      id: deterministicId('HEVT', 1),
      helperId: rajuHelperId,
      type: 'ADVANCE',
      amountPaise: 50000,
      date: fiveDaysAgoIso.slice(0, 10),
    },
    {
      id: deterministicId('HEVT', 2),
      helperId: rajuHelperId,
      type: 'ABSENT',
      date: sixDaysAgoDate,
    },
  ];

  const rameshId = deterministicId('SUPP', 1);
  const jainId = deterministicId('SUPP', 2);
  const mehtaId = deterministicId('SUPP', 3);

  const suppliers: Supplier[] = [
    {
      id: rameshId,
      name: 'Ramesh Traders',
      aliases: ['Ramesh', 'Ramesh Trader'],
      phone: '9000000901',
      language: 'hi',
      updatedAt: nowIso,
    },
    {
      id: jainId,
      name: 'Jain Wholesale',
      aliases: ['Jain', 'Jain Wholesaler'],
      phone: '9000000902',
      language: 'hi',
      updatedAt: nowIso,
    },
    {
      id: mehtaId,
      name: 'Mehta Distributors',
      aliases: ['Mehta', 'Mehta Distributor'],
      phone: '9000000903',
      language: 'hi',
      updatedAt: nowIso,
    },
  ];

  interface ItemSpec {
    name: string;
    aliases: string[];
    category: string;
    unit: Unit;
    costPaise?: number;
    sellingPaise: number;
    targetStock: number;
    lowStockLevel: number;
    gstRatePct: number;
    preferredSupplierId?: string;
    unitConversions?: Partial<Record<Unit, number>>;
  }

  const itemSpecs: ItemSpec[] = [
    {
      name: 'Atta',
      aliases: ['aata', 'flour', 'wheat flour'],
      category: 'Grains',
      unit: 'kg',
      costPaise: 3900,
      sellingPaise: 4400,
      targetStock: 60,
      lowStockLevel: 20,
      gstRatePct: 0,
      preferredSupplierId: rameshId,
      unitConversions: { bag: 10 },
    },
    {
      name: 'Chawal',
      aliases: ['rice', 'chaawal', 'arisi', 'tandul'],
      category: 'Grains',
      unit: 'kg',
      costPaise: 4800,
      sellingPaise: 5500,
      targetStock: 40,
      lowStockLevel: 15,
      gstRatePct: 0,
      preferredSupplierId: jainId,
    },
    {
      name: 'Cheeni',
      aliases: ['sugar', 'chini', 'sakhar', 'shakkar'],
      category: 'Staples',
      unit: 'kg',
      costPaise: 4200,
      sellingPaise: 4500,
      targetStock: 30,
      lowStockLevel: 10,
      gstRatePct: 0,
      preferredSupplierId: jainId,
    },
    {
      name: 'Tel',
      aliases: ['oil', 'cooking oil', 'ennai'],
      category: 'Oils',
      unit: 'l',
      costPaise: 13000,
      sellingPaise: 14500,
      targetStock: 20,
      lowStockLevel: 8,
      gstRatePct: 5,
      preferredSupplierId: rameshId,
    },
    {
      name: 'Namak',
      aliases: ['salt', 'uppu', 'meeth'],
      category: 'Staples',
      unit: 'packet',
      costPaise: 2200,
      sellingPaise: 2500,
      targetStock: 25,
      lowStockLevel: 8,
      gstRatePct: 0,
      preferredSupplierId: jainId,
    },
    {
      name: 'Maggi',
      aliases: ['maggie', 'noodles'],
      category: 'Snacks',
      unit: 'packet',
      costPaise: 1200,
      sellingPaise: 1400,
      targetStock: 6,
      lowStockLevel: 12,
      gstRatePct: 12,
      preferredSupplierId: mehtaId,
    },
    {
      name: 'Surf Excel',
      aliases: ['surf', 'detergent'],
      category: 'Household',
      unit: 'packet',
      costPaise: 9500,
      sellingPaise: 11000,
      targetStock: 8,
      lowStockLevel: 4,
      gstRatePct: 18,
      preferredSupplierId: mehtaId,
    },
    {
      name: 'Parle-G',
      aliases: ['parleg', 'parle g', 'parle'],
      category: 'Snacks',
      unit: 'packet',
      costPaise: 800,
      sellingPaise: 1000,
      targetStock: 50,
      lowStockLevel: 15,
      gstRatePct: 18,
      preferredSupplierId: mehtaId,
    },
    {
      name: 'Chai patti',
      aliases: ['tea', 'chai', 'chaha puda'],
      category: 'Beverages',
      unit: 'packet',
      costPaise: 11000,
      sellingPaise: 12500,
      targetStock: 12,
      lowStockLevel: 4,
      gstRatePct: 5,
      preferredSupplierId: mehtaId,
    },
    {
      name: 'Toor dal',
      aliases: ['dal', 'arhar dal', 'tuar dal'],
      category: 'Pulses',
      unit: 'kg',
      costPaise: 12000,
      sellingPaise: 13500,
      targetStock: 18,
      lowStockLevel: 6,
      gstRatePct: 0,
      preferredSupplierId: rameshId,
    },
    {
      name: 'Doodh',
      aliases: ['milk', 'dudh', 'paal'],
      category: 'Dairy',
      unit: 'packet',
      costPaise: 2600,
      sellingPaise: 2800,
      targetStock: 24,
      lowStockLevel: 10,
      gstRatePct: 0,
    },
    {
      name: 'Dahi',
      aliases: ['curd', 'yogurt'],
      category: 'Dairy',
      unit: 'packet',
      costPaise: 2200,
      sellingPaise: 2500,
      targetStock: 10,
      lowStockLevel: 4,
      gstRatePct: 0,
    },
    {
      name: 'Bread',
      aliases: ['double roti', 'pav'],
      category: 'Bakery',
      unit: 'packet',
      costPaise: 3600,
      sellingPaise: 4000,
      targetStock: 8,
      lowStockLevel: 4,
      gstRatePct: 0,
    },
    {
      name: 'Haldi',
      aliases: ['turmeric', 'haldi powder'],
      category: 'Spices',
      unit: 'packet',
      costPaise: undefined,
      sellingPaise: 3200,
      targetStock: 15,
      lowStockLevel: 5,
      gstRatePct: 5,
    },
    {
      name: 'Agarbatti',
      aliases: ['incense', 'incense sticks'],
      category: 'Puja',
      unit: 'packet',
      costPaise: undefined,
      sellingPaise: 2200,
      targetStock: 14,
      lowStockLevel: 5,
      gstRatePct: 5,
    },
    {
      name: 'Lux sabun',
      aliases: ['lux', 'sabun', 'soap'],
      category: 'Personal care',
      unit: 'pcs',
      costPaise: 2800,
      sellingPaise: 3200,
      targetStock: 20,
      lowStockLevel: 6,
      gstRatePct: 18,
      preferredSupplierId: mehtaId,
    },
    {
      name: 'Good Day biscuit',
      aliases: ['good day', 'goodday'],
      category: 'Snacks',
      unit: 'packet',
      costPaise: 1800,
      sellingPaise: 2000,
      targetStock: 3,
      lowStockLevel: 6,
      gstRatePct: 18,
      preferredSupplierId: mehtaId,
    },
    {
      name: 'Dabur Amla hair oil',
      aliases: ['amla oil', 'hair oil', 'dabur amla'],
      category: 'Personal care',
      unit: 'pcs',
      costPaise: 5500,
      sellingPaise: 6500,
      targetStock: 15,
      lowStockLevel: 4,
      gstRatePct: 18,
    },
    {
      name: 'Mango pickle jar',
      aliases: ['achar', 'pickle', 'mango pickle'],
      category: 'Condiments',
      unit: 'pcs',
      costPaise: 7000,
      sellingPaise: 8500,
      targetStock: 9,
      lowStockLevel: 3,
      gstRatePct: 12,
    },
  ];

  const items: Item[] = itemSpecs.map((spec, i) => ({
    id: deterministicId('ITEM', i + 1),
    name: spec.name,
    aliases: spec.aliases,
    category: spec.category,
    unit: spec.unit,
    trackStock: true,
    costPaise: spec.costPaise,
    sellingPaise: spec.sellingPaise,
    mrpPaise: spec.sellingPaise,
    gstRatePct: spec.gstRatePct,
    lowStockLevel: spec.lowStockLevel,
    preferredSupplierId: spec.preferredSupplierId,
    unitConversions: spec.unitConversions,
    createdAt: istDateAtHour(referenceDate, 45, 8, 0),
    updatedAt: nowIso,
  }));

  const itemByName = new Map(items.map((it) => [it.name, it]));
  const targetStockByItemId = new Map(
    itemSpecs.map((spec, i) => [items[i].id, spec.targetStock])
  );

  // Customers (14.1)
  const customers: Customer[] = [
    {
      id: deterministicId('CUST', 1),
      name: 'Sharma ji',
      aliases: ['Sharma', 'Sharmaji', 'Sarma ji'],
      phone: '9000000101',
      language: 'hi',
      creditLimitPaise: 150000,
      remindersOptOut: false,
      createdAt: istDateAtHour(referenceDate, 45, 8, 0),
      archived: false,
      updatedAt: nowIso,
    },
    {
      id: deterministicId('CUST', 2),
      name: 'Verma ji',
      aliases: ['Verma', 'Vermaji'],
      phone: '9000000102',
      language: 'hi',
      creditLimitPaise: 100000,
      remindersOptOut: false,
      promiseToPay: { date: nextFridayIso(referenceDate), amountPaise: 15000 },
      createdAt: istDateAtHour(referenceDate, 45, 8, 0),
      archived: false,
      updatedAt: nowIso,
    },
    {
      id: deterministicId('CUST', 3),
      name: 'Gupta ji',
      aliases: ['Gupta', 'Guptaji'],
      phone: '9000000103',
      language: 'hi',
      creditLimitPaise: 50000,
      remindersOptOut: false,
      createdAt: istDateAtHour(referenceDate, 45, 8, 0),
      archived: false,
      updatedAt: nowIso,
    },
    {
      id: deterministicId('CUST', 4),
      name: 'Mrs. Iyer',
      aliases: ['Iyer', 'Iyer madam', 'Mrs Iyer'],
      phone: '9000000104',
      language: 'ta',
      remindersOptOut: false,
      createdAt: istDateAtHour(referenceDate, 45, 8, 0),
      archived: false,
      updatedAt: nowIso,
    },
    {
      id: deterministicId('CUST', 5),
      name: 'Patil kaka',
      aliases: ['Patil', 'Patil ji'],
      phone: '9000000105',
      language: 'mr',
      creditLimitPaise: 100000,
      remindersOptOut: false,
      createdAt: istDateAtHour(referenceDate, 45, 8, 0),
      archived: false,
      updatedAt: nowIso,
    },
    {
      id: deterministicId('CUST', 6),
      name: 'Khan bhai',
      aliases: ['Khan', 'Khan sahab'],
      phone: '9000000106',
      language: 'hi',
      remindersOptOut: false,
      createdAt: istDateAtHour(referenceDate, 45, 8, 0),
      archived: false,
      updatedAt: nowIso,
    },
    {
      id: deterministicId('CUST', 7),
      name: 'Anita didi',
      aliases: ['Anita', 'Anita ji'],
      phone: '9000000107',
      language: 'hi',
      remindersOptOut: false,
      createdAt: istDateAtHour(referenceDate, 45, 8, 0),
      archived: false,
      updatedAt: nowIso,
    },
    {
      id: deterministicId('CUST', 8),
      name: 'Gowda anna',
      aliases: ['Gowda', 'Gowda ji'],
      phone: '9000000108',
      language: 'kn',
      remindersOptOut: false,
      createdAt: istDateAtHour(referenceDate, 45, 8, 0),
      archived: false,
      updatedAt: nowIso,
    },
  ];

  const custByName = new Map(customers.map((c) => [c.name, c]));

  const atta = itemByName.get('Atta')!;
  const chawal = itemByName.get('Chawal')!;
  const cheeni = itemByName.get('Cheeni')!;
  const tel = itemByName.get('Tel')!;
  const namak = itemByName.get('Namak')!;
  const toorDal = itemByName.get('Toor dal')!;
  const maggi = itemByName.get('Maggi')!;
  const parleG = itemByName.get('Parle-G')!;
  const lux = itemByName.get('Lux sabun')!;
  const dahi = itemByName.get('Dahi')!;
  const bread = itemByName.get('Bread')!;
  const haldi = itemByName.get('Haldi')!;
  const agarbatti = itemByName.get('Agarbatti')!;

  const supplierQuotes: SupplierQuote[] = [
    {
      id: deterministicId('QUOT', 1),
      supplierId: rameshId,
      itemId: atta.id,
      ratePaise: 4000,
      unit: 'kg',
      quotedAt: istDateAtHour(referenceDate, 10, 11, 0),
    },
    {
      id: deterministicId('QUOT', 2),
      supplierId: rameshId,
      itemId: tel.id,
      ratePaise: 13000,
      unit: 'l',
      quotedAt: istDateAtHour(referenceDate, 10, 11, 0),
    },
    {
      id: deterministicId('QUOT', 3),
      supplierId: rameshId,
      itemId: toorDal.id,
      ratePaise: 12000,
      unit: 'kg',
      quotedAt: istDateAtHour(referenceDate, 10, 11, 0),
    },
    {
      id: deterministicId('QUOT', 4),
      supplierId: jainId,
      itemId: atta.id,
      ratePaise: 3900,
      unit: 'kg',
      quotedAt: istDateAtHour(referenceDate, 6, 12, 0),
    },
    {
      id: deterministicId('QUOT', 5),
      supplierId: jainId,
      itemId: cheeni.id,
      ratePaise: 4200,
      unit: 'kg',
      quotedAt: istDateAtHour(referenceDate, 6, 12, 0),
    },
    {
      id: deterministicId('QUOT', 6),
      supplierId: jainId,
      itemId: chawal.id,
      ratePaise: 4800,
      unit: 'kg',
      quotedAt: istDateAtHour(referenceDate, 6, 12, 0),
    },
    {
      id: deterministicId('QUOT', 7),
      supplierId: mehtaId,
      itemId: maggi.id,
      ratePaise: 1200,
      unit: 'packet',
      quotedAt: istDateAtHour(referenceDate, 8, 15, 0),
    },
    {
      id: deterministicId('QUOT', 8),
      supplierId: mehtaId,
      itemId: parleG.id,
      ratePaise: 800,
      unit: 'packet',
      quotedAt: istDateAtHour(referenceDate, 8, 15, 0),
    },
    {
      id: deterministicId('QUOT', 9),
      supplierId: mehtaId,
      itemId: lux.id,
      ratePaise: 2800,
      unit: 'pcs',
      quotedAt: istDateAtHour(referenceDate, 8, 15, 0),
    },
  ];

  const schemes: Scheme[] = [
    {
      id: deterministicId('SCHM', 1),
      supplierId: rameshId,
      itemId: atta.id,
      buyQty: 10,
      freeQty: 1,
      validTill: daysFromNowDateStr(referenceDate, 7),
      updatedAt: nowIso,
    },
  ];

  const supplierOrders: SupplierOrder[] = [
    {
      id: deterministicId('SORD', 1),
      supplierId: rameshId,
      lines: [{ itemId: atta.id, qty: 5, unit: 'bag' }],
      status: 'SENT',
      createdAt: istDateAtHour(referenceDate, 2, 10, 30),
      sentAt: istDateAtHour(referenceDate, 2, 10, 35),
      receipts: [],
      updatedAt: nowIso,
    },
  ];

  const stockBatches: StockBatch[] = [
    {
      id: deterministicId('BATC', 1),
      itemId: dahi.id,
      qty: 10,
      expiryDate: daysFromNowDateStr(referenceDate, 2),
      receivedAt: istDateAtHour(referenceDate, 2, 7, 30),
      updatedAt: nowIso,
    },
    {
      id: deterministicId('BATC', 2),
      itemId: bread.id,
      qty: 8,
      expiryDate: daysFromNowDateStr(referenceDate, 1),
      receivedAt: istDateAtHour(referenceDate, 1, 7, 30),
      updatedAt: nowIso,
    },
  ];

  const missedDemands: MissedDemand[] = [
    { id: deterministicId('MISS', 1), rawName: 'Sunfeast Dark Fantasy', at: istDateAtHour(referenceDate, 5, 18, 10) },
    { id: deterministicId('MISS', 2), rawName: 'Sunfeast Dark Fantasy', at: istDateAtHour(referenceDate, 3, 19, 20) },
    { id: deterministicId('MISS', 3), rawName: 'Sunfeast Dark Fantasy', at: istDateAtHour(referenceDate, 1, 17, 45) },
    { id: deterministicId('MISS', 4), rawName: 'Oats', at: istDateAtHour(referenceDate, 4, 9, 15) },
    { id: deterministicId('MISS', 5), rawName: 'Oats', at: istDateAtHour(referenceDate, 2, 8, 40) },
  ];

  const licenseReminders: LicenseReminder[] = [
    {
      id: deterministicId('LICR', 1),
      type: 'FSSAI',
      dueDate: daysFromNowDateStr(referenceDate, 20),
      remindDaysBefore: [30, 7, 1],
      updatedAt: nowIso,
    },
  ];

  const ledgerEntries: LedgerEntry[] = [];
  const stockMovements: StockMovement[] = [];
  const soldQtyByItemId = new Map<string, number>();

  let ledIdx = 1;
  let movIdx = 1;

  function addEntry(partial: Omit<LedgerEntry, 'id' | 'groupId' | 'enteredBy'> & { enteredBy?: string }): string {
    const id = deterministicId('LED', ledIdx++);
    const groupId = deterministicId('GRP', ledIdx);
    const entry: LedgerEntry = {
      id,
      groupId,
      enteredBy: partial.enteredBy ?? ownerProfileId,
      ...partial,
    };
    ledgerEntries.push(entry);

    if (entry.lines && (entry.type === 'SALE' || entry.type === 'CREDIT_GIVEN')) {
      for (const l of entry.lines) {
        const prev = soldQtyByItemId.get(l.itemId) ?? 0;
        soldQtyByItemId.set(l.itemId, prev + l.qty);
        stockMovements.push({
          id: deterministicId('MOV', movIdx++),
          itemId: l.itemId,
          qtyDelta: -l.qty,
          reason: 'SALE',
          refId: id,
          at: entry.at,
        });
      }
    }
    return id;
  }

  function exactDaysAgoIso(days: number): string {
    return new Date(referenceDate.getTime() - days * DAY_MS - 3 * HOUR_MS).toISOString();
  }

  // Helper to seed historical credit + payment cycles so trust score & entry counts match Section 14.1
  function seedCustomerCreditHistory(
    custName: string,
    cycles: { creditDaysAgo: number; repayDelayDays: number | null; amountPaise: number }[],
    extraCashSales: number
  ) {
    const cust = custByName.get(custName)!;
    const cycleItems = [chawal, cheeni, atta, toorDal, tel, namak];
    cycles.forEach((c, idx) => {
      const creditAt = exactDaysAgoIso(c.creditDaysAgo);
      const item = cycleItems[idx % cycleItems.length];
      addEntry({
        type: 'CREDIT_GIVEN',
        amountPaise: c.amountPaise,
        mode: 'credit',
        customerId: cust.id,
        lines: [{ itemId: item.id, qty: 1, unit: item.unit, linePaise: c.amountPaise }],
        note: `${custName} udhaar`,
        at: creditAt,
      });

      if (c.repayDelayDays !== null) {
        const payDaysAgo = Math.max(0, c.creditDaysAgo - c.repayDelayDays);
        addEntry({
          type: 'PAYMENT_RECEIVED',
          amountPaise: c.amountPaise,
          mode: idx % 3 === 0 ? 'upi' : 'cash',
          upiVerified: true,
          customerId: cust.id,
          note: `${custName} payment`,
          at: exactDaysAgoIso(payDaysAgo),
        });
      }
    });

    for (let s = 0; s < extraCashSales; s++) {
      const it = cycleItems[(s + 2) % cycleItems.length];
      const daysAgo = 4 + ((s * 3) % 38);
      const qty = 1;
      const amt = it.sellingPaise ?? 5000;
      addEntry({
        type: 'SALE',
        amountPaise: amt,
        mode: s % 2 === 0 ? 'cash' : 'upi',
        upiVerified: true,
        customerId: cust.id,
        lines: [{ itemId: it.id, qty, unit: it.unit, linePaise: amt }],
        at: istDateAtHour(referenceDate, daysAgo, 9 + (s % 10), (s * 7) % 60),
      });
    }
  }

  // 1. Sharma ji: Rs 500, 12 days unpaid -> Amber (avg repay 10d -> -15, 100% overdue -> -40 = 45)
  seedCustomerCreditHistory(
    'Sharma ji',
    [
      { creditDaysAgo: 44, repayDelayDays: 10, amountPaise: 30000 },
      { creditDaysAgo: 38, repayDelayDays: 9, amountPaise: 25000 },
      { creditDaysAgo: 32, repayDelayDays: 11, amountPaise: 40000 },
      { creditDaysAgo: 26, repayDelayDays: 10, amountPaise: 35000 },
      { creditDaysAgo: 12, repayDelayDays: null, amountPaise: 50000 },
    ],
    6
  );

  // 2. Verma ji: Rs 150, 3 days unpaid -> Green (avg repay 4d -> -6, 0% overdue = 94)
  seedCustomerCreditHistory(
    'Verma ji',
    [
      { creditDaysAgo: 40, repayDelayDays: 4, amountPaise: 20000 },
      { creditDaysAgo: 32, repayDelayDays: 3, amountPaise: 18000 },
      { creditDaysAgo: 24, repayDelayDays: 5, amountPaise: 22000 },
      { creditDaysAgo: 16, repayDelayDays: 4, amountPaise: 15000 },
      { creditDaysAgo: 3, repayDelayDays: null, amountPaise: 15000 },
    ],
    5
  );

  // 3. Gupta ji: Rs 300, 25 days unpaid -> Red (slow repay ~20d, <50% within 14d -> -30 - 40 - 20 = 10)
  seedCustomerCreditHistory(
    'Gupta ji',
    [
      { creditDaysAgo: 45, repayDelayDays: 20, amountPaise: 40000 },
      { creditDaysAgo: 42, repayDelayDays: 18, amountPaise: 35000 },
      { creditDaysAgo: 39, repayDelayDays: 22, amountPaise: 25000 },
      { creditDaysAgo: 25, repayDelayDays: null, amountPaise: 30000 },
    ],
    5
  );

  // 4. Mrs. Iyer: Rs 0, none -> Green
  seedCustomerCreditHistory(
    'Mrs. Iyer',
    [
      { creditDaysAgo: 41, repayDelayDays: 2, amountPaise: 22000 },
      { creditDaysAgo: 30, repayDelayDays: 3, amountPaise: 19000 },
      { creditDaysAgo: 20, repayDelayDays: 2, amountPaise: 24000 },
      { creditDaysAgo: 10, repayDelayDays: 3, amountPaise: 15000 },
    ],
    6
  );

  // 5. Patil kaka: Rs 800, 18 days unpaid -> Red (slow repay ~18d, <50% within 14d)
  seedCustomerCreditHistory(
    'Patil kaka',
    [
      { creditDaysAgo: 45, repayDelayDays: 18, amountPaise: 50000 },
      { creditDaysAgo: 40, repayDelayDays: 19, amountPaise: 45000 },
      { creditDaysAgo: 35, repayDelayDays: 17, amountPaise: 30000 },
      { creditDaysAgo: 18, repayDelayDays: null, amountPaise: 80000 },
    ],
    5
  );

  // 6. Khan bhai: Rs 250, 9 days unpaid -> Amber (avg repay 9d -> -13.5, 100% overdue -> -40 = 47)
  seedCustomerCreditHistory(
    'Khan bhai',
    [
      { creditDaysAgo: 40, repayDelayDays: 8, amountPaise: 20000 },
      { creditDaysAgo: 31, repayDelayDays: 10, amountPaise: 28000 },
      { creditDaysAgo: 22, repayDelayDays: 9, amountPaise: 18000 },
      { creditDaysAgo: 9, repayDelayDays: null, amountPaise: 25000 },
    ],
    5
  );

  // 7. Anita didi: Rs 0, none -> Green
  seedCustomerCreditHistory(
    'Anita didi',
    [
      { creditDaysAgo: 38, repayDelayDays: 3, amountPaise: 15000 },
      { creditDaysAgo: 27, repayDelayDays: 4, amountPaise: 18000 },
      { creditDaysAgo: 15, repayDelayDays: 2, amountPaise: 12000 },
    ],
    6
  );

  // 8. Gowda anna: Rs 400, 6 days unpaid -> Green (avg repay 5d, <7d unpaid -> 92)
  seedCustomerCreditHistory(
    'Gowda anna',
    [
      { creditDaysAgo: 40, repayDelayDays: 5, amountPaise: 30000 },
      { creditDaysAgo: 30, repayDelayDays: 4, amountPaise: 25000 },
      { creditDaysAgo: 20, repayDelayDays: 6, amountPaise: 32000 },
      { creditDaysAgo: 6, repayDelayDays: null, amountPaise: 40000 },
    ],
    5
  );

  // Supplier payable to Ramesh Traders: Rs. 2,000 credit purchase (14.3)
  addEntry({
    type: 'SUPPLIER_PURCHASE',
    amountPaise: 200000,
    mode: 'credit',
    supplierId: rameshId,
    note: 'Ramesh Traders wholesale stock',
    at: istDateAtHour(referenceDate, 14, 11, 0),
  });

  // Raju Rs. 500 advance 5 days ago (14)
  addEntry({
    type: 'HELPER_ADVANCE',
    amountPaise: 50000,
    mode: 'cash',
    helperId: rajuHelperId,
    note: 'Raju advance',
    at: fiveDaysAgoIso,
  });

  // Monthly / weekly shop expenses (14.4)
  addEntry({
    type: 'EXPENSE',
    amountPaise: 800000,
    mode: 'upi',
    category: 'rent',
    upiVerified: true,
    note: 'Monthly shop rent',
    at: istDateAtHour(referenceDate, 10, 10, 0),
  });
  addEntry({
    type: 'EXPENSE',
    amountPaise: 180000,
    mode: 'upi',
    category: 'electricity',
    upiVerified: true,
    note: 'Bijli bill',
    at: istDateAtHour(referenceDate, 8, 12, 0),
  });
  addEntry({
    type: 'EXPENSE',
    amountPaise: 600000,
    mode: 'cash',
    category: 'salary',
    note: 'Helper salary',
    at: istDateAtHour(referenceDate, 15, 19, 0),
  });
  for (let w = 1; w <= 6; w++) {
    addEntry({
      type: 'EXPENSE',
      amountPaise: 30000,
      mode: 'cash',
      category: 'transport',
      note: 'Weekly transport',
      at: istDateAtHour(referenceDate, w * 7, 17, 0),
    });
  }

  // Active sale items (exclude dead stock items so Dabur Amla has 35+ days no sale & Mango pickle 40+ days)
  const activeSaleItems = items.filter(
    (it) =>
      it.name !== 'Dabur Amla hair oil' && it.name !== 'Mango pickle jar'
  );
  const knownCostItems = activeSaleItems.filter((it) => it.costPaise !== undefined);
  const missingCostItems = [haldi, agarbatti];

  // Dead stock old sales (36 and 41 days ago)
  const dabur = itemByName.get('Dabur Amla hair oil')!;
  const mango = itemByName.get('Mango pickle jar')!;
  addEntry({
    type: 'SALE',
    amountPaise: dabur.sellingPaise!,
    mode: 'cash',
    lines: [{ itemId: dabur.id, qty: 1, unit: dabur.unit, linePaise: dabur.sellingPaise! }],
    at: istDateAtHour(referenceDate, 36, 11, 0),
  });
  addEntry({
    type: 'SALE',
    amountPaise: mango.sellingPaise!,
    mode: 'cash',
    lines: [{ itemId: mango.id, qty: 1, unit: mango.unit, linePaise: mango.sellingPaise! }],
    at: istDateAtHour(referenceDate, 41, 16, 0),
  });

  // 45 days of daily sales (25-45/day, 60% cash / 40% UPI, weighted 8-10 AM & 6-8 PM, +20% weekends)
  // Today (daysAgo === 0) gets 9 sales so Home screen is populated without overloading
  const peakHoursPool = [8, 8, 9, 9, 10, 11, 13, 16, 18, 18, 19, 19, 20, 20];
  for (let daysAgo = 44; daysAgo >= 0; daysAgo--) {
    const dayDate = new Date(referenceDate.getTime() - daysAgo * DAY_MS);
    const dow = dayDate.getDay();
    const isWeekend = dow === 0 || dow === 6;

    let count =
      daysAgo === 0
        ? 9
        : Math.round((25 + Math.floor(rng() * 14)) * (isWeekend ? 1.2 : 1));
    if (daysAgo > 0) {
      count = Math.min(45, Math.max(25, count));
    }

    for (let j = 0; j < count; j++) {
      let entryIso: string;
      if (daysAgo === 0) {
        // Keep today's seeded sales strictly in the past relative to referenceDate, on the same
        // IST day, and inside shop hours (from 07:00 IST) so the demo never shows 2 AM sales.
        // Before 07:30 IST the shop has barely opened, so squeeze them into the last hour.
        const istOffsetMs = 5.5 * HOUR_MS;
        const refIst = new Date(referenceDate.getTime() + istOffsetMs);
        const istDayMs = (h: number, min = 0) =>
          Date.UTC(refIst.getUTCFullYear(), refIst.getUTCMonth(), refIst.getUTCDate(), h, min, 0, 0) -
          istOffsetMs;
        const shopOpenMs = istDayMs(7, 0);
        const startOfIstDayMs =
          referenceDate.getTime() - shopOpenMs >= 30 * 60000
            ? shopOpenMs
            : Math.max(istDayMs(0, 1), referenceDate.getTime() - HOUR_MS);
        const spanMs = Math.max(60000, referenceDate.getTime() - startOfIstDayMs - 60000);
        const offsetMs = Math.floor((spanMs * (j + 1)) / (count + 1));
        entryIso = new Date(startOfIstDayMs + offsetMs).toISOString();
      } else {
        const hour = peakHoursPool[Math.floor(rng() * peakHoursPool.length)];
        const minute = Math.floor(rng() * 60);
        entryIso = istDateAtHour(referenceDate, daysAgo, hour, minute);
      }
      const isUpi = (daysAgo === 0 && j === count - 1) ? true : rng() > 0.6;
      const useMissingCost = rng() < 0.14; // ~14% without cost => ~86% known cost
      const pool = useMissingCost ? missingCostItems : knownCostItems;
      const lineCount = rng() < 0.35 ? 2 : 1;

      const lines: LedgerLine[] = [];
      let totalPaise = 0;
      for (let k = 0; k < lineCount; k++) {
        const picked = pool[Math.floor(rng() * pool.length)];
        const qty = picked.unit === 'kg' ? (rng() < 0.5 ? 1 : 2) : 1;
        const unitPrice = picked.sellingPaise ?? 3000;
        const linePaise = Math.round(unitPrice * qty);
        lines.push({
          itemId: picked.id,
          qty,
          unit: picked.unit,
          linePaise,
        });
        totalPaise += linePaise;
      }

      addEntry({
        type: 'SALE',
        amountPaise: totalPaise,
        mode: isUpi ? 'upi' : 'cash',
        upiVerified: isUpi ? (daysAgo === 0 && j === count - 1 ? false : true) : undefined,
        lines,
        at: entryIso,
      });
    }
  }

  // Opening stock movements so current stock equals exact Section 14.2 numbers
  for (const item of items) {
    const target = targetStockByItemId.get(item.id) ?? 10;
    const sold = soldQtyByItemId.get(item.id) ?? 0;
    stockMovements.push({
      id: deterministicId('MOV', movIdx++),
      itemId: item.id,
      qtyDelta: target + sold,
      reason: 'OPENING',
      at: istDateAtHour(referenceDate, 45, 7, 0),
    });
  }

  // 3 Sample incoming voice notes (14.5)
  const customerOrders: CustomerOrder[] = [
    {
      id: deterministicId('CORD', 1),
      customerId: custByName.get('Gupta ji')!.id,
      customerNameRaw: 'Gupta ji',
      source: 'sample',
      transcript: 'Bhaiya, 2 kilo chawal, ek Surf Excel aur 1 litre tel bhej do.',
      lines: [
        { itemId: chawal.id, rawName: 'Chawal', qty: 2, unit: 'kg', pricePaise: 11000, status: 'matched' },
        { itemId: itemByName.get('Surf Excel')!.id, rawName: 'Surf Excel', qty: 1, unit: 'packet', pricePaise: 11000, status: 'matched' },
        { itemId: tel.id, rawName: 'Tel', qty: 1, unit: 'l', pricePaise: 14500, status: 'matched' },
      ],
      deliveryRequired: true,
      deliveryChargePaise: 0,
      totalPaise: 36500,
      paymentMode: 'pending',
      status: 'NEW',
      statusHistory: [{ status: 'NEW', at: istDateAtHour(referenceDate, 0, 9, 15), by: ownerProfileId }],
      createdAt: istDateAtHour(referenceDate, 0, 9, 15),
      updatedAt: nowIso,
    },
    {
      id: deterministicId('CORD', 2),
      customerId: custByName.get('Mrs. Iyer')!.id,
      customerNameRaw: 'Mrs. Iyer',
      source: 'sample',
      transcript: 'அண்ணா, 2 கிலோ அரிசி, ஒரு பாக்கெட் உப்பு, 1 லிட்டர் எண்ணெய் அனுப்புங்க.',
      lines: [
        { itemId: chawal.id, rawName: 'Chawal', qty: 2, unit: 'kg', pricePaise: 11000, status: 'matched' },
        { itemId: namak.id, rawName: 'Namak', qty: 1, unit: 'packet', pricePaise: 2500, status: 'matched' },
        { itemId: tel.id, rawName: 'Tel', qty: 1, unit: 'l', pricePaise: 14500, status: 'matched' },
      ],
      deliveryRequired: true,
      deliveryChargePaise: 0,
      totalPaise: 28000,
      paymentMode: 'pending',
      status: 'NEW',
      statusHistory: [{ status: 'NEW', at: istDateAtHour(referenceDate, 0, 9, 30), by: ownerProfileId }],
      createdAt: istDateAtHour(referenceDate, 0, 9, 30),
      updatedAt: nowIso,
    },
    {
      id: deterministicId('CORD', 3),
      customerId: custByName.get('Patil kaka')!.id,
      customerNameRaw: 'Patil kaka',
      source: 'sample',
      transcript: 'दादा, २ किलो साखर, एक चहा पुडा आणि अर्धा लिटर दूध पाठवा.',
      lines: [
        { itemId: cheeni.id, rawName: 'Cheeni', qty: 2, unit: 'kg', pricePaise: 9000, status: 'matched' },
        { itemId: itemByName.get('Chai patti')!.id, rawName: 'Chai patti', qty: 1, unit: 'packet', pricePaise: 12500, status: 'matched' },
        { itemId: itemByName.get('Doodh')!.id, rawName: 'Doodh', qty: 0.5, unit: 'l', pricePaise: 1400, status: 'matched' },
      ],
      deliveryRequired: true,
      deliveryChargePaise: 0,
      totalPaise: 22900,
      paymentMode: 'pending',
      status: 'NEW',
      statusHistory: [{ status: 'NEW', at: istDateAtHour(referenceDate, 0, 9, 45), by: ownerProfileId }],
      createdAt: istDateAtHour(referenceDate, 0, 9, 45),
      updatedAt: nowIso,
    },
  ];

  return {
    shop,
    profiles,
    helpers,
    helperEvents,
    customers,
    suppliers,
    items,
    supplierQuotes,
    schemes,
    supplierOrders,
    stockBatches,
    missedDemands,
    licenseReminders,
    ledgerEntries,
    stockMovements,
    customerOrders,
  };
}

export async function clearAllDatabaseData(db: BolMunimDB): Promise<void> {
  await db.transaction(
    'rw',
    [
      db.shops,
      db.profiles,
      db.helpers,
      db.helperEvents,
      db.customers,
      db.suppliers,
      db.items,
      db.supplierQuotes,
      db.schemes,
      db.supplierOrders,
      db.stockBatches,
      db.missedDemands,
      db.licenseReminders,
      db.ledgerEntries,
      db.stockMovements,
      db.customerOrders,
      db.reminders,
      db.dayCloses,
      db.voiceLogs,
      db.pendingVoices,
      db.syncOutbox,
      db.appMeta,
    ],
    async () => {
      await Promise.all([
        db.shops.clear(),
        db.profiles.clear(),
        db.helpers.clear(),
        db.helperEvents.clear(),
        db.customers.clear(),
        db.suppliers.clear(),
        db.items.clear(),
        db.supplierQuotes.clear(),
        db.schemes.clear(),
        db.supplierOrders.clear(),
        db.stockBatches.clear(),
        db.missedDemands.clear(),
        db.licenseReminders.clear(),
        db.ledgerEntries.clear(),
        db.stockMovements.clear(),
        db.customerOrders.clear(),
        db.reminders.clear(),
        db.dayCloses.clear(),
        db.voiceLogs.clear(),
        db.pendingVoices.clear(),
        db.syncOutbox.clear(),
        db.appMeta.clear(),
      ]);
    }
  );
}

export async function seedDatabase(
  db: BolMunimDB,
  referenceDate = new Date(),
  options?: { language?: Shop['language'] }
): Promise<SeedDataset> {
  const data = generateSeedDataset(referenceDate);
  if (options?.language) {
    data.shop.language = options.language;
  }

  await clearAllDatabaseData(db);

  await db.transaction(
    'rw',
    [
      db.shops,
      db.profiles,
      db.helpers,
      db.helperEvents,
      db.customers,
      db.suppliers,
      db.items,
      db.supplierQuotes,
      db.schemes,
      db.supplierOrders,
      db.stockBatches,
      db.missedDemands,
      db.licenseReminders,
      db.ledgerEntries,
      db.stockMovements,
      db.customerOrders,
      db.appMeta,
    ],
    async () => {
      await db.shops.put(data.shop);
      await db.profiles.bulkPut(data.profiles);
      await db.helpers.bulkPut(data.helpers);
      await db.helperEvents.bulkPut(data.helperEvents);
      await db.customers.bulkPut(data.customers);
      await db.suppliers.bulkPut(data.suppliers);
      await db.items.bulkPut(data.items);
      await db.supplierQuotes.bulkPut(data.supplierQuotes);
      await db.schemes.bulkPut(data.schemes);
      await db.supplierOrders.bulkPut(data.supplierOrders);
      await db.stockBatches.bulkPut(data.stockBatches);
      await db.missedDemands.bulkPut(data.missedDemands);
      await db.licenseReminders.bulkPut(data.licenseReminders);
      await db.ledgerEntries.bulkPut(data.ledgerEntries);
      await db.stockMovements.bulkPut(data.stockMovements);
      await db.customerOrders.bulkPut(data.customerOrders);
      await db.appMeta.bulkPut([
        { key: 'onboardingDone', value: true },
        { key: 'activeProfileId', value: data.profiles[0].id },
        { key: 'seededAt', value: referenceDate.toISOString() },
      ]);
    }
  );

  return data;
}
