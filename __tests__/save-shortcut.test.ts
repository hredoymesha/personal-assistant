import { sampleData } from '../src/domain/sample';
import { compareStr } from '../src/domain/dates';
import { emptyData, SCHEMA_VERSION, type AppData, type ReceiptAttachment } from '../src/domain/types';
import { MemoryStore } from '../src/storage/store';
import { backupKeyForVersion, DATA_KEY, isLongerThan, receiptKey, Repository, TOO_LARGE_MESSAGE, utf8Length } from '../src/storage/repository';

const receipt = (id: string): ReceiptAttachment => ({
  id, recordType: 'expense', recordId: 'e1', fileName: `${id}.jpg`, mimeType: 'image/jpeg',
  sizeBytes: 300, dataBase64: 'A'.repeat(400), createdAt: '2026-12-05T10:00:00Z',
});
const data = sampleData('2026-12-10');
const withReceipts = (...ids: string[]): AppData => ({ ...data, receiptAttachments: ids.map(receipt) });

/** How many times the stored document is parsed again while `run` works. */
async function parsesOf(raw: string, run: () => Promise<unknown>): Promise<number> {
  const spy = jest.spyOn(JSON, 'parse');
  try {
    await run();
    return spy.mock.calls.filter(([text]) => text === raw).length;
  } finally {
    spy.mockRestore();
  }
}

describe('Saving again without reading the stored document through', () => {
  it('does not parse the copy it wrote itself', async () => {
    const repo = new Repository(new MemoryStore());
    const raw = await repo.save(data);
    expect(await parsesOf(raw, () => repo.save({ ...data, tasks: [] }, raw))).toBe(0);
    expect((await repo.load()).data).toEqual({ ...data, tasks: [] });
  });

  it('does not parse the copy it has just opened', async () => {
    const store = new MemoryStore();
    const raw = await new Repository(store).save(data);
    const repo = new Repository(store);
    await repo.load();
    expect(await parsesOf(raw, () => repo.save({ ...data, tasks: [] }, raw))).toBe(0);
  });

  it('still reads a copy it has not seen', async () => {
    const store = new MemoryStore();
    const raw = await new Repository(store).save(data);
    expect(await parsesOf(raw, () => new Repository(store).save(data, raw))).toBeGreaterThan(0);
  });

  it('still refuses to write over a copy that was changed or damaged meanwhile', async () => {
    const store = new MemoryStore();
    const repo = new Repository(store);
    const raw = await repo.save(data);
    const other = await new Repository(store).save({ ...data, tasks: [] }, raw);
    await expect(repo.save(data, raw)).rejects.toThrow('Changed in another tab');
    expect(await store.getItem(DATA_KEY)).toBe(other);

    await store.setItem(DATA_KEY, '{"tasks":');
    await expect(repo.save(data)).rejects.toThrow('Cannot save over unreadable data');
    expect(await store.getItem(DATA_KEY)).toBe('{"tasks":');
  });

  it('still keeps a copy of a document in an older format', async () => {
    const store = new MemoryStore();
    const old = JSON.stringify({ ...data, schemaVersion: SCHEMA_VERSION - 1 });
    await store.setItem(DATA_KEY, old);
    const repo = new Repository(store);
    const loaded = await repo.load();
    expect(loaded.status).toBe('ok');
    await repo.save(loaded.data, loaded.raw);
    expect(await store.getItem(backupKeyForVersion(SCHEMA_VERSION - 1))).toBe(old);
  });

  it('writes new receipts and drops removed ones, also after a save that failed', async () => {
    const store = new MemoryStore();
    const repo = new Repository(store);
    let raw = await repo.save(withReceipts('r1', 'r2'));
    raw = await repo.save(withReceipts('r2', 'r3'), raw);
    expect(await store.getItem(receiptKey('r1'))).toBeNull();
    expect(await store.getItem(receiptKey('r3'))).toBe(receipt('r3').dataBase64);

    const setItem = store.setItem.bind(store);
    store.setItem = async (key, value) => { if (key === DATA_KEY) throw new Error('disk full'); return setItem(key, value); };
    await expect(repo.save(withReceipts('r3', 'r4'), raw)).rejects.toThrow('disk full');
    store.setItem = setItem;
    expect((await new Repository(store).load()).data.receiptAttachments.map((r) => r.id)).toEqual(['r2', 'r3']);

    await repo.save(withReceipts('r3', 'r4'), raw);
    expect(await store.getItem(receiptKey('r2'))).toBeNull();
    expect((await new Repository(store).load()).data).toEqual(withReceipts('r3', 'r4'));
  });

  it('writes the receipts again after everything was erased', async () => {
    const store = new MemoryStore();
    const repo = new Repository(store);
    await repo.save(withReceipts('r1'));
    await repo.clear();
    await repo.save(withReceipts('r1'));
    expect((await repo.load()).data).toEqual(withReceipts('r1'));
  });
});

describe('The size limit', () => {
  it('gives the same answer as counting every byte', () => {
    const parts = ['a', '"', 'é', 'ক', '৳', '…', '😀', '\ud83d', '\ude00', '\u07ff', '\u0800', '\n'];
    let seed = 7;
    const next = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    for (let i = 0; i < 400; i++) {
      const text = Array.from({ length: next(12) }, () => parts[next(parts.length)]).join('');
      const bytes = utf8Length(text);
      for (const max of [0, bytes - 1, bytes, bytes + 1, text.length * 3]) expect(isLongerThan(text, max)).toBe(bytes > max);
    }
  });

  it('refuses growth past the limit but lets removals through', async () => {
    const small = utf8Length(await new Repository(new MemoryStore()).save(data));
    const store = new MemoryStore();
    const raw = await new Repository(store).save({ ...data, tasks: data.tasks.map((t) => ({ ...t, notes: 'ক'.repeat(500) })) });
    const repo = new Repository(store, small - 100);
    await expect(repo.save({ ...data, tasks: data.tasks.map((t) => ({ ...t, notes: 'ক'.repeat(501) })) }, raw)).rejects.toThrow(TOO_LARGE_MESSAGE);
    await repo.save(data, raw);
    expect((await repo.load()).data).toEqual(data);
  });

  it('counts a first save too', async () => {
    await expect(new Repository(new MemoryStore(), 10).save(emptyData())).rejects.toThrow(TOO_LARGE_MESSAGE);
  });
});

describe('Order of dates and times', () => {
  it('is the same as localeCompare gives', () => {
    const list = ['9999', '2026-12-26', '2026-12-2609:00', '2026-12-2623:59', '2026-12-26 09:00', '2027-01-01', '2026-02-28', '0001-01-01', ''];
    for (const a of list) for (const b of list) expect(compareStr(a, b)).toBe(Math.sign(a.localeCompare(b)));
  });
});
