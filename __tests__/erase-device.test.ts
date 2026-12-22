import { sampleData } from '../src/domain/sample';
import { AUTOBACKUP_PASSPHRASE_KEY, BACKUP_STATUS_STORE_KEY } from '../src/services/autoBackup';
import { eraseDeviceData } from '../src/services/eraseDevice';
import { GOOGLE_ACCESS_TOKEN_KEY, GOOGLE_REFRESH_TOKEN_KEY, getStoredTokens, saveTokens } from '../src/services/googleAuth';
import { createPreRestoreSnapshot, getPreRestoreSnapshot } from '../src/services/restoreRollback';
import type { Vault } from '../src/services/vault';
import { createFileBackedStore, MemoryBlobStore } from '../src/storage/fileBackedStore';
import { DATA_KEY, receiptKey, Repository } from '../src/storage/repository';
import { MemoryStore } from '../src/storage/store';

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(),
  setItem: jest.fn(),
  removeItem: jest.fn(),
  getAllKeys: jest.fn(() => Promise.resolve([])),
}));

class MemoryVault implements Vault {
  items = new Map<string, string>();
  async isAvailable() { return true; }
  async get(key: string) { return this.items.get(key) ?? null; }
  async set(key: string, value: string) { this.items.set(key, value); }
  async remove(key: string) { this.items.delete(key); }
}

const PERMISSION_FLAG = 'aio.reminders.permission-asked';
const tokens = { accessToken: 'access-1', refreshToken: 'refresh-1', expiresAt: Date.now() + 3_600_000, scope: 'drive.file', tokenType: 'Bearer' };

async function deviceWithEverything() {
  const kv = new MemoryStore();
  const blobs = new MemoryBlobStore();
  const store = createFileBackedStore(kv, blobs, 1024);
  const vault = new MemoryVault();
  const data = sampleData('2026-12-11');

  await new Repository(store).save(data);
  await createPreRestoreSnapshot(data, store, vault);
  await createPreRestoreSnapshot(data, store, vault, undefined, 'pre-undo');
  await saveTokens(tokens, vault);
  await vault.set(AUTOBACKUP_PASSPHRASE_KEY, 'auto-backup-passphrase');
  await store.setItem(BACKUP_STATUS_STORE_KEY, JSON.stringify({ enabled: true }));
  await store.setItem('aio.data.staging', 'x'.repeat(2048));
  await store.setItem(PERMISSION_FLAG, '2026-12-10T10:00:00.000Z');
  await store.setItem('other-library.setting', 'keep');
  return { kv, blobs, store, vault, data };
}

describe('Delete all my data', () => {
  it('leaves nothing of the person behind: snapshots, Drive sign-in, auto-backup passphrase, receipt files', async () => {
    const { kv, blobs, store, vault } = await deviceWithEverything();
    expect(await getPreRestoreSnapshot(store, vault)).not.toBeNull();
    expect(blobs.m.size).toBeGreaterThan(0);
    const revoked: string[] = [];
    const fetchFn = async (_url: string, init?: RequestInit) => {
      revoked.push(new URLSearchParams(String(init?.body)).get('token') ?? '');
      return new Response('', { status: 200 });
    };

    await new Repository(store).clear();
    await eraseDeviceData({ store, vault, fetchFn });

    expect(await kv.getAllKeys()).toEqual(expect.arrayContaining([PERMISSION_FLAG, 'other-library.setting']));
    expect((await kv.getAllKeys()).filter((k) => k.startsWith('aio.') && k !== PERMISSION_FLAG)).toEqual([]);
    expect(vault.items.size).toBe(0);
    expect(blobs.m.size).toBe(0);
    expect(await getPreRestoreSnapshot(store, vault)).toBeNull();
    expect(revoked).toEqual(['refresh-1']);
  });

  it('removes a snapshot the index lost track of, with its key', async () => {
    const { store, vault } = await deviceWithEverything();
    await store.setItem('aio.restore.snapshot.lost-1', 'ciphertext');
    await vault.set('aio.restore.snapshot_key.lost-1', 'key');

    await eraseDeviceData({ store, vault, fetchFn: async () => new Response('', { status: 200 }) });

    expect(await store.getItem('aio.restore.snapshot.lost-1')).toBeNull();
    expect(await vault.get('aio.restore.snapshot_key.lost-1')).toBeNull();
  });

  it('still signs out on this device when Google cannot be reached', async () => {
    const { store, vault } = await deviceWithEverything();
    await eraseDeviceData({ store, vault, fetchFn: async () => { throw new TypeError('Network request failed'); } });
    expect(await getStoredTokens(vault)).toBeNull();
    expect(await vault.get(GOOGLE_REFRESH_TOKEN_KEY)).toBeNull();
  });

  it('does not wait more than a few seconds for a revoke that never answers', async () => {
    jest.useFakeTimers();
    try {
      const { store, vault } = await deviceWithEverything();
      let done = false;
      const erase = eraseDeviceData({ store, vault, fetchFn: () => new Promise<Response>(() => {}) }).then(() => { done = true; });
      await jest.advanceTimersByTimeAsync(4000);
      expect(done).toBe(false);
      await jest.advanceTimersByTimeAsync(1500);
      await erase;
      expect(done).toBe(true);
      expect(await vault.get(GOOGLE_ACCESS_TOKEN_KEY)).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it('reports what could not be removed and still removes the rest', async () => {
    const { kv, store, vault } = await deviceWithEverything();
    const stuck = receiptKey('stuck');
    await store.setItem(stuck, 'x');
    const failing = {
      ...store,
      removeItem: async (key: string) => {
        if (key === stuck) throw new Error('disk error');
        return store.removeItem(key);
      },
      getAllKeys: () => store.getAllKeys!(),
      cleanupOrphanBlobs: store.cleanupOrphanBlobs,
    };

    await expect(eraseDeviceData({ store: failing, vault, fetchFn: async () => new Response('', { status: 200 }) }))
      .rejects.toThrow(`Some data could not be erased: ${stuck}`);
    expect(await kv.getItem(DATA_KEY)).toBeNull();
    expect(await kv.getItem(stuck)).toBe('x');
    expect(vault.items.size).toBe(0);
  });

  it('clears the copies that exports left on the phone', async () => {
    const { store, vault } = await deviceWithEverything();
    const clearCache = jest.fn(() => true);
    await eraseDeviceData({ store, vault, clearCache, fetchFn: async () => new Response('', { status: 200 }) });
    expect(clearCache).toHaveBeenCalledTimes(1);
  });

  it('reports exported copies that could not be removed, after erasing the rest', async () => {
    const { kv, store, vault } = await deviceWithEverything();
    await expect(eraseDeviceData({ store, vault, clearCache: () => false, fetchFn: async () => new Response('', { status: 200 }) }))
      .rejects.toThrow('exported files');
    expect(await kv.getItem(DATA_KEY)).toBeNull();
  });
});
