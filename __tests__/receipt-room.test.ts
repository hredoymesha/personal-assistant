import { act, createElement, useEffect } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { emptyData, type AppData, type ReceiptAttachment } from '../src/domain/types';
import { executeRestoreWithRollback } from '../src/services/restoreRollback';
import type { Vault } from '../src/services/vault';
import { AppProvider, useApp } from '../src/state/AppProvider';
import { asyncStorageStore } from '../src/storage/asyncStorageStore';
import { MemoryStore } from '../src/storage/store';
import { DATA_KEY, receiptKey, Repository } from '../src/storage/repository';

const { JSDOM } = jest.requireActual<{ JSDOM: new () => { window: { document: Document } } }>('jsdom');
globalThis.document = new JSDOM().window.document;
const { createRoot } = jest.requireActual<{ createRoot: (el: Element) => { render: (page: React.ReactElement) => void; unmount: () => void } }>('react-dom/client');

// Android's key-value storage: 6 MB in all.
const mockRoom = 6 * 1024 * 1024;
const mockKept = new Map<string, string>();
const mockFiles = new Map<string, string>();
let mockDiskFull = false;
let mockReadFails = 0;
let mockWait: Promise<void> = Promise.resolve();
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: async (key: string) => mockKept.get(key) ?? null,
  setItem: async (key: string, value: string) => {
    let used = value.length;
    for (const [k, v] of mockKept) if (k !== key) used += v.length;
    if (used > mockRoom) throw new Error('database or disk is full');
    mockKept.set(key, value);
  },
  removeItem: async (key: string) => { mockKept.delete(key); },
  getAllKeys: async () => [...mockKept.keys()],
}));
jest.mock('../src/storage/blobStore', () => ({
  blobStore: {
    read: async (name: string) => {
      // The document itself is small here, so only receipts are read from files.
      if (mockReadFails-- > 0) throw new Error('Too many open files');
      return mockFiles.get(name) ?? null;
    },
    write: async (name: string, text: string) => {
      await mockWait;
      if (mockDiskFull) throw new Error('No space left on device');
      mockFiles.set(name, text);
    },
    remove: async (name: string) => { mockFiles.delete(name); },
    list: async () => [...mockFiles.keys()],
  },
}));

class MemoryVault implements Vault {
  async isAvailable() { return true; }
  private m = new Map<string, string>();
  async get(k: string) { return this.m.get(k) ?? null; }
  async set(k: string, v: string) { this.m.set(k, v); }
  async remove(k: string) { this.m.delete(k); }
}

const SMALL = 60_000;
const receipt = (i: number, chars = SMALL): ReceiptAttachment => ({
  id: `r${i}`, recordType: 'expense', recordId: 'e1', fileName: `${i}.png`, mimeType: 'image/png',
  sizeBytes: Math.floor(chars * 0.75), dataBase64: 'A'.repeat(chars), createdAt: '2026-12-26T10:00:00Z',
});
const withReceipts = (n: number, chars = SMALL): AppData => ({
  ...emptyData(),
  expenses: [{ id: 'e1', amountMinor: 100, currency: 'BDT', category: 'Food', note: '', date: '2026-12-26', walletId: null, originalText: null, sample: false }],
  receiptAttachments: Array.from({ length: n }, (_, i) => receipt(i, chars)),
});
const bytesOf = (data: AppData) => data.receiptAttachments.map((r) => `${r.id} ${r.dataBase64.length}`);

beforeEach(() => {
  mockKept.clear();
  mockFiles.clear();
  mockDiskFull = false;
  mockReadFails = 0;
  mockWait = Promise.resolve();
});

describe('Many small receipts on the phone', () => {
  it('fit, and come back whole', async () => {
    const data = withReceipts(250);
    await new Repository(asyncStorageStore).save(data);
    const loaded = await new Repository(asyncStorageStore).load();
    expect(bytesOf(loaded.data)).toEqual(bytesOf(data));
  });

  it('come back in order when one of them is gone', async () => {
    const data = withReceipts(620, 40);
    await new Repository(asyncStorageStore).save(data);
    await asyncStorageStore.removeItem(receiptKey('r400'));
    const loaded = await new Repository(asyncStorageStore).load();
    expect(loaded).toMatchObject({ status: 'ok', missingReceipts: 1 });
    expect(loaded.data.receiptAttachments.map((r) => r.id)).toEqual(data.receiptAttachments.map((r) => r.id).filter((id) => id !== 'r400'));
  });

  it('are not given up when a file cannot be read the first time', async () => {
    const data = withReceipts(5, 400);
    await new Repository(asyncStorageStore).save(data);
    mockReadFails = 3;
    const loaded = await new Repository(asyncStorageStore).load();
    expect(bytesOf(loaded.data)).toEqual(bytesOf(data));
  });

  it('leaves receipts of an older version where they are and adds new ones beside them', async () => {
    const old = withReceipts(90);
    await AsyncStorage.setItem(DATA_KEY, JSON.stringify({ ...old, receiptAttachments: old.receiptAttachments.map((r) => ({ ...r, dataBase64: '' })) }));
    for (const r of old.receiptAttachments) await AsyncStorage.setItem(receiptKey(r.id), r.dataBase64);

    const repo = new Repository(asyncStorageStore);
    const loaded = await repo.load();
    expect(loaded.data.receiptAttachments).toHaveLength(90);
    const more = { ...loaded.data, receiptAttachments: [...loaded.data.receiptAttachments, ...withReceipts(130).receiptAttachments.slice(90)] };
    await repo.save(more, loaded.raw);

    expect(await AsyncStorage.getItem(receiptKey('r0'))).toBe('A'.repeat(SMALL));
    expect(bytesOf((await new Repository(asyncStorageStore).load()).data)).toEqual(bytesOf(more));
  });

  it('removes the file with its receipt', async () => {
    const repo = new Repository(asyncStorageStore);
    const data = withReceipts(3, 400);
    const raw = await repo.save(data);
    expect(mockFiles.size).toBe(3);
    await repo.save({ ...data, receiptAttachments: data.receiptAttachments.slice(1) }, raw);
    expect(mockFiles.size).toBe(2);
    expect(await asyncStorageStore.getItem(receiptKey('r0'))).toBeNull();
  });

  it('keeps what was saved when the phone has no room for a new file', async () => {
    const repo = new Repository(asyncStorageStore);
    const data = withReceipts(2, 400);
    const raw = await repo.save(data);
    mockDiskFull = true;
    await expect(repo.save(withReceipts(3, 400), raw)).rejects.toThrow('No space left');
    mockDiskFull = false;
    expect((await new Repository(asyncStorageStore).load()).data).toEqual(data);
  });
});

describe('The message after a restore', () => {
  type App = ReturnType<typeof useApp>;
  let live: App;
  let root: ReturnType<typeof createRoot>;
  const seen: string[] = [];
  function Live() {
    const app = useApp();
    useEffect(() => {
      live = app;
      if (app.toast) seen.push(app.toast.message);
    });
    return null;
  }

  beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    root = createRoot(document.createElement('div'));
    await act(async () => { root.render(createElement(AppProvider, null, createElement(Live))); });
    seen.length = 0;
  });
  afterEach(async () => { await act(async () => { root.unmount(); }); });

  const restore = async (data: AppData) => {
    let result: unknown;
    await act(async () => { result = await executeRestoreWithRollback(data, live.data, live.replaceAll, new MemoryStore(), new MemoryVault()); });
    return result;
  };

  it('says "Data imported" once the data is stored, with Undo', async () => {
    let finish = () => {};
    mockWait = new Promise<void>((done) => { finish = done; });
    let running: Promise<unknown> = Promise.resolve();
    await act(async () => {
      running = executeRestoreWithRollback(withReceipts(2, 400), live.data, live.replaceAll, new MemoryStore(), new MemoryVault());
      await new Promise((done) => setTimeout(done, 200));
    });
    expect(live.data.expenses).toHaveLength(1);
    expect(live.toast).toBeNull();

    await act(async () => { finish(); expect(await running).toEqual({ ok: true }); });
    expect(live.toast?.message).toBe('Data imported');
    await act(async () => { live.toast!.undo!(); });
    expect(live.data.expenses).toEqual([]);
  });

  it('never says it when the restore failed and the old data was put back', async () => {
    mockDiskFull = true;
    expect(await restore(withReceipts(2, 400))).toMatchObject({ ok: false, rolledBack: true });
    expect(seen).not.toContain('Data imported');
    expect(live.data.expenses).toEqual([]);
  });
});
