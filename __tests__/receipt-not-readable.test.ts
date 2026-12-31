import { act, createElement, useEffect } from 'react';
import { receiptNotice } from '../src/domain/receiptNotice';
import { sampleData } from '../src/domain/sample';
import { createTrashRecord } from '../src/domain/trash';
import { emptyData, type AppData, type ReceiptAttachment } from '../src/domain/types';
import { AppProvider, useApp } from '../src/state/AppProvider';
import { asyncStorageStore } from '../src/storage/asyncStorageStore';
import { createBrowserStore } from '../src/storage/browserStore';
import { MissingValueError } from '../src/storage/fileBackedStore';
import { backupKeyForVersion, DATA_KEY, isPersonalData, MAX_RECEIPT_TOTAL_BYTES, receiptKey, Repository, ROLLBACK_CLEANUP_KEY } from '../src/storage/repository';
import { MemoryStore } from '../src/storage/store';

const { JSDOM } = jest.requireActual<{ JSDOM: new () => { window: { document: Document } } }>('jsdom');
globalThis.document = new JSDOM().window.document;
const { createRoot } = jest.requireActual<{ createRoot: (el: Element) => { render: (page: React.ReactElement) => void; unmount: () => void } }>('react-dom/client');

const mockKept = new Map<string, string>();
let mockUnreadable = '';
let mockRefused = false;
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: async (key: string) => {
    if (key === mockUnreadable) throw new Error('Too many open files');
    return mockKept.get(key) ?? null;
  },
  setItem: async (key: string, value: string) => {
    if (mockRefused && key === 'aio.data') throw new Error('database or disk is full');
    mockKept.set(key, value);
  },
  removeItem: async (key: string) => { mockKept.delete(key); },
  getAllKeys: async () => [...mockKept.keys()],
}));

/** Cannot read the keys it is told to, and says of others that their file is missing. */
class PickyStore extends MemoryStore {
  noRead: string[] = [];
  noFile: string[] = [];
  override async getItem(key: string) {
    if (this.noRead.includes(key)) throw new Error('Too many open files');
    if (this.noFile.includes(key)) throw new MissingValueError(key);
    return super.getItem(key);
  }
}

const TODAY = '2026-12-31';
const expense = (id: string, note = '') => ({ id, amountMinor: 100, currency: 'BDT', category: 'Food', note, date: '2026-12-30', walletId: null, originalText: null, sample: false });
const receipt = (id: string, recordId: string, bytes = 'AAAA'): ReceiptAttachment => ({
  id, recordType: 'expense', recordId, fileName: `${id}.jpg`, mimeType: 'image/jpeg', sizeBytes: 3, dataBase64: bytes, createdAt: '2026-12-30T10:00:00Z',
});
const own: AppData = { ...emptyData(), expenses: [expense('e1', 'lunch'), expense('e2')], receiptAttachments: [receipt('r1', 'e1'), receipt('r2', 'e2')] };
const ids = (d: AppData) => d.receiptAttachments.map((r) => r.id).sort();

describe('A receipt that cannot be read when the app opens', () => {
  let store: PickyStore;
  const open = async () => {
    const repo = new Repository(store);
    const loaded = await repo.load();
    if (loaded.status !== 'ok') throw new Error(loaded.status);
    return { repo, ...loaded };
  };
  /** Opened while r1 cannot be read. */
  const openBadly = async () => {
    store.noRead = [receiptKey('r1')];
    const opened = await open();
    store.noRead = [];
    return opened;
  };

  beforeEach(async () => {
    store = new PickyStore();
    await new Repository(store).save(own);
  });

  it('is left out, but not counted as gone', async () => {
    const { data, leftOut } = await openBadly();
    expect(ids(data)).toEqual(['r2']);
    expect(leftOut!.gone).toEqual([]);
    expect(leftOut!.unread).toMatchObject([{ id: 'r1', recordId: 'e1', dataBase64: '' }]);
  });

  it('is back after any number of saves', async () => {
    const { repo, data, raw } = await openBadly();
    let last = raw;
    for (const note of ['a', 'b', 'c']) last = await repo.save({ ...data, expenses: [...data.expenses, expense('e3', note)] }, last);
    const again = await open();
    expect(again.leftOut).toBeUndefined();
    expect(again.data.receiptAttachments.find((r) => r.id === 'r1')).toEqual(own.receiptAttachments[0]);
    expect(again.data.expenses).toHaveLength(3);
  });

  it('is not forgotten by the clean-ups after the start', async () => {
    const { repo, data, raw } = await openBadly();
    await store.setItem(backupKeyForVersion(1), 'old copy');
    expect(await repo.cleanupOrphanReceipts()).toBe(0);
    expect(await repo.cleanupLegacyRollbackCopies()).toBe(1);
    await repo.save(data, raw);
    expect(ids((await open()).data)).toEqual(['r1', 'r2']);
  });

  it('survives a start and a save while it is still unreadable', async () => {
    for (let i = 0; i < 3; i++) {
      const { repo, data, raw, leftOut } = await openBadly();
      expect(leftOut!.unread).toHaveLength(1);
      await repo.save({ ...data, expenses: [...data.expenses, expense(`x${i}`)] }, raw);
    }
    expect(ids((await open()).data)).toEqual(['r1', 'r2']);
  });

  it('is not lost when a restore without it is undone', async () => {
    const { repo, data, raw } = await openBadly();
    const restored = await repo.save({ ...emptyData(), expenses: [expense('e9', 'from a backup')] }, raw);
    await repo.save(data, restored);
    expect(ids((await open()).data)).toEqual(['r1', 'r2']);
  });

  it('goes once its record is gone for good', async () => {
    const { repo, raw } = await openBadly();
    await repo.save({ ...emptyData(), expenses: [expense('e2')], receiptAttachments: [receipt('r2', 'e2')] }, raw);
    const later = await openBadly();
    expect(later.leftOut!.unread).toEqual([]);
    await later.repo.save(later.data, later.raw);
    expect(await store.getItem(receiptKey('r1'))).toBeNull();
  });

  it('does not come back after everything was erased', async () => {
    const { repo } = await openBadly();
    await repo.clear();
    expect(repo.unreadBytes()).toBe(0);
    await repo.save(emptyData());
    expect((await open()).data.receiptAttachments).toEqual([]);
  });

  it.each(['noRead', 'noFile'] as const)('is stored anew from a backup that has it (%s)', async (how) => {
    store[how] = [receiptKey('r1')];
    const { repo, raw } = await open();
    store[how] = [];
    await store.setItem(receiptKey('r1'), 'broken');
    await repo.save({ ...own, receiptAttachments: [receipt('r1', 'e1', 'BBBB'), receipt('r2', 'e2')] }, raw);
    const again = await open();
    expect(again.leftOut).toBeUndefined();
    expect(again.data.receiptAttachments[0].dataBase64).toBe('BBBB');
  });

  it('is told apart from one whose file is missing', async () => {
    store.noRead = [receiptKey('r1')];
    store.noFile = [receiptKey('r2')];
    const { repo, data, raw, leftOut, missingReceipts } = await open();
    expect(missingReceipts).toBe(2);
    expect([leftOut!.gone[0].id, leftOut!.unread[0].id]).toEqual(['r2', 'r1']);
    store.noRead = store.noFile = [];
    await repo.save(data, raw);
    expect(ids((await open()).data)).toEqual(['r1']);
    expect(await store.getItem(receiptKey('r2'))).toBeNull();
  });
});

describe('In a browser that lost its pointer to the photo', () => {
  it('a failed read does not cost the photo either', async () => {
    const copies = new Map<string, string>();
    let busy = false;
    const kv = new MemoryStore();
    const store = createBrowserStore(kv, {
      names: async () => [...copies.keys()],
      read: async (prefix, choose) => {
        if (busy && prefix.includes('receipt')) throw new Error('The browser would not open its storage.');
        const name = choose([...copies.keys()].filter((key) => key.startsWith(prefix)));
        return name === undefined ? null : { name, text: copies.get(name)! };
      },
      swap: async (prefix, replaces, name, text) => {
        for (const key of [...copies.keys()].filter((k) => k.startsWith(prefix) && replaces(k))) copies.delete(key);
        copies.set(name, text);
      },
      remove: async (name) => { copies.delete(name); },
    }, isPersonalData);
    await new Repository(store).save(own);
    await kv.removeItem(receiptKey('r1'));

    busy = true;
    const repo = new Repository(store);
    const loaded = await repo.load();
    expect(ids(loaded.data)).toEqual([]);
    busy = false;
    await repo.save(loaded.data, loaded.raw);
    expect(ids((await new Repository(store).load()).data)).toEqual(['r1', 'r2']);
  });
});

describe('The words about it', () => {
  const none: ReceiptAttachment[] = [];
  const without: AppData = { ...own, receiptAttachments: [] };
  it('name the record', () => {
    expect(receiptNotice(without, { gone: [receipt('r1', 'e1')], unread: none }, TODAY)).toBe('Receipt photo missing: lunch, 30 Dec.');
    expect(receiptNotice(without, { gone: [receipt('r2', 'e2')], unread: none }, '2027-01-02')).toBe('Receipt photo missing: Food, 30 Dec 2026.');
    expect(receiptNotice(without, { gone: none, unread: [receipt('r1', 'e1')] }, TODAY)).toBe('Receipt photo could not be read: lunch, 30 Dec. It is kept; open the app again.');
  });

  it('count more than one, and say file when there is a PDF', () => {
    const pdf = { ...receipt('r3', 'e2'), mimeType: 'application/pdf' };
    expect(receiptNotice(without, { gone: [receipt('r1', 'e1'), receipt('r2', 'e2'), pdf], unread: [receipt('r4', 'e1'), receipt('r5', 'e2')] }, TODAY)).toBe(
      'Receipt files missing: lunch, 30 Dec and 2 more.\nReceipt photos could not be read: lunch, 30 Dec and 1 more. They are kept; open the app again.');
  });

  it('look in Trash too, and leave out what is gone for good', () => {
    const d: AppData = { ...emptyData(), trash: [createTrashRecord('cycle_bill', { bill: { id: 'b1' }, payments: [{ id: 'p1' }] }, 'b1', 'Rent')] };
    expect(receiptNotice(d, { gone: [{ ...receipt('r1', 'p1'), recordType: 'cycle_payment' }], unread: none }, TODAY)).toBe('Receipt photo missing: Rent, in Trash.');
    expect(receiptNotice(d, { gone: [receipt('r1', 'nowhere')], unread: [receipt('r2', 'nowhere')] }, TODAY)).toBeNull();
  });

  it('shorten a long note and keep Bangla letters whole', () => {
    const d = { ...without, expenses: [expense('e1', `বাজার\n${'আলু '.repeat(40)}`)] };
    expect(receiptNotice(d, { gone: [receipt('r1', 'e1')], unread: none }, TODAY)).toMatch(/^Receipt photo missing: বাজার আলু .{20,40}…, 30 Dec\.$/);
  });

  it('exist for every kind of record', () => {
    const d = sampleData(TODAY);
    const texts = d.receiptAttachments.map((r) => receiptNotice({ ...d, receiptAttachments: [] }, { gone: [r], unread: none }, TODAY)!.replace('Receipt photo missing: ', ''));
    expect(new Set(d.receiptAttachments.map((r) => r.recordType)).size).toBe(10);
    expect(texts).toEqual([
      'Sample: groceries, 31 Dec.', 'Sample: pharmacy, 28 Dec.', 'Sample: Electricity Bill, December 2026.', 'Sample: Friend.', 'Sample: Bank Account.',
      'Sample: salary received, 31 Dec.', 'Sample: weekly cash withdrawal, 31 Dec.', 'Sample: weekly groceries, 31 Dec.', 'Sample: Apartment rent.',
      'Sample: Monthly Salary, 31 Dec.',
    ]);
  });
});

describe('The app after such a start', () => {
  type App = ReturnType<typeof useApp>;
  let live: App;
  let root: ReturnType<typeof createRoot>;
  function Live() {
    const app = useApp();
    useEffect(() => { live = app; });
    return null;
  }
  const start = async () => {
    root = createRoot(document.createElement('div'));
    await act(async () => { root.render(createElement(AppProvider, null, createElement(Live))); });
    await act(async () => { await new Promise((done) => setTimeout(done, 20)); });
  };
  const addTask = () => live.addTask({ title: 't', notes: '', dueDate: null, dueTime: null, priority: 'medium', category: 'General', recurrence: 'none', repeatDay: null });
  const onDevice = async () => JSON.parse(mockKept.get(DATA_KEY)!) as AppData;

  beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    mockKept.clear();
    mockUnreadable = '';
    mockRefused = false;
    mockKept.set(DATA_KEY, JSON.stringify({ ...own, receiptAttachments: own.receiptAttachments.map((r) => ({ ...r, dataBase64: '' })) }));
    for (const r of own.receiptAttachments) mockKept.set(receiptKey(r.id), r.dataBase64);
  });
  afterEach(async () => { await act(async () => { root.unmount(); }); });

  it('keeps the message through a save until it is closed', async () => {
    mockKept.delete(receiptKey('r1'));
    await start();
    expect(live.saveError).toBeNull();
    expect(live.receiptNotice).toMatch(/^Receipt photo missing: lunch, 30 Dec/);
    await act(async () => { await addTask(); });
    expect(live.receiptNotice).toMatch(/^Receipt photo missing/);
    await act(async () => { live.dismissReceiptNotice(); });
    expect(live.receiptNotice).toBeNull();
  });

  it('keeps the photo, also when an Undo follows', async () => {
    mockUnreadable = receiptKey('r1');
    await start();
    mockUnreadable = '';
    expect(live.receiptNotice).toMatch(/could not be read: lunch/);
    await act(async () => { live.deleteExpense('e2'); });
    await act(async () => { live.toast!.undo!(); });
    expect(ids(await onDevice())).toEqual(['r1', 'r2']);
    expect(mockKept.has(receiptKey('r1'))).toBe(true);
  });

  it('shows a failed save beside it', async () => {
    mockUnreadable = receiptKey('r1');
    await start();
    mockRefused = true;
    await act(async () => { await addTask(); });
    expect(live.saveError).toBe('Could not save to this device. Your latest change may be lost.');
    expect(live.receiptNotice).toMatch(/could not be read/);
  });

  it('says nothing more once a restore has brought the photo back', async () => {
    mockKept.delete(receiptKey('r1'));
    await start();
    await act(async () => { await live.replaceAll(own); });
    expect(live.receiptNotice).toBeNull();
    expect((await new Repository(asyncStorageStore).load()).data.receiptAttachments).toEqual(own.receiptAttachments);
  });

  it.each([false, true])('keeps the photo through a restore without it, refused: %s', async (refused) => {
    mockUnreadable = receiptKey('r1');
    await start();
    mockUnreadable = '';
    mockRefused = refused;
    await act(async () => { await live.replaceAll({ ...own, receiptAttachments: [] }); });
    mockRefused = false;
    expect(live.receiptNotice).toMatch(/could not be read: lunch/);
    expect(ids(await onDevice())).toEqual(refused ? ['r1', 'r2'] : ['r1']);
  });

  it('counts the room an unread photo takes', async () => {
    const doc = await onDevice();
    mockKept.set(DATA_KEY, JSON.stringify({ ...doc, receiptAttachments: doc.receiptAttachments.map((r) => ({ ...r, sizeBytes: MAX_RECEIPT_TOTAL_BYTES / 2 })) }));
    mockUnreadable = receiptKey('r1');
    await start();
    let error: string | null = null;
    await act(async () => { error = await live.addReceipt(receipt('r3', 'e2')); });
    expect(error).toMatch(/^Receipts can use up to 20 MB in total/);
  });

  it('leaves no message after everything was erased', async () => {
    mockKept.delete(receiptKey('r1'));
    await start();
    await act(async () => { await live.deleteEverything(); });
    await act(async () => { await live.replaceAll({ ...own, receiptAttachments: [] }); });
    expect(live.receiptNotice).toBeNull();
  });

  it('is quiet when old copies cannot be cleaned up, and does it at the next start', async () => {
    mockKept.set(backupKeyForVersion(1), 'old copy');
    mockUnreadable = ROLLBACK_CLEANUP_KEY;
    await start();
    expect([live.saveError, live.receiptNotice]).toEqual([null, null]);
    expect(mockKept.has(backupKeyForVersion(1))).toBe(true);
    mockUnreadable = '';
    await act(async () => { root.unmount(); });
    await start();
    expect(mockKept.has(backupKeyForVersion(1))).toBe(false);
  });
});
