import { act, createElement, useEffect } from 'react';
import { emptyData, type AppData } from '../src/domain/types';
import { sentence } from '../src/domain/plural';
import {
  createPreRestoreSnapshot,
  executeRestoreWithRollback,
  executeUndoWithCapture,
  getPreRestoreSnapshot,
  listSnapshots,
  notDoneText,
  RESTORE_SNAPSHOT_INDEX_KEY,
  RESTORE_SNAPSHOT_KEY,
  RESTORE_STAGING_KEY,
} from '../src/services/restoreRollback';
import type { Vault } from '../src/services/vault';
import { AppProvider, useApp } from '../src/state/AppProvider';
import { DATA_KEY, Repository } from '../src/storage/repository';
import { MemoryStore } from '../src/storage/store';

const { JSDOM } = jest.requireActual<{ JSDOM: new () => { window: { document: Document } } }>('jsdom');
globalThis.document = new JSDOM().window.document;
const { createRoot } = jest.requireActual<{ createRoot: (el: Element) => { render: (page: React.ReactElement) => void; unmount: () => void } }>('react-dom/client');

const mockKept = new Map<string, string>();
let mockRefused = 0;
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: async (key: string) => mockKept.get(key) ?? null,
  setItem: async (key: string, value: string) => {
    if (key === 'aio.data' && mockRefused-- > 0) throw new Error('database or disk is full');
    mockKept.set(key, value);
  },
  removeItem: async (key: string) => { mockKept.delete(key); },
  getAllKeys: async () => [...mockKept.keys()],
}));

class MemoryVault implements Vault {
  readonly m = new Map<string, string>();
  async isAvailable() { return true; }
  async get(k: string) { return this.m.get(k) ?? null; }
  async set(k: string, v: string) { this.m.set(k, v); }
  async remove(k: string) { this.m.delete(k); }
}

/** Refuses to write or read the keys it is told to. */
class PickyStore extends MemoryStore {
  noWrite: string | null = null;
  noRead: string | null = null;
  override async getItem(key: string) {
    if (key === this.noRead) throw new Error('unreadable');
    return super.getItem(key);
  }
  override async setItem(key: string, value: string) {
    if (key === this.noWrite) throw new Error('full');
    return super.setItem(key, value);
  }
}

const withTask = (title: string): AppData => ({
  ...emptyData(),
  tasks: [{ id: title, title, notes: '', category: 'General', priority: 'medium', dueDate: null, dueTime: null, recurrence: 'none', done: false, createdAt: '2026-12-31', deletedAt: null, originalText: null, sample: false }],
});
const titleOf = (d?: AppData | null) => d?.tasks[0]?.title;

describe('A restore that cannot be stored', () => {
  let store: PickyStore;
  let vault: MemoryVault;
  let repo: Repository;
  const own = withTask('own');
  const incoming = withTask('incoming');
  const save = async (d: AppData) => { await repo.save(d); return null; };
  const refuse = () => 'Could not save to this device.';
  const keys = async () => [...await store.getAllKeys(), ...vault.m.keys()].filter((key) => key.startsWith('aio.restore')).sort();

  beforeEach(async () => {
    store = new PickyStore();
    vault = new MemoryVault();
    repo = new Repository(store);
    await repo.save(own);
  });

  it('says that nothing was changed when putting back fails too, and leaves no copy behind', async () => {
    const res = await executeRestoreWithRollback(incoming, own, refuse, store, vault);
    expect(res).toEqual({ ok: false, error: 'Could not save to this device.', rolledBack: false, unchanged: true });
    expect(await getPreRestoreSnapshot(store, vault)).toBeNull();
    expect(await keys()).toEqual([RESTORE_SNAPSHOT_INDEX_KEY]);
    expect(titleOf((await repo.load()).data)).toBe('own');
  });

  it('leaves no copy behind when the old data was put back', async () => {
    const res = await executeRestoreWithRollback(incoming, own, (d, putBack) => (putBack ? save(d) : refuse()), store, vault);
    expect(res).toMatchObject({ ok: false, rolledBack: true, unchanged: true });
    expect(await getPreRestoreSnapshot(store, vault)).toBeNull();
  });

  it('keeps the copy when the stored data did change', async () => {
    const landed = async (d: AppData, putBack?: boolean) => { if (!putBack) await repo.save(d); return refuse(); };
    const res = await executeRestoreWithRollback(incoming, own, landed, store, vault);
    expect(res).toMatchObject({ ok: false, rolledBack: false, unchanged: false });
    expect(titleOf((await getPreRestoreSnapshot(store, vault))?.data)).toBe('own');
  });

  it('keeps the copy when the stored data cannot be read', async () => {
    store.noRead = DATA_KEY;
    expect(await executeRestoreWithRollback(incoming, own, refuse, store, vault)).toMatchObject({ unchanged: false });
    expect(titleOf((await getPreRestoreSnapshot(store, vault))?.data)).toBe('own');
  });

  it('keeps the copy after an unexpected stop', async () => {
    const res = await executeRestoreWithRollback(incoming, own, () => { throw new Error('stopped'); }, store, vault);
    expect(res).toMatchObject({ ok: false, error: 'stopped', unchanged: true });
    expect(titleOf((await getPreRestoreSnapshot(store, vault))?.data)).toBe('own');
  });

  it('leaves no copy behind when the restore stops before it starts', async () => {
    store.noWrite = RESTORE_STAGING_KEY;
    expect(await executeRestoreWithRollback(incoming, own, save, store, vault)).toMatchObject({ unchanged: true });
    expect(await getPreRestoreSnapshot(store, vault)).toBeNull();
  });

  it('keeps the Undo of the restore before it, however often it fails', async () => {
    expect(await executeRestoreWithRollback(incoming, own, save, store, vault)).toEqual({ ok: true });
    for (let i = 0; i < 5; i++) await executeRestoreWithRollback(withTask('other'), incoming, refuse, store, vault);
    expect((await listSnapshots(store, vault)).map((s) => titleOf(s.data))).toEqual(['own']);
  });

  it('still finds the old copy when the index cannot be written', async () => {
    await executeRestoreWithRollback(incoming, own, save, store, vault);
    const failing = () => { store.noWrite = RESTORE_SNAPSHOT_INDEX_KEY; return refuse(); };
    await executeRestoreWithRollback(withTask('other'), incoming, failing, store, vault);
    expect((await listSnapshots(store, vault)).map((s) => titleOf(s.data))).toEqual(['incoming', 'own']);
  });

  it('can be undone after an Undo that failed', async () => {
    await executeRestoreWithRollback(incoming, own, save, store, vault);
    const failed = await executeUndoWithCapture(undefined, incoming, refuse, store, vault);
    expect(failed).toEqual({ ok: false, error: 'Not undone. Could not save to this device. Nothing was changed.', unchanged: true });
    expect(await getPreRestoreSnapshot(store, vault)).toMatchObject({ kind: 'pre-restore' });

    expect(await executeUndoWithCapture(undefined, incoming, save, store, vault)).toMatchObject({ ok: true });
    expect(titleOf((await repo.load()).data)).toBe('own');

    const redo = await executeUndoWithCapture(undefined, own, refuse, store, vault);
    expect(redo).toMatchObject({ error: 'Not redone. Could not save to this device. Nothing was changed.' });
    expect(titleOf((await getPreRestoreSnapshot(store, vault))?.data)).toBe('incoming');
  });

  it('does not lose the single copy of an older version', async () => {
    await createPreRestoreSnapshot(own, store, vault);
    await store.removeItem(RESTORE_SNAPSHOT_INDEX_KEY);
    const before = await store.getItem(RESTORE_SNAPSHOT_KEY);
    store.noWrite = RESTORE_SNAPSHOT_KEY;
    await executeRestoreWithRollback(incoming, own, refuse, store, vault);
    expect(await store.getItem(RESTORE_SNAPSHOT_KEY)).toBe(before);
  });
});

describe('The words for it', () => {
  it('end every sentence with one full stop', () => {
    expect(sentence('full')).toBe('full.');
    expect(sentence('Reload first.')).toBe('Reload first.');
    expect(sentence('Which one?')).toBe('Which one?');
  });

  it('say whether the data are still the same', () => {
    const failure = { error: 'Not valid JSON', rolledBack: false };
    expect(notDoneText('Not restored', { ...failure, unchanged: true })).toBe('Not restored. Not valid JSON. Nothing was changed.');
    expect(notDoneText('Not imported', { ...failure, unchanged: false })).toBe('Not imported. Not valid JSON. Your data may have changed; the copy from before is below.');
  });
});

describe('The app while it happens', () => {
  type App = ReturnType<typeof useApp>;
  let live: App;
  let root: ReturnType<typeof createRoot>;
  function Live() {
    const app = useApp();
    useEffect(() => { live = app; });
    return null;
  }

  beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    mockKept.clear();
    mockRefused = 0;
    root = createRoot(document.createElement('div'));
    await act(async () => { root.render(createElement(AppProvider, null, createElement(Live))); });
    await act(async () => { await live.replaceAll(withTask('own')); });
  });
  afterEach(async () => { await act(async () => { root.unmount(); }); });

  it.each([[2, null], [100, 'Could not save to this device.']])('after %i refused writes it does not speak of a lost change', async (refused, banner) => {
    let res: unknown;
    mockRefused = refused;
    await act(async () => { res = await executeRestoreWithRollback(withTask('incoming'), live.data, live.replaceAll, new MemoryStore(), new MemoryVault()); });
    expect(res).toMatchObject({ ok: false, error: 'Could not save to this device.' });
    expect(titleOf(live.data)).toBe('own');
    expect(live.toast).toBeNull();
    expect(live.saveError).toBe(banner);
  });

  it('still warns when an ordinary change is not saved', async () => {
    mockRefused = 100;
    await act(async () => { live.setSettings({ theme: 'dark' }); await new Promise((done) => setTimeout(done, 200)); });
    expect(live.saveError).toBe('Could not save to this device. Your latest change may be lost.');
  });
});
