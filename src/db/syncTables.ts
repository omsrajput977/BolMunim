/**
 * Tables that cloud backup may push and restore. Anything else (the outbox
 * itself, queued audio blobs, device-local meta such as the backup code) never
 * leaves the phone, and a pulled change for any other name is ignored.
 */
export const SYNC_TABLES = [
  'shops',
  'profiles',
  'customers',
  'items',
  'ledgerEntries',
  'stockMovements',
  'stockBatches',
  'missedDemands',
  'suppliers',
  'supplierQuotes',
  'schemes',
  'supplierOrders',
  'customerOrders',
  'reminders',
  'dayCloses',
  'licenseReminders',
  'helpers',
  'helperEvents',
  'voiceLogs',
] as const;

export type SyncTable = (typeof SYNC_TABLES)[number];

export function isSyncTable(name: string): name is SyncTable {
  return (SYNC_TABLES as readonly string[]).includes(name);
}

/** Header that carries the device's secret backup code to /api/sync/*. */
export const VAULT_HEADER = 'x-bolmunim-vault';

/** Header that carries the shop's private inbox key to GET /api/inbox/[slug]. */
export const INBOX_KEY_HEADER = 'x-bolmunim-inbox-key';
