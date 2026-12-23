import { deriveBackupKey } from '../crypto/backup';
import { base64Encode, utf8Encode } from '../crypto/bytes';
import type { BrowserBackupKey } from './browserBackupKey';
import { systemRandom } from './random';

// Apart from the app's own database: what the app does not know there is cleaned up as a leftover.
const DB_NAME = 'personal-assistant-backup-key';
const STORE = 'keys';
const KEY_ID = 'daily';
const CANNOT_KEEP = 'This browser cannot keep a backup key safely. Back up by hand here.';

interface SavedKey { salt: Uint8Array<ArrayBuffer>; key: CryptoKey }

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore(STORE); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('The browser would not open its storage.'));
  });
  try {
    const tx = db.transaction(STORE, mode);
    const req = work(tx.objectStore(STORE));
    return await new Promise<T>((resolve, reject) => {
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = () => reject(tx.error ?? new Error('Browser storage is full or blocked.'));
    });
  } finally {
    db.close();
  }
}

export const browserBackupKey: BrowserBackupKey | null = {
  make: async (passphrase) => {
    if (!globalThis.crypto?.subtle || typeof indexedDB === 'undefined') throw new Error(CANNOT_KEEP);
    const made = await deriveBackupKey(passphrase, systemRandom);
    try {
      const key = await crypto.subtle.importKey('raw', made.key as Uint8Array<ArrayBuffer>, 'AES-GCM', false, ['encrypt', 'decrypt']);
      await run('readwrite', (s) => s.put({ salt: made.salt, key }, KEY_ID));
    } catch {
      // Some private windows refuse to store it
      throw new Error(CANNOT_KEEP);
    } finally {
      made.key.fill(0);
    }
  },
  load: async () => {
    const saved = await run<SavedKey | undefined>('readonly', (s) => s.get(KEY_ID));
    if (!saved) return null;
    return {
      salt: saved.salt,
      seal: async (nonce, text, aad) => {
        const how = { name: 'AES-GCM', iv: nonce as Uint8Array<ArrayBuffer>, additionalData: aad as Uint8Array<ArrayBuffer> };
        const bytes = utf8Encode(text) as Uint8Array<ArrayBuffer>;
        const sealed = await crypto.subtle.encrypt(how, saved.key, bytes);
        const back = new Uint8Array(await crypto.subtle.decrypt(how, saved.key, sealed));
        if (back.length !== bytes.length || back.some((b, i) => b !== bytes[i])) throw new Error('Backup self-check failed; nothing was written.');
        return base64Encode(new Uint8Array(sealed));
      },
    };
  },
  forget: async () => {
    if (typeof indexedDB === 'undefined') return;
    await run('readwrite', (s) => s.delete(KEY_ID));
  },
};

/** Two tabs must not make the same day's backup: the second waits, then finds it done. */
export const oneTabAtATime = async <T>(work: () => Promise<T>): Promise<T> =>
  (navigator.locks ? await navigator.locks.request('aio.drive-backup', work) : work()) as T;
