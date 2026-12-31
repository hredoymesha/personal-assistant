import { BLOB_THRESHOLD_CHARS, MissingValueError, pointedName, POINTER, safeKey } from './fileBackedStore';
import { RECEIPT_KEY_PREFIX } from './repository';
import type { KeyValueStore } from './store';

/** Copies of values in IndexedDB. Each call is one transaction. */
export interface CopyStore {
  names(): Promise<readonly string[]>;
  /** Reads the copy that `choose` picks from the names starting with `prefix`. */
  read(prefix: string, choose: (names: string[]) => string | undefined): Promise<{ name: string; text: string } | null>;
  /** Stores a copy and removes the ones `replaces` picks. Resolves once that is on disk. */
  swap(prefix: string, replaces: (name: string) => boolean, name: string, text: string): Promise<void>;
  remove(name: string): Promise<void>;
}

// The letter also makes the time look far ahead to older versions of the app, so their clean-up skips it.
const CURRENT = 'z', REMOVED = 'y';
const NAME_RE = /^(.*)\.([yz]?)([0-9a-z]{8})-[0-9a-z]+$/;
const HOUR_MS = 60 * 60 * 1000;

function parseName(name: string): { key: string; kind: string; madeAt: number } | null {
  const m = NAME_RE.exec(name);
  return m ? { key: m[1], kind: m[2], madeAt: parseInt(m[3], 36) } : null;
}

/** The key inside a name; a key with its own "~" can't be told apart and keeps the safe form. */
function originalKey(safe: string): string {
  try { return decodeURIComponent(safe.replace(/~/g, '%')); } catch { return safe; }
}

const newName = (key: string, kind: string) =>
  `${safeKey(key)}.${kind}${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

/**
 * localStorage reaches the disk seconds after a write, so a crash can bring back an old pointer or
 * none at all. IndexedDB is written at once: a new copy replaces the one before it in a single step
 * and can be found without its pointer. The pointer stays for tabs that still run an older version,
 * and because changing it tells other tabs about a save.
 */
export function createBrowserStore(
  kv: Required<KeyValueStore>,
  copies: CopyStore,
  alwaysCopied: (key: string) => boolean,
): KeyValueStore & { cleanupOrphanBlobs(now?: number): Promise<number> } {
  const ownedBy = (key: string) => (name: string) => parseName(name)?.key === safeKey(key);
  const prefixOf = (key: string) => `${safeKey(key)}.`;
  const kindOf = (name: string) => parseName(name)?.kind;

  function findCopy(key: string, value: string | null) {
    const pointed = pointedName(value);
    return copies.read(prefixOf(key), (names) => {
      const own = names.filter(ownedBy(key));
      if (pointed !== null && own.includes(pointed)) return pointed;
      const current = own.find((name) => kindOf(name) === CURRENT);
      if (current) return current;
      // Saved by an older version. A removal clears every copy, so one next to its mark is newer.
      const removed = own.find((name) => kindOf(name) === REMOVED);
      const older = own.filter((name) => kindOf(name) === '');
      if (older.length > 0 && (pointed !== null || value === null || removed)) {
        return older.reduce((a, b) => (parseName(b)!.madeAt > parseName(a)!.madeAt ? b : a));
      }
      return removed;
    });
  }

  return {
    async getItem(key) {
      const value = await kv.getItem(key);
      const pointed = pointedName(value) !== null;
      if (value !== null && !pointed && !alwaysCopied(key)) return value;
      const found = await findCopy(key, value).catch((error: unknown) => {
        // Only receipts that were stored are asked for, so nothing in localStorage doesn't mean there is none.
        if (pointed || (value === null && key.startsWith(RECEIPT_KEY_PREFIX))) throw error;
        return null;
      });
      if (found && kindOf(found.name) !== REMOVED) return found.text;
      if (!pointed) return value;
      if (found) return null;
      throw new MissingValueError(key);
    },
    async setItem(key, value) {
      const before = await kv.getItem(key);
      const small = value.length < BLOB_THRESHOLD_CHARS && pointedName(before) === null;
      if (small && !alwaysCopied(key)) return kv.setItem(key, value);
      const name = newName(key, CURRENT);
      try {
        await copies.swap(prefixOf(key), ownedBy(key), name, value);
      } catch (error) {
        // Without IndexedDB small data still fits in localStorage, unless an older copy would hide it.
        if (!small || await findCopy(key, before).catch(() => null)) throw error;
        return kv.setItem(key, value);
      }
      // The value is safe by now and can be found without the pointer, but an old value must not hide it.
      await kv.setItem(key, POINTER + name).catch(() => kv.removeItem(key));
    },
    async removeItem(key) {
      const pointed = pointedName(await kv.getItem(key)) !== null;
      try {
        await copies.swap(prefixOf(key), ownedBy(key), newName(key, REMOVED), '');
      } catch (error) {
        if (pointed) throw error;
      }
      await kv.removeItem(key);
    },
    async getAllKeys() {
      const keys = new Set(await kv.getAllKeys());
      for (const name of await copies.names().catch(() => [])) {
        const parsed = parseName(name);
        if (parsed && parsed.kind !== REMOVED) keys.add(originalKey(parsed.key));
      }
      return Array.from(keys);
    },
    /** Deletes what older versions left behind and marks no longer needed. A copy that may be the only one stays. */
    async cleanupOrphanBlobs(now = Date.now()) {
      const names = await copies.names();
      const replaced = new Set(names.filter((name) => kindOf(name) === CURRENT).map((name) => parseName(name)!.key));
      let deleted = 0;
      for (const name of names) {
        const parsed = parseName(name);
        if (!parsed || parsed.kind === CURRENT) continue;
        if (parsed.kind === REMOVED) {
          // By the clock and not `now`: right after "Delete all my data" the marks are still needed.
          if (Date.now() - parsed.madeAt < HOUR_MS) continue;
        } else {
          if (now - parsed.madeAt < HOUR_MS) continue;
          const value = await kv.getItem(originalKey(parsed.key));
          const pointed = pointedName(value);
          if (pointed === name) continue;
          const lost = value === null || (pointed !== null && !names.includes(pointed));
          if (lost && !replaced.has(parsed.key)) continue;
        }
        await copies.remove(name).catch(() => {});
        deleted++;
      }
      return deleted;
    },
  };
}
