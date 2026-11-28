import Dexie, { type Table } from 'dexie';
import type {
  AppMeta,
  Customer,
  CustomerOrder,
  DayClose,
  Helper,
  HelperEvent,
  Item,
  LedgerEntry,
  LicenseReminder,
  MissedDemand,
  PendingVoice,
  Profile,
  Reminder,
  Scheme,
  Shop,
  StockBatch,
  StockMovement,
  Supplier,
  SupplierOrder,
  SupplierQuote,
  SyncOutbox,
  VoiceLog,
} from './types';

export class BolMunimDB extends Dexie {
  shops!: Table<Shop, string>;
  profiles!: Table<Profile, string>;
  customers!: Table<Customer, string>;
  items!: Table<Item, string>;
  ledgerEntries!: Table<LedgerEntry, string>;
  stockMovements!: Table<StockMovement, string>;
  stockBatches!: Table<StockBatch, string>;
  missedDemands!: Table<MissedDemand, string>;
  suppliers!: Table<Supplier, string>;
  supplierQuotes!: Table<SupplierQuote, string>;
  schemes!: Table<Scheme, string>;
  supplierOrders!: Table<SupplierOrder, string>;
  customerOrders!: Table<CustomerOrder, string>;
  reminders!: Table<Reminder, string>;
  dayCloses!: Table<DayClose, string>;
  licenseReminders!: Table<LicenseReminder, string>;
  helpers!: Table<Helper, string>;
  helperEvents!: Table<HelperEvent, string>;
  voiceLogs!: Table<VoiceLog, string>;
  pendingVoices!: Table<PendingVoice, string>;
  syncOutbox!: Table<SyncOutbox, string>;
  appMeta!: Table<AppMeta, string>;

  constructor(name = 'bolmunim-db') {
    super(name);
    this.version(1).stores({
      shops: 'id, slug',
      profiles: 'id, role',
      customers: 'id, name, archived, language',
      items: 'id, name, category, preferredSupplierId',
      ledgerEntries: 'id, groupId, type, customerId, supplierId, helperId, at, reversalOf, reversedBy',
      stockMovements: 'id, itemId, reason, refId, at',
      stockBatches: 'id, itemId, expiryDate, receivedAt',
      missedDemands: 'id, rawName, itemId, customerId, at',
      suppliers: 'id, name',
      supplierQuotes: 'id, supplierId, itemId, quotedAt',
      schemes: 'id, supplierId, itemId, validTill',
      supplierOrders: 'id, supplierId, status, createdAt',
      customerOrders: 'id, customerId, source, status, createdAt, assignedHelperId',
      reminders: 'id, customerId, status, createdAt',
      dayCloses: 'id, date, closedAt',
      licenseReminders: 'id, type, dueDate',
      helpers: 'id, name, active',
      helperEvents: 'id, helperId, type, date',
      voiceLogs: 'id, at, outcome, source',
      pendingVoices: 'id, status, createdAt',
      syncOutbox: 'id, table, createdAt',
      appMeta: 'key',
    });
  }
}

let singletonDb: BolMunimDB | null = null;

export function getDb(): BolMunimDB {
  if (!singletonDb) {
    singletonDb = new BolMunimDB();
  }
  return singletonDb;
}
