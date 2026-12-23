import { KeyValueStore } from '../storage/store';
import { asyncStorageStore } from '../storage/asyncStorageStore';
import { AUTOBACKUP_KEY_KEY, AUTOBACKUP_PASSPHRASE_KEY } from './autoBackup';
import { browserBackupKey, type BrowserBackupKey } from './browserBackupKey';
import { clearCachedFiles } from './files';
import { clearTokens, signOutGoogle, type FetchFunction } from './googleAuth';
import { clearPreRestoreSnapshot, snapshotVaultKey } from './restoreRollback';
import { Vault, secureVault } from './vault';

const APP_KEY_PREFIX = 'aio.';
const SNAPSHOT_STORE_PREFIX = 'aio.restore.snapshot.';
// A device setting, not the person's data: Android remembers the permission either way.
const KEEP_KEYS = new Set(['aio.reminders.permission-asked']);
const REVOKE_WAIT_MS = 5000;

type ErasableStore = KeyValueStore & { cleanupOrphanBlobs?(now?: number): Promise<number> };

export interface EraseDeps {
  store?: ErasableStore;
  vault?: Vault;
  fetchFn?: FetchFunction;
  browserKey?: BrowserBackupKey | null;
  clearCache?: () => boolean;
  now?: number;
}

/**
 * Removes what "Delete all my data" has to remove besides the main document: undo snapshots and
 * their keys, Drive sign-in, the auto-backup passphrase and status, leftover receipt files, and
 * the copies that exports and shared receipts left in the cache.
 * Backups already in the person's Google Drive are theirs and stay there.
 */
export async function eraseDeviceData(deps: EraseDeps = {}): Promise<void> {
  const store = deps.store ?? asyncStorageStore;
  const vault = deps.vault ?? secureVault;
  const failed: string[] = [];

  await clearPreRestoreSnapshot(store, vault);

  // Signing out tells Google to forget the token; offline, the local copy is still removed.
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    signOutGoogle(vault, deps.fetchFn).catch(() => undefined),
    new Promise((resolve) => { timer = setTimeout(resolve, REVOKE_WAIT_MS); }),
  ]);
  clearTimeout(timer);
  await clearTokens(vault);

  try {
    await vault.remove(AUTOBACKUP_PASSPHRASE_KEY);
    await vault.remove(AUTOBACKUP_KEY_KEY);
    await (deps.browserKey ?? browserBackupKey)?.forget();
  } catch {
    failed.push('auto-backup passphrase');
  }

  const keys = store.getAllKeys ? await store.getAllKeys() : [];
  for (const key of keys) {
    if (!key.startsWith(APP_KEY_PREFIX) || KEEP_KEYS.has(key)) continue;
    if (key.startsWith(SNAPSHOT_STORE_PREFIX)) {
      await vault.remove(snapshotVaultKey(key.slice(SNAPSHOT_STORE_PREFIX.length))).catch(() => {});
    }
    try {
      await store.removeItem(key);
    } catch {
      failed.push(key);
    }
  }

  // Every file is unreferenced now, so none needs the usual hour of grace.
  await store.cleanupOrphanBlobs?.((deps.now ?? Date.now()) + 2 * 60 * 60 * 1000);

  try {
    if (!(deps.clearCache ?? clearCachedFiles)()) failed.push('exported files');
  } catch {
    failed.push('exported files');
  }

  if (failed.length) throw new Error(`Some data could not be erased: ${failed.join(', ')}. Try again.`);
}
