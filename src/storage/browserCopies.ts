import type { CopyStore } from './browserStore';

const DB_NAME = 'personal-assistant';
const STORE = 'blobs';

let opening: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore(STORE); };
    req.onsuccess = () => {
      req.result.onclose = () => { opening = null; };
      resolve(req.result);
    };
    req.onerror = () => reject(req.error ?? new Error('The browser would not open its storage.'));
  }).catch((error: unknown) => { opening = null; throw error; });
  return opening;
}

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore, done: (result: T) => void) => void): Promise<T | undefined> {
  // "strict": done only when the data is on the disk, not when the system has promised to write it.
  const tx = (await db()).transaction(STORE, mode, { durability: mode === 'readwrite' ? 'strict' : 'default' });
  let result: T | undefined;
  work(tx.objectStore(STORE), (value) => { result = value; });
  return new Promise<T | undefined>((resolve, reject) => {
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error ?? new Error('Browser storage failed.'));
    tx.onabort = () => reject(tx.error ?? new Error('Browser storage is full or blocked.'));
  });
}

const startingWith = (prefix: string) => IDBKeyRange.bound(prefix, `${prefix}\uffff`);

/** IndexedDB has room for far more than localStorage's 5 MB. */
export const browserCopies: CopyStore = {
  names: async () => await run<string[]>('readonly', (store, done) => {
    const all = store.getAllKeys();
    all.onsuccess = () => done(all.result.map(String));
  }) ?? [],
  read: async (prefix, choose) => await run<{ name: string; text: string }>('readonly', (store, done) => {
    const own = store.getAllKeys(startingWith(prefix));
    own.onsuccess = () => {
      const name = choose(own.result.map(String));
      if (name === undefined) return;
      const copy = store.get(name);
      copy.onsuccess = () => done({ name, text: copy.result as string });
    };
  }) ?? null,
  swap: async (prefix, replaces, name, text) => {
    await run('readwrite', (store) => {
      const own = store.getAllKeys(startingWith(prefix));
      own.onsuccess = () => {
        for (const old of own.result.map(String).filter(replaces)) store.delete(old);
        store.put(text, name);
      };
    });
  },
  remove: async (name) => { await run('readwrite', (store) => { store.delete(name); }); },
};
