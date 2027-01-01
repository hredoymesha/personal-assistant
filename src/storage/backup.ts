import { BACKUP_FORMAT, BACKUP_TOO_LARGE_MESSAGE, LEGACY_BACKUP_FORMAT, MAX_PLAINTEXT_BYTES, MAX_PLAINTEXT_CHARS, decryptBackup, encryptBackup, inspectBackup, type CryptoFailure, type EncryptDeps, type DecryptProgressOrOptions } from '../crypto/backup';
import { withoutOrphanReceipts } from '../domain/receiptOwners';
import { SCHEMA_VERSION, type AppData } from '../domain/types';
import { parseData, utf8Length, withoutReceiptBytes } from './repository';

/**
 * The exact document that is backed up (deleted items and trash are not exported). Shared by plain and encrypted exports.
 * Receipts of records that are only in Trash are left out too: they could not be shown after restoring.
 */
export function makeBackupPlaintext(data: AppData, pretty = false): string {
  return JSON.stringify(withoutOrphanReceipts({
    ...data,
    tasks: data.tasks.filter((t) => !t.deletedAt),
    trash: [],
  }), null, pretty ? 2 : undefined);
}

export type BackupRoom = { used: number; limit: number; state: 'ok' | 'nearly_full' | 'too_large' };

/** Room taken by the backup text, by its characters or its bytes, whichever is nearer to the limit. */
function roomUsed(data: AppData, text: string): number {
  // Photos are plain base64, so only the rest has to be counted letter by letter
  const rest = makeBackupPlaintext(withoutReceiptBytes(data));
  const bytes = text.length - rest.length + utf8Length(rest);
  return Math.max(text.length, Math.ceil(bytes * (MAX_PLAINTEXT_CHARS / MAX_PLAINTEXT_BYTES)));
}

/** How much of the room a backup can have is used; from 80% the user is warned. */
export function backupRoom(data: AppData): BackupRoom {
  const used = roomUsed(data, makeBackupPlaintext(data));
  const limit = MAX_PLAINTEXT_CHARS;
  return { used, limit, state: used > limit ? 'too_large' : used >= limit * 0.8 ? 'nearly_full' : 'ok' };
}

export async function createEncryptedBackup(data: AppData, passphrase: string, deps: Omit<EncryptDeps, 'schemaVersion'>): Promise<string> {
  const text = makeBackupPlaintext(data);
  if (roomUsed(data, text) > MAX_PLAINTEXT_CHARS) throw new Error(BACKUP_TOO_LARGE_MESSAGE);
  return encryptBackup(text, passphrase, { ...deps, schemaVersion: SCHEMA_VERSION });
}

export type UnlockResult = { ok: true; data: AppData } | { ok: false; reason: CryptoFailure | 'data_invalid'; message: string };

// A multi-megabyte paste locks up the text box for many seconds (19 s for 1.5M characters on the
// web), and backups with receipt photos are far bigger than this, so they go through "Restore from file…".
export const MAX_PASTE_CHARS = 500_000;
export const PASTE_TOO_LONG_MESSAGE = 'This text is too long to paste here. Save it as a file and use Restore from file… instead.';

export const NOT_A_BACKUP_MESSAGE = 'This is not a Personal Assistant backup.';

// Every backup, even the oldest ones without a schema version, has at least one of these.
const BACKUP_KEYS = ['schemaVersion', 'settings', 'tasks', 'expenses', 'goals', 'debts'];

/**
 * Reads a plain JSON backup. Any other file (a photo, a settings file, another app's export) is
 * refused, instead of being read as a backup with nothing in it.
 */
export function parsePlainBackup(text: string): ReturnType<typeof parseData> {
  if (!text.trimStart().startsWith('{')) return { ok: false, error: NOT_A_BACKUP_MESSAGE };
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return parseData(text);
  }
  if (typeof doc === 'object' && doc !== null && !Array.isArray(doc) && !BACKUP_KEYS.some((k) => k in doc)) {
    return { ok: false, error: NOT_A_BACKUP_MESSAGE };
  }
  return parseData(text);
}

/** True for a photo, a PDF, an Excel file or the like read as text. */
export function isBinaryText(text: string): boolean {
  return /[\u0000-\u0008\u000E-\u001F]/.test(text);
}

export function isPasteTooLong(text: string): boolean {
  return text.length > MAX_PASTE_CHARS;
}

/** True if the text looks like a Personal Assistant encrypted backup (used to route pasted/picked files). */
export function isEncryptedBackupText(text: string): boolean {
  const t = text.trimStart();
  const head = t.slice(0, 400);
  return t.startsWith('{') && (head.includes(`"${BACKUP_FORMAT}"`) || head.includes(`"${LEGACY_BACKUP_FORMAT}"`));
}

/**
 * Decrypts, migrates and validates a backup without writing anything, so a wrong passphrase,
 * a tampered file or bad contents can't touch existing data. Restoring is a separate step
 * that only happens after the user reviews and confirms.
 */
export async function unlockEncryptedBackup(text: string, passphrase: string, onProgressOrOptions?: DecryptProgressOrOptions): Promise<UnlockResult> {
  const r = await decryptBackup(text, passphrase, onProgressOrOptions);
  if (!r.ok) return r;
  const parsed = parseData(r.plaintext);
  if (!parsed.ok) return { ok: false, reason: 'data_invalid', message: `The backup unlocked but its data is not valid: ${parsed.error}` };
  return { ok: true, data: parsed.data };
}

export { inspectBackup };
