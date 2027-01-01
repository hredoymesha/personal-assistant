import type { AppData, ReceiptAttachment } from '../domain/types';
import { emptyData, SCHEMA_VERSION } from '../domain/types';
import { withoutOrphanReceipts } from '../domain/receiptOwners';
import { validateAppData, validateReceiptAttachment } from '../domain/validation';
import { MissingValueError } from './fileBackedStore';
import { migrate } from './migrations';
import type { KeyValueStore } from './store';

export const DATA_KEY = 'aio.data';
export const CORRUPT_KEY = 'aio.data.corrupt';
export const BACKUP_KEY_PREFIX = 'aio.data.v';
export const BACKUP_KEY_SUFFIX = '.backup';
export const RESTORE_STAGING_KEY = 'aio.data.staging';
export const ROLLBACK_CLEANUP_KEY = 'aio.data.rollback-cleanup.v1';
/** Each receipt's bytes are stored once under this prefix; the main document keeps only its details. */
export const RECEIPT_KEY_PREFIX = 'aio.data.receipt.';
export const receiptKey = (id: string) => `${RECEIPT_KEY_PREFIX}${id}`;
/** The document, its receipts and copies of it, but not the note that a clean-up is done. */
export const isPersonalData = (key: string) => key.startsWith(DATA_KEY) && key !== ROLLBACK_CLEANUP_KEY;
/**
 * Imports larger than this are refused before JSON.parse (guards against freezing the app).
 * Room for MAX_RECEIPT_TOTAL_BYTES of receipts as base64 plus the rest of the data.
 */
export const MAX_IMPORT_CHARS = 30_000_000;
/** All receipts together; keeps a backup with photos small enough to encrypt and restore on a phone. */
export const MAX_RECEIPT_TOTAL_BYTES = 20 * 1024 * 1024;
/** Receipts read together when the app opens; one by one, a thousand take six seconds longer on a phone. */
const READS_AT_ONCE = 250;
/** Maximum object/array nesting depth allowed in import payloads. */
export const MAX_JSON_DEPTH = 16;

/** Receipts that are not in the loaded data, without their bytes. */
export interface LeftOutReceipts {
  /** The bytes are not on this device any more. */
  gone: ReceiptAttachment[];
  /** Reading the bytes failed. They may be fine the next time. */
  unread: ReceiptAttachment[];
}

export type LoadResult =
  | { status: 'empty'; data: AppData; raw: null }
  | { status: 'ok'; data: AppData; raw: string; missingReceipts?: number; leftOut?: LeftOutReceipts }
  | { status: 'error'; data: AppData; error: string; raw: string | null };

export function backupKeyForVersion(version: number): string {
  return `${BACKUP_KEY_PREFIX}${version}${BACKUP_KEY_SUFFIX}`;
}

/** Rejects JSON nested deeper than MAX_JSON_DEPTH or using __proto__, constructor or prototype as a key. */
export function checkJsonDepth(value: unknown, depth = 0): boolean {
  if (depth > MAX_JSON_DEPTH) return false;
  if (typeof value !== 'object' || value === null) return true;
  if (Array.isArray(value)) {
    for (const item of value) {
      if (!checkJsonDepth(item, depth + 1)) return false;
    }
  } else {
    for (const key of Object.keys(value)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') return false;
      if (!checkJsonDepth((value as Record<string, unknown>)[key], depth + 1)) return false;
    }
  }
  return true;
}

type Parsed<T> = { ok: true; data: T } | { ok: false; error: string };

function parseObject(raw: string): Parsed<Record<string, unknown>> {
  if (raw.length > MAX_IMPORT_CHARS) return { ok: false, error: `Data is too large (maximum ${String(MAX_IMPORT_CHARS).replace(/\B(?=(\d{3})+$)/g, ',')} characters)` };
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return { ok: false, error: 'Not valid JSON' }; }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ok: false, error: 'Data is not an object' };
  }
  if (!checkJsonDepth(parsed)) {
    return { ok: false, error: 'Data structure is too deeply nested or contains forbidden properties' };
  }
  return { ok: true, data: parsed as Record<string, unknown> };
}

function migrateAndValidate(parsed: Record<string, unknown>): Parsed<AppData> {
  const m = migrate(parsed);
  if (!m.ok) return m;
  const v = validateAppData(m.data);
  return v.ok ? { ok: true, data: v.value } : { ok: false, error: v.error };
}

/** Parse + migrate + validate raw text. Shared by load and import. */
export function parseData(raw: string): Parsed<AppData> {
  const p = parseObject(raw);
  return p.ok ? migrateAndValidate(p.data) : p;
}

// In the stored document a receipt with empty dataBase64 has its bytes under receiptKey(id).
function storedReceipts(doc: Record<string, unknown>): Record<string, unknown>[] {
  const list = doc.receiptAttachments;
  return Array.isArray(list) ? list.filter((r): r is Record<string, unknown> => typeof r === 'object' && r !== null) : [];
}

function externalReceiptIds(doc: Record<string, unknown>): Set<string> {
  return new Set(storedReceipts(doc).filter((r) => r.dataBase64 === '' && typeof r.id === 'string').map((r) => r.id as string));
}

/** Marks a receipt whose bytes are stored but could not be read. */
const UNREAD = Symbol('unread');

/** The receipts among the stored ones that are complete apart from their bytes. */
function detailsOf(receipts: Record<string, unknown>[]): ReceiptAttachment[] {
  return receipts.flatMap((receipt) => {
    const checked = validateReceiptAttachment({ ...receipt, dataBase64: 'AA==' });
    return checked.ok ? [{ ...checked.value, dataBase64: '' }] : [];
  });
}

export function withoutReceiptBytes(data: AppData): AppData {
  return { ...data, receiptAttachments: data.receiptAttachments.map((r) => ({ ...r, dataBase64: '' })) };
}

/** Start of the message `save` throws when the data would be too big to read back. */
export const TOO_LARGE_MESSAGE = 'Not saved: this would make your data too big for this device.';

/** UTF-8 length without building the bytes; storage limits are counted in bytes. */
export function utf8Length(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c <= 0xdbff) { bytes += 4; i++; }
    else bytes += 3;
  }
  return bytes;
}

/** Whether the text takes more than `maxBytes` as UTF-8. Counts down from the most it could take and stops once it fits. */
export function isLongerThan(text: string, maxBytes: number): boolean {
  let most = text.length * 3;
  for (let i = 0; most > maxBytes && i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) most -= 2;
    else if (c < 0x800) most -= 1;
    else if (c >= 0xd800 && c <= 0xdbff) { most -= 2; i++; }
  }
  return most > maxBytes;
}

export class Repository {
  /** Text known to be readable and in today's format, with the ids of the receipts it points at. */
  private known: { raw: string; receiptIds: Set<string> } | null = null;
  /** Receipts the last load could not read. Every save keeps them until a load reads them or finds their record gone. */
  private unread: ReceiptAttachment[] = [];
  /** Receipts the stored document names without usable bytes, so a copy from a backup has to be written. */
  private withoutBytes = new Set<string>();

  /** `maxBytes` is the largest document (receipt bytes aside) this store can hand back. */
  constructor(private store: KeyValueStore, private maxBytes = MAX_IMPORT_CHARS) {}

  /** Never throws, never overwrites unreadable data: a bad payload is copied aside first. */
  async load(): Promise<LoadResult> {
    let raw: string | null;
    try { raw = await this.store.getItem(DATA_KEY); }
    catch (error) {
      const message = error instanceof MissingValueError ? 'the saved file is missing' : 'Could not read local storage';
      return { status: 'error', data: emptyData(), error: message, raw: null };
    }
    if (raw === null) return { status: 'empty', data: emptyData(), raw: null };
    const p = parseObject(raw);
    const receiptIds = p.ok && p.data.schemaVersion === SCHEMA_VERSION ? externalReceiptIds(p.data) : null;
    const { gone, unread } = p.ok ? await this.fillReceiptBytes(p.data) : { gone: [], unread: [] };
    const r = p.ok ? migrateAndValidate(p.data) : p;
    if (r.ok) {
      if (receiptIds) this.known = { raw, receiptIds };
      const left = [...gone, ...unread];
      this.withoutBytes = new Set(left.map((x) => x.id as string));
      const leftOut = { gone: detailsOf(gone), unread: withoutOrphanReceipts({ ...r.data, receiptAttachments: detailsOf(unread) }).receiptAttachments };
      this.unread = leftOut.unread;
      return left.length ? { status: 'ok', data: r.data, raw, missingReceipts: left.length, leftOut } : { status: 'ok', data: r.data, raw };
    }
    try { await this.store.setItem(CORRUPT_KEY, raw); } catch { /* best effort */ }
    return { status: 'error', data: emptyData(), error: r.error, raw };
  }

  /** Puts each stored receipt's bytes back. A receipt without them is left out and returned. */
  private async fillReceiptBytes(doc: Record<string, unknown>) {
    const ids = externalReceiptIds(doc);
    const gone: Record<string, unknown>[] = [];
    const unread: Record<string, unknown>[] = [];
    if (ids.size === 0) return { gone, unread };
    const kept: Record<string, unknown>[] = [];
    const receipts = storedReceipts(doc);
    for (let i = 0; i < receipts.length; i += READS_AT_ONCE) {
      const some = receipts.slice(i, i + READS_AT_ONCE);
      const read = await Promise.all(some.map(async (r) => {
        if (!ids.has(r.id as string)) return null;
        const key = receiptKey(r.id as string);
        return this.store.getItem(key).catch(() => this.store.getItem(key))
          .catch((error: unknown) => (error instanceof MissingValueError ? null : UNREAD));
      }));
      some.forEach((receipt, k) => {
        const bytes = read[k];
        if (!ids.has(receipt.id as string)) kept.push(receipt);
        else if (bytes === UNREAD) unread.push(receipt);
        else if (bytes) kept.push({ ...receipt, dataBase64: bytes });
        else gone.push(receipt);
      });
    }
    doc.receiptAttachments = kept;
    return { gone, unread };
  }

  /**
   * Deletes stored receipt bytes the saved document no longer points at (a save cut off before its
   * clean-up). Not for the web, where another tab may have written bytes for a receipt it is adding.
   */
  async cleanupOrphanReceipts(): Promise<number> {
    if (!this.store.getAllKeys) return 0;
    const raw = await this.store.getItem(DATA_KEY);
    if (raw === null) return 0;
    const p = parseObject(raw);
    if (!p.ok) return 0;
    const used = new Set(storedReceipts(p.data).map((r) => receiptKey(String(r.id))));
    let removed = 0;
    for (const key of await this.store.getAllKeys()) {
      if (!key.startsWith(RECEIPT_KEY_PREFIX) || used.has(key)) continue;
      await this.store.removeItem(key);
      removed++;
    }
    return removed;
  }

  /** Raw text of the last unreadable payload, so the user can export it for manual recovery. */
  async getCorrupt(): Promise<string | null> {
    try { return await this.store.getItem(CORRUPT_KEY); } catch { return null; }
  }

  /**
   * Removes rollback copies created by the pre-Trash delete behavior once,
   * but only after the current document has loaded and validated.
   */
  async cleanupLegacyRollbackCopies(): Promise<number> {
    if (await this.store.getItem(ROLLBACK_CLEANUP_KEY) === 'done') return 0;
    // On its own, so this one still knows which receipts the app is without.
    const loaded = await new Repository(this.store, this.maxBytes).load();
    if (loaded.status === 'error') throw new Error('Rollback copies were preserved because current data could not be validated.');

    const keys = this.store.getAllKeys
      ? await this.store.getAllKeys()
      : Array.from({ length: SCHEMA_VERSION }, (_, version) => backupKeyForVersion(version));
    const rollbackKeys = keys.filter((key) => /^aio\.data\.v\d+\.backup$/.test(key));
    for (const key of rollbackKeys) await this.store.removeItem(key);
    await this.store.setItem(ROLLBACK_CLEANUP_KEY, 'done');
    return rollbackKeys.length;
  }

  /** Bytes of the receipts that are kept but could not be read. */
  unreadBytes(): number {
    return this.unread.reduce((sum, receipt) => sum + receipt.sizeBytes, 0);
  }

  async save(data: AppData, expectedRaw?: string | null): Promise<string> {
    let gone = false;
    const currentRaw = await this.store.getItem(DATA_KEY).catch((error: unknown) => {
      if (!(error instanceof MissingValueError)) throw error;
      gone = true;
      return null;
    });
    if (expectedRaw !== undefined && currentRaw !== expectedRaw && !gone) {
      throw new Error('Changed in another tab. Reload before saving again.');
    }

    let stored = new Set<string>();
    // Reading and checking the whole document again takes seconds on a phone.
    if (this.known !== null && currentRaw === this.known.raw) {
      stored = this.known.receiptIds;
    } else if (currentRaw !== null) {
      const p = parseObject(currentRaw);
      if (p.ok) stored = externalReceiptIds(p.data);
      // Checking that the saved document is readable doesn't need the receipt bytes themselves.
      const previous = p.ok
        ? migrateAndValidate({ ...p.data, receiptAttachments: storedReceipts(p.data).map((r) => (r.dataBase64 === '' ? { ...r, dataBase64: 'AA==' } : r)) })
        : p;
      if (!previous.ok) throw new Error('Cannot save over unreadable data. Export its recovery copy first.');
      let rawVersion = 0;
      try {
        const parsed: unknown = JSON.parse(currentRaw);
        if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
          const value = (parsed as Record<string, unknown>).schemaVersion;
          rawVersion = value === undefined ? 0 : typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : -1;
        }
      } catch { rawVersion = -1; }
      if (rawVersion < 0) throw new Error('Cannot save over unreadable data. Export its recovery copy first.');
      const oldVersion = rawVersion;
      if (oldVersion < data.schemaVersion) {
        const key = backupKeyForVersion(oldVersion);
        if ((await this.store.getItem(key)) === null) {
          // The copy must stand on its own: receipt bytes it points at may be deleted later.
          let copy = currentRaw;
          if (p.ok && stored.size > 0) {
            const full = parseObject(currentRaw);
            if (full.ok) { await this.fillReceiptBytes(full.data); copy = JSON.stringify(full.data); }
          }
          await this.store.setItem(key, copy);
        }
      }
    }

    const keep = new Set(data.receiptAttachments.map((receipt) => receipt.id));
    const unread = this.unread.filter((receipt) => !keep.has(receipt.id));
    const nextRaw = JSON.stringify(withoutReceiptBytes({ ...data, receiptAttachments: [...data.receiptAttachments, ...unread] }));
    // A change that doesn't grow the data is always let through, so removing things frees room.
    if ((nextRaw.length > MAX_IMPORT_CHARS || isLongerThan(nextRaw, this.maxBytes)) && (currentRaw === null || utf8Length(nextRaw) > utf8Length(currentRaw))) {
      throw new Error(TOO_LARGE_MESSAGE);
    }
    // New bytes first, then the document that points at them, then drop what nothing uses.
    for (const receipt of data.receiptAttachments) {
      if (!stored.has(receipt.id) || this.withoutBytes.has(receipt.id)) await this.store.setItem(receiptKey(receipt.id), receipt.dataBase64);
    }
    await this.store.setItem(DATA_KEY, nextRaw);
    this.unread = unread;
    this.withoutBytes = new Set(unread.map((receipt) => receipt.id));
    for (const id of this.withoutBytes) keep.add(id);
    this.known = data.schemaVersion === SCHEMA_VERSION ? { raw: nextRaw, receiptIds: keep } : null;
    for (const id of stored) {
      if (!keep.has(id)) await this.store.removeItem(receiptKey(id)).catch(() => {});
    }
    return nextRaw;
  }

  async clear(): Promise<void> {
    const keysToRemove = new Set<string>();
    keysToRemove.add(DATA_KEY);
    keysToRemove.add(CORRUPT_KEY);
    keysToRemove.add(ROLLBACK_CLEANUP_KEY);
    for (let version = 0; version < SCHEMA_VERSION; version++) {
      keysToRemove.add(backupKeyForVersion(version));
    }

    if (typeof this.store.getAllKeys === 'function') {
      const allKeys = await this.store.getAllKeys();
      for (const key of allKeys) {
        if (key === DATA_KEY || key === CORRUPT_KEY || key.startsWith(BACKUP_KEY_PREFIX) || key.startsWith(`${DATA_KEY}.`)) {
          keysToRemove.add(key);
        }
      }
    }

    for (const key of keysToRemove) {
      await this.store.removeItem(key);
    }
    this.unread = [];
    this.withoutBytes.clear();
  }
}
