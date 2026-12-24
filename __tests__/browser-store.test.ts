import { emptyData, type AppData } from '../src/domain/types';
import { sampleData } from '../src/domain/sample';
import { eraseDeviceData } from '../src/services/eraseDevice';
import { createBrowserStore, type CopyStore } from '../src/storage/browserStore';
import { createFileBackedStore, MemoryBlobStore, type BlobStore } from '../src/storage/fileBackedStore';
import { DATA_KEY, isPersonalData, receiptKey, Repository } from '../src/storage/repository';

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(), setItem: jest.fn(), removeItem: jest.fn(), getAllKeys: jest.fn(() => Promise.resolve([])),
}));

/** localStorage as Chrome keeps it: a crash brings back what was last written to the disk. */
class LocalStorage {
  now = new Map<string, string>();
  disk = new Map<string, string>();
  full = false;
  getItem = async (k: string) => this.now.get(k) ?? null;
  setItem = async (k: string, v: string) => { if (this.full) throw new Error('QuotaExceededError'); this.now.set(k, v); };
  removeItem = async (k: string) => { this.now.delete(k); };
  getAllKeys = async () => Array.from(this.now.keys());
  closeNormally() { this.disk = new Map(this.now); }
  crash() { this.now = new Map(this.disk); }
}

/** IndexedDB, seen by this version as copies and by older versions as blobs. */
class Database implements CopyStore {
  m = new Map<string, string>();
  down = false;
  private check() { if (this.down) throw new Error('IndexedDB is not available'); }
  async names() { this.check(); return [...this.m.keys()]; }
  async read(prefix: string, choose: (names: string[]) => string | undefined) {
    this.check();
    const name = choose([...this.m.keys()].filter((n) => n.startsWith(prefix)).sort());
    return name === undefined ? null : { name, text: this.m.get(name)! };
  }
  async swap(prefix: string, replaces: (name: string) => boolean, name: string, text: string) {
    this.check();
    for (const old of [...this.m.keys()].filter((n) => n.startsWith(prefix) && replaces(n))) this.m.delete(old);
    this.m.set(name, text);
  }
  async remove(name: string) { this.check(); this.m.delete(name); }
  asBlobs(): BlobStore {
    const blobs = new MemoryBlobStore();
    (blobs as { m: Map<string, string> }).m = this.m;
    return blobs;
  }
}

const HOUR = 60 * 60 * 1000;
const big = (letter: string) => letter.repeat(70_000);
let kv: LocalStorage, db: Database;
let store: ReturnType<typeof createBrowserStore>;
let older: ReturnType<typeof createFileBackedStore>;

beforeEach(() => {
  kv = new LocalStorage();
  db = new Database();
  store = createBrowserStore(kv, db, isPersonalData);
  older = createFileBackedStore(kv, db.asBlobs());
});
afterEach(() => jest.useRealTimers());

describe('data in a browser that ends without warning', () => {
  it.each([['small', 'a', 'b', 'c'], ['big', big('a'), big('b'), big('c')], ['growing', 'a', big('b'), big('c')], ['shrinking', big('a'), 'b', 'c']])(
    'keeps the last %s save, on a new browser and after a normal close', async (_name, first, second, last) => {
      await store.setItem(DATA_KEY, first);
      await store.setItem(DATA_KEY, last);
      kv.crash();
      expect(await store.getItem(DATA_KEY)).toBe(last);

      await store.setItem(DATA_KEY, first);
      kv.closeNormally();
      await store.setItem(DATA_KEY, second);
      await store.setItem(DATA_KEY, last);
      kv.crash();
      expect(await store.getItem(DATA_KEY)).toBe(last);
      expect(db.m.size).toBe(1);
    });

  it('keeps the whole document with its receipts', async () => {
    const receipt = { id: 'r1', recordType: 'expense' as const, recordId: 'e1', fileName: 'r.jpg', mimeType: 'image/jpeg' as const, sizeBytes: 300, dataBase64: 'A'.repeat(400), createdAt: '2026-12-05T10:00:00Z' };
    const data: AppData = { ...sampleData('2026-12-24'), receiptAttachments: [receipt] };
    const repo = new Repository(store);
    const raw = await repo.save(emptyData());
    kv.closeNormally();
    await repo.save(data, raw);
    kv.crash();
    const loaded = await new Repository(store).load();
    expect(loaded).toMatchObject({ status: 'ok', data });
    expect(loaded.status === 'ok' && loaded.missingReceipts).toBeFalsy();
  });

  it('keeps deleted data deleted', async () => {
    await store.setItem(DATA_KEY, big('a'));
    kv.closeNormally();
    await store.removeItem(DATA_KEY);
    kv.crash();
    expect(await store.getItem(DATA_KEY)).toBeNull();
    await store.setItem(DATA_KEY, 'new');
    kv.crash();
    expect(await store.getItem(DATA_KEY)).toBe('new');
  });

  it('erases everything, also what localStorage forgot, and it stays erased', async () => {
    await new Repository(store).save(sampleData('2026-12-24'));
    kv.closeNormally();
    await store.setItem(receiptKey('r9'), 'photo');
    await store.setItem('aio.restore.snapshot.1', big('s'));
    kv.crash();
    const vault = { isAvailable: async () => true, get: async () => null, set: async () => {}, remove: async () => {} };
    await new Repository(store).clear();
    await eraseDeviceData({ store, vault, fetchFn: async () => new Response('', { status: 200 }) });
    expect([...db.m.values()].join('')).toBe('');
    kv.crash();
    expect((await new Repository(store).load()).status).toBe('empty');
  });
});

describe('data saved by an older version', () => {
  it('is read as it is, small or big, and moved with the next save', async () => {
    await older.setItem(DATA_KEY, 'small');
    expect(await store.getItem(DATA_KEY)).toBe('small');
    await older.setItem(DATA_KEY, big('a'));
    expect(await store.getItem(DATA_KEY)).toBe(big('a'));
    await store.setItem(DATA_KEY, 'b');
    kv.crash();
    expect(await store.getItem(DATA_KEY)).toBe('b');
  });

  it('is found again when a crash has already cut its pointer off', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-24T08:00:00Z') });
    await older.setItem(DATA_KEY, big('a'));
    kv.crash();
    expect(await store.getItem(DATA_KEY)).toBe(big('a'));
    jest.advanceTimersByTime(1000);
    await older.setItem(DATA_KEY, big('b'));
    kv.closeNormally();
    await older.setItem(DATA_KEY, big('c'));
    kv.crash();
    await expect(older.getItem(DATA_KEY)).rejects.toThrow('missing');
    expect(await store.cleanupOrphanBlobs(Date.now() + 2 * HOUR)).toBe(0);
    expect(await store.getItem(DATA_KEY)).toBe(big('c'));
  });

  it('still works in a tab that was not reloaded', async () => {
    await store.setItem(DATA_KEY, 'from the new tab');
    expect(await older.getItem(DATA_KEY)).toBe('from the new tab');
    await older.setItem(DATA_KEY, big('o'));
    expect(await store.getItem(DATA_KEY)).toBe(big('o'));
    await store.removeItem(DATA_KEY);
    expect(await older.getItem(DATA_KEY)).toBeNull();
    await older.setItem(DATA_KEY, 'small again');
    expect(await store.getItem(DATA_KEY)).toBe('small again');
  });

  it('does not lose the new copy to the clean-up of an older version', async () => {
    await store.setItem(DATA_KEY, 'kept');
    kv.crash();
    await older.cleanupOrphanBlobs(Date.now() + 48 * HOUR);
    expect(await store.getItem(DATA_KEY)).toBe('kept');
  });
});

describe('clean-up', () => {
  it('removes old leftovers and old marks, never the current copy', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-24T08:00:00Z') });
    await older.setItem(DATA_KEY, big('a'));
    db.m.set(`aio.data.${Date.now().toString(36)}-1left`, 'left by a write that was cut off');
    await store.setItem(receiptKey('gone'), 'photo');
    await store.removeItem(receiptKey('gone'));
    await store.setItem(receiptKey('kept'), 'photo');
    expect(await store.cleanupOrphanBlobs()).toBe(0);
    jest.setSystemTime(new Date('2026-12-24T10:00:00Z'));
    expect(await store.cleanupOrphanBlobs()).toBe(2);
    expect(await store.getItem(DATA_KEY)).toBe(big('a'));
    expect(await store.getItem(receiptKey('kept'))).toBe('photo');
    expect(await store.getItem(receiptKey('gone'))).toBeNull();
  });

  it('keeps what an older tab saved after everything was deleted', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-24T08:00:00Z') });
    await store.setItem(DATA_KEY, 'a');
    await store.removeItem(DATA_KEY);
    kv.closeNormally();
    await older.setItem(DATA_KEY, big('b'));
    kv.crash();
    jest.setSystemTime(new Date('2026-12-24T12:00:00Z'));
    await store.cleanupOrphanBlobs();
    expect(await store.getItem(DATA_KEY)).toBe(big('b'));
  });
});

describe('when the browser says no', () => {
  it('keeps small data in localStorage where IndexedDB is not available', async () => {
    db.down = true;
    await store.setItem(DATA_KEY, 'small');
    expect(await store.getItem(DATA_KEY)).toBe('small');
    await expect(store.setItem(DATA_KEY, big('a'))).rejects.toThrow('not available');
    expect(await store.getAllKeys!()).toEqual([DATA_KEY]);
    await store.removeItem(DATA_KEY);
    expect(await store.getItem(DATA_KEY)).toBeNull();
  });

  it('reports a failed save and keeps what was saved before', async () => {
    await store.setItem(DATA_KEY, 'first');
    for (const lost of [false, true]) {
      if (lost) kv.crash();
      const swap = db.swap;
      db.swap = async () => { throw new Error('QuotaExceededError'); };
      await expect(store.setItem(DATA_KEY, 'second')).rejects.toThrow('Quota');
      db.swap = swap;
      expect(await store.getItem(DATA_KEY)).toBe('first');
    }
  });

  it('saves with a full localStorage, also over an older small value', async () => {
    await older.setItem(DATA_KEY, 'old');
    kv.full = true;
    await store.setItem(DATA_KEY, 'new');
    await store.setItem(receiptKey('r1'), 'photo');
    expect([await store.getItem(DATA_KEY), await store.getItem(receiptKey('r1'))]).toEqual(['new', 'photo']);
  });

  it('leaves small settings where they were', async () => {
    await store.setItem('aio.reminders.early', '30');
    expect([kv.now.get('aio.reminders.early'), db.m.size]).toEqual(['30', 0]);
  });

  it('says that the data is gone, and lets a restore start again', async () => {
    await store.setItem(DATA_KEY, 'x');
    db.m.clear();
    const repo = new Repository(store);
    expect(await repo.load()).toMatchObject({ status: 'error', error: 'the saved file is missing', raw: null });
    const data = sampleData('2026-12-24');
    await repo.save(data, null);
    expect((await repo.load()).data).toEqual(data);
  });

  it('works on after the browser threw its database away', async () => {
    const repo = new Repository(store);
    const raw = await repo.save(sampleData('2026-12-24'));
    await repo.cleanupLegacyRollbackCopies();
    db.m.clear();
    await repo.save(emptyData(), raw);
    await expect(repo.cleanupLegacyRollbackCopies()).resolves.toBe(0);
    expect((await repo.load()).status).toBe('ok');
  });

  it('does not save over data it only failed to read', async () => {
    await store.setItem(DATA_KEY, JSON.stringify(emptyData()));
    const read = db.read;
    db.read = async () => { throw new Error('busy'); };
    const repo = new Repository(store);
    expect((await repo.load()).status).toBe('error');
    await expect(repo.save(sampleData('2026-12-24'), null)).rejects.toThrow('busy');
    db.read = read;
    expect((await repo.load()).data).toEqual(emptyData());
  });
});
