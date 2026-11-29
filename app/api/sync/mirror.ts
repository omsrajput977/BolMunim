/**
 * In-process backup store used when Supabase is not configured (local demo).
 * Records are partitioned by vault id (sha256 of the device's backup code), so
 * one shop can never read another shop's rows. Data is lost on restart; this
 * is a development fallback, not durable storage.
 */
export interface SyncMirrorRecord {
  id: string;
  table: string;
  op: 'put' | 'delete';
  payload: unknown;
  syncedAt: string;
}

const MAX_VAULTS = 1_000;
const MAX_RECORDS_PER_VAULT = 100_000;

const store = globalThis as unknown as {
  __bolmunimVaults?: Map<string, Map<string, SyncMirrorRecord>>;
};

function vaults(): Map<string, Map<string, SyncMirrorRecord>> {
  if (!store.__bolmunimVaults) store.__bolmunimVaults = new Map();
  return store.__bolmunimVaults;
}

/** Returns the vault's record map, or null if the store is at capacity. */
export function getVaultMirror(vaultId: string): Map<string, SyncMirrorRecord> | null {
  const all = vaults();
  let vault = all.get(vaultId);
  if (!vault) {
    if (all.size >= MAX_VAULTS) return null;
    vault = new Map();
    all.set(vaultId, vault);
  }
  return vault.size >= MAX_RECORDS_PER_VAULT ? null : vault;
}

export function readVaultMirror(vaultId: string): SyncMirrorRecord[] {
  return Array.from(vaults().get(vaultId)?.values() ?? []);
}
