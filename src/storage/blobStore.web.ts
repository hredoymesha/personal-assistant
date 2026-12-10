import type { BlobStore } from './fileBackedStore';

const DB_NAME = 'personal-assistant';
const STORE = 'blobs';

let opening: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore(STORE); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('The browser would not open its storage.'));
  }).catch((error: unknown) => { opening = null; throw error; });
  return opening;
}

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const tx = (await db()).transaction(STORE, mode);
  const req = work(tx.objectStore(STORE));
  return new Promise<T>((resolve, reject) => {
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error ?? new Error('Browser storage failed.'));
    tx.onabort = () => reject(tx.error ?? new Error('Browser storage is full or blocked.'));
  });
}

/** IndexedDB has room for far more than localStorage's 5 MB. */
export const blobStore: BlobStore = {
  read: async (name) => (await run<unknown>('readonly', (s) => s.get(name)) as string | undefined) ?? null,
  write: async (name, text) => { await run('readwrite', (s) => s.put(text, name)); },
  remove: async (name) => { await run('readwrite', (s) => s.delete(name)); },
  list: async () => (await run('readonly', (s) => s.getAllKeys())).map(String),
};
