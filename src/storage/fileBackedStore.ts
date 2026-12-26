import type { KeyValueStore } from './store';

/** Files for values too big for the phone's key-value store. The web uses browserStore.ts. */
export interface BlobStore {
  read(name: string): Promise<string | null>;
  write(name: string, text: string): Promise<void>;
  remove(name: string): Promise<void>;
  list(): Promise<readonly string[]>;
}

export class MemoryBlobStore implements BlobStore {
  readonly m = new Map<string, string>();
  async read(name: string) { return this.m.get(name) ?? null; }
  async write(name: string, text: string) { this.m.set(name, text); }
  async remove(name: string) { this.m.delete(name); }
  async list() { return Array.from(this.m.keys()); }
}

/**
 * Android's AsyncStorage stops at 6 MB in total and can't read back a value over about 2 MB;
 * browsers give localStorage about 5 MB. Anything this big or bigger is stored elsewhere.
 */
export const BLOB_THRESHOLD_CHARS = 64 * 1024;
export const POINTER = '\u0001aio-file:';

/** A name that holds the key and is safe as a file name. */
export const safeKey = (key: string) => encodeURIComponent(key).replace(/%/g, '~');

let counter = 0;
function blobName(key: string): string {
  counter = (counter + 1) % 1_000_000;
  return `${safeKey(key)}.${Date.now().toString(36)}-${counter.toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function blobAgeMs(name: string, now: number): number {
  const m = /\.([0-9a-z]+)-[0-9a-z]+$/.exec(name);
  return m ? now - parseInt(m[1], 36) : Infinity;
}

export const pointedName = (value: string | null) => (value?.startsWith(POINTER) ? value.slice(POINTER.length) : null);

/** The value was stored once and is gone for good, so there is nothing left to protect. */
export class MissingValueError extends Error {
  constructor(key: string) { super(`Stored file for ${key} is missing.`); }
}

/**
 * Each write goes to a new blob and only then is the pointer switched, so a crash leaves either
 * the old value or the new one, never half of one. Keys in `alwaysBlob` go to a blob at any size.
 */
export function createFileBackedStore(kv: KeyValueStore, blobs: BlobStore, threshold = BLOB_THRESHOLD_CHARS, alwaysBlob: (key: string) => boolean = () => false): KeyValueStore & { cleanupOrphanBlobs(now?: number): Promise<number> } {
  return {
    async getItem(key) {
      const value = await kv.getItem(key);
      const name = pointedName(value);
      if (name === null) return value;
      const text = await blobs.read(name);
      if (text === null) throw new MissingValueError(key);
      return text;
    },
    async setItem(key, value) {
      const old = pointedName(await kv.getItem(key));
      if (value.length >= threshold || alwaysBlob(key)) {
        const name = blobName(key);
        await blobs.write(name, value);
        await kv.setItem(key, POINTER + name);
      } else {
        await kv.setItem(key, value);
      }
      if (old !== null) await blobs.remove(old).catch(() => {});
    },
    async removeItem(key) {
      const old = pointedName(await kv.getItem(key));
      await kv.removeItem(key);
      if (old !== null) await blobs.remove(old).catch(() => {});
    },
    getAllKeys: kv.getAllKeys ? () => kv.getAllKeys!() : undefined,
    /**
     * Deletes blobs nothing points at, left by a write that was cut off. Recent ones are kept:
     * another tab may have written its blob and not yet its pointer.
     */
    async cleanupOrphanBlobs(now = Date.now()) {
      if (!kv.getAllKeys) return 0;
      const used = new Set<string>();
      for (const key of await kv.getAllKeys()) {
        const name = pointedName(await kv.getItem(key));
        if (name !== null) used.add(name);
      }
      let removed = 0;
      for (const name of await blobs.list()) {
        if (used.has(name) || blobAgeMs(name, now) < 60 * 60 * 1000) continue;
        await blobs.remove(name).catch(() => {});
        removed++;
      }
      return removed;
    },
  };
}
