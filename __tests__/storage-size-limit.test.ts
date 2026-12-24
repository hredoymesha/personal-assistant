import { sampleData } from '../src/domain/sample';
import { emptyData, SCHEMA_VERSION, type AppData, type ReceiptAttachment } from '../src/domain/types';
import { MemoryStore } from '../src/storage/store';
import { createFileBackedStore, MemoryBlobStore } from '../src/storage/fileBackedStore';
import { backupKeyForVersion, DATA_KEY, receiptKey, Repository, TOO_LARGE_MESSAGE, utf8Length } from '../src/storage/repository';

function receipt(id: string, chars: number, fill = 'A'): ReceiptAttachment {
  return {
    id, recordType: 'expense', recordId: 'e1', fileName: `${id}.jpg`, mimeType: 'image/jpeg',
    sizeBytes: Math.floor(chars * 0.75), dataBase64: fill.repeat(chars), createdAt: '2026-12-05T10:00:00Z',
  };
}
const withReceipts = (data: AppData, ...list: ReceiptAttachment[]): AppData =>
  ({ ...data, receiptAttachments: [...data.receiptAttachments, ...list] });
const task = sampleData('2026-12-10').tasks[0];
const withTasks = (data: AppData, n: number): AppData =>
  ({ ...data, tasks: Array.from({ length: n }, (_, i) => ({ ...task, id: `t${i}`, notes: 'n'.repeat(1900) })) });

describe('big values go to blobs', () => {
  it('keeps small values in the key-value store and big ones in a blob behind a pointer', async () => {
    const kv = new MemoryStore();
    const blobs = new MemoryBlobStore();
    const store = createFileBackedStore(kv, blobs, 100);
    await store.setItem('small', 'x'.repeat(99));
    await store.setItem('big', 'y'.repeat(100));
    expect(await kv.getItem('small')).toBe('x'.repeat(99));
    expect(await kv.getItem('big')).not.toContain('yyy');
    expect(blobs.m.size).toBe(1);
    expect(await store.getItem('big')).toBe('y'.repeat(100));
  });

  it('removes the old blob when a value is replaced or deleted', async () => {
    const blobs = new MemoryBlobStore();
    const store = createFileBackedStore(new MemoryStore(), blobs, 10);
    await store.setItem('k', 'a'.repeat(20));
    await store.setItem('k', 'b'.repeat(20));
    expect([...blobs.m.values()]).toEqual(['b'.repeat(20)]);
    await store.setItem('k', 'short');
    expect(blobs.m.size).toBe(0);
    await store.setItem('k', 'c'.repeat(20));
    await store.removeItem('k');
    expect(blobs.m.size).toBe(0);
    expect(await store.getItem('k')).toBeNull();
  });

  it('keeps the old value if writing the new blob fails', async () => {
    const blobs = new MemoryBlobStore();
    const store = createFileBackedStore(new MemoryStore(), blobs, 10);
    await store.setItem('k', 'a'.repeat(20));
    blobs.write = async () => { throw new Error('disk full'); };
    await expect(store.setItem('k', 'b'.repeat(20))).rejects.toThrow('disk full');
    expect(await store.getItem('k')).toBe('a'.repeat(20));
  });

  it('says so when a blob has gone missing, rather than returning nothing', async () => {
    const blobs = new MemoryBlobStore();
    const store = createFileBackedStore(new MemoryStore(), blobs, 10);
    await store.setItem('k', 'a'.repeat(20));
    blobs.m.clear();
    await expect(store.getItem('k')).rejects.toThrow('missing');
  });

  it('lets the app start again when the saved file is gone for good', async () => {
    const blobs = new MemoryBlobStore();
    const repo = new Repository(createFileBackedStore(new MemoryStore(), blobs, 10));
    const raw = await repo.save(emptyData());
    blobs.m.clear();
    expect(await repo.load()).toMatchObject({ status: 'error', raw: null });
    const data = sampleData('2026-12-10');
    await repo.save(data, raw);
    expect((await repo.load()).data).toEqual(data);
  });

  it('cleans up old orphan blobs but leaves fresh ones for a write still in progress', async () => {
    const blobs = new MemoryBlobStore();
    const store = createFileBackedStore(new MemoryStore(), blobs, 10);
    await store.setItem('k', 'a'.repeat(20));
    const twoHoursAgo = Date.now() - 2 * 60 * 60 * 1000;
    await blobs.write(`aio.data.${twoHoursAgo.toString(36)}-1abc`, 'old orphan');
    await blobs.write(`aio.data.${Date.now().toString(36)}-2abc`, 'fresh orphan');
    expect(await store.cleanupOrphanBlobs()).toBe(1);
    expect([...blobs.m.values()].sort()).toEqual(['a'.repeat(20), 'fresh orphan']);
  });
});

describe('receipt bytes are stored apart from the main document', () => {
  it('saves each receipt once and loads it back whole', async () => {
    const store = new MemoryStore();
    const repo = new Repository(store);
    const data = withReceipts(emptyData(), receipt('r1', 4000), receipt('r2', 4000, 'B'));
    await repo.save(data);

    const doc = JSON.parse((await store.getItem(DATA_KEY))!);
    expect(doc.receiptAttachments.map((r: ReceiptAttachment) => r.dataBase64)).toEqual(['', '']);
    expect(await store.getItem(receiptKey('r2'))).toBe('B'.repeat(4000));

    const loaded = await repo.load();
    expect(loaded.status).toBe('ok');
    expect(loaded.data.receiptAttachments).toEqual(data.receiptAttachments);
  });

  it('does not rewrite photos on an ordinary save, and deletes the bytes of a removed receipt', async () => {
    const store = new MemoryStore();
    const writes: string[] = [];
    const setItem = store.setItem.bind(store);
    store.setItem = async (k, v) => { writes.push(k); return setItem(k, v); };
    const repo = new Repository(store);
    const data = withReceipts(emptyData(), receipt('r1', 4000), receipt('r2', 4000));
    const raw = await repo.save(data);

    writes.length = 0;
    const raw2 = await repo.save(withTasks(data, 1), raw);
    expect(writes).toEqual([DATA_KEY]);

    await repo.save({ ...data, receiptAttachments: data.receiptAttachments.slice(1) }, raw2);
    expect(await store.getItem(receiptKey('r1'))).toBeNull();
    expect(await store.getItem(receiptKey('r2'))).not.toBeNull();
  });

  it('moves photos out of a document saved by an older version on its next save', async () => {
    const store = new MemoryStore();
    const legacy = withReceipts(emptyData(), receipt('r1', 4000));
    await store.setItem(DATA_KEY, JSON.stringify(legacy));
    const repo = new Repository(store);
    const loaded = await repo.load();
    expect(loaded.data.receiptAttachments[0].dataBase64).toBe('A'.repeat(4000));

    await repo.save(loaded.data, loaded.raw);
    expect(JSON.parse((await store.getItem(DATA_KEY))!).receiptAttachments[0].dataBase64).toBe('');
    expect((await repo.load()).data).toEqual(legacy);
  });

  it('leaves out a receipt whose bytes are gone and says how many', async () => {
    const store = new MemoryStore();
    const repo = new Repository(store);
    await repo.save(withReceipts(emptyData(), receipt('r1', 400), receipt('r2', 400)));
    await store.removeItem(receiptKey('r1'));
    const loaded = await repo.load();
    expect(loaded.status).toBe('ok');
    expect(loaded.status === 'ok' && loaded.missingReceipts).toBe(1);
    expect(loaded.data.receiptAttachments.map((r) => r.id)).toEqual(['r2']);
  });

  it('cleans up bytes left behind by a save that was cut off, and nothing else', async () => {
    const store = new MemoryStore();
    const repo = new Repository(store);
    await repo.save(withReceipts(emptyData(), receipt('r1', 400)));
    await store.setItem(receiptKey('left_behind'), 'B'.repeat(400));
    expect(await repo.cleanupOrphanReceipts()).toBe(1);
    expect(await store.getItem(receiptKey('left_behind'))).toBeNull();
    expect((await repo.load()).data.receiptAttachments[0].dataBase64).toBe('A'.repeat(400));
  });

  it('keeps photo bytes inside the copy made before a schema upgrade', async () => {
    const store = new MemoryStore();
    const repo = new Repository(store);
    const data = withReceipts(emptyData(), receipt('r1', 400));
    await repo.save(data);
    const doc = JSON.parse((await store.getItem(DATA_KEY))!);
    await store.setItem(DATA_KEY, JSON.stringify({ ...doc, schemaVersion: SCHEMA_VERSION - 1 }));

    await repo.save(data);
    const copy = JSON.parse((await store.getItem(backupKeyForVersion(SCHEMA_VERSION - 1)))!);
    expect(copy.receiptAttachments[0].dataBase64).toBe('A'.repeat(400));
  });
});

describe('saving more than can be read back', () => {
  it('refuses a document that grows past the limit and keeps the saved one loadable', async () => {
    const store = new MemoryStore();
    const repo = new Repository(store, 20_000);
    const data = emptyData();
    await repo.save(data);
    const big = withTasks(data, 16);
    await expect(repo.save(big)).rejects.toThrow(TOO_LARGE_MESSAGE);
    expect((await repo.load()).status).toBe('ok');
  });

  it('lets through a change that makes an oversized document smaller', async () => {
    const store = new MemoryStore();
    const data = emptyData();
    await store.setItem(DATA_KEY, JSON.stringify(withTasks(data, 16)));
    const repo = new Repository(store, 20_000);
    await expect(repo.save(withTasks(data, 8))).resolves.toBeTruthy();
  });

  it('counts bytes the way the phone stores them', () => {
    expect([utf8Length('abc'), utf8Length('৳'), utf8Length('দুপুর'), utf8Length('😀')]).toEqual([3, 3, 15, 4]);
  });
});
