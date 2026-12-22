/**
 * Automatic Google Drive backup, off by default. The passphrase sits in the secure vault only
 * while the switch is on and is deleted the moment it's turned off. It runs when the app is
 * opened, at most once a day. Each attempt records when it ran and, if it failed, why.
 */

import { Platform } from 'react-native';
import { toDateStr } from '../domain/dates';
import { newId } from '../domain/ids';
import { AppData } from '../domain/types';
import { createEncryptedBackup } from '../storage/backup';
import { base64Decode, base64Encode } from '../crypto/bytes';
import { DEFAULT_KDF, deriveBackupKey, type BackupKey } from '../crypto/backup';
import { sealOnPhone, sha256OnPhone } from './phoneCipher';
import { systemRandom } from './random';
import { KeyValueStore } from '../storage/store';
import { asyncStorageStore } from '../storage/asyncStorageStore';
import { Vault, secureVault } from './vault';
import { clearTokens, getStoredTokens, getValidAccessToken, FetchFunction } from './googleAuth';
import { DriveError, computeSha256Hex, findOrCreateBackupFolder, reserveFileId, uploadEncryptedBackupFile, enforceRetentionPolicy } from './googleDrive';
import { DriveConfig, getDriveConfig, isDriveConfigured, isDriveFeatureEnabled, getRetentionCopy } from './driveConfig';

export const AUTOBACKUP_PASSPHRASE_KEY = 'aio.autobackup.passphrase';
/** The key made from that passphrase, so a short visit to the app is enough for a backup. */
export const AUTOBACKUP_KEY_KEY = 'aio.autobackup.key';
export const BACKUP_STATUS_STORE_KEY = 'aio.backup.status';

export const AUTO_BACKUP_DISCLOSURE_TEXT =
  'At most once a day, when you open the app. No backup runs while the app is closed or offline.';

export const BACKUP_RETENTION_NOTE = getRetentionCopy();

/** A browser tab forgets the passphrase and the Google sign-in when it closes. */
export const autoBackupAvailable = Platform.OS !== 'web';

const RETRY_AFTER_MS = 60 * 60 * 1000;
const STALE_AFTER_MS = 3 * 24 * 60 * 60 * 1000;
const SIGNED_OUT_MESSAGE = 'Google Drive is signed out. Connect it again in Settings.';
const OFFLINE_MESSAGE = 'Could not reach Google Drive. It will try again when you open the app.';

export interface BackupStatus {
  enabled: boolean;
  lastAttempt: string | null;
  lastSuccess: string | null;
  lastError: string | null;
  /** The last error stays until the user does something, such as signing in again. */
  needsUser: boolean;
  retryAfter: string | null;
  /** Marks this phone's automatic backups, so cleaning up never touches any other file. */
  source: string | null;
}

export const INITIAL_BACKUP_STATUS: BackupStatus = {
  enabled: false,
  lastAttempt: null,
  lastSuccess: null,
  lastError: null,
  needsUser: false,
  retryAfter: null,
  source: null,
};

export async function getBackupStatus(store: KeyValueStore = asyncStorageStore): Promise<BackupStatus> {
  try {
    const raw = await store.getItem(BACKUP_STATUS_STORE_KEY);
    if (!raw) return INITIAL_BACKUP_STATUS;
    const parsed = JSON.parse(raw);
    return {
      enabled: Boolean(parsed.enabled),
      lastAttempt: parsed.lastAttempt || null,
      lastSuccess: parsed.lastSuccess || null,
      lastError: parsed.lastError || null,
      needsUser: Boolean(parsed.needsUser),
      retryAfter: parsed.retryAfter || null,
      source: parsed.source || null,
    };
  } catch {
    return INITIAL_BACKUP_STATUS;
  }
}

type StatusListener = (status: BackupStatus) => void;
const listeners = new Set<StatusListener>();

export function onBackupStatus(listener: StatusListener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

// One change at a time, so a backup that is finishing cannot undo "Turn OFF".
let statusQueue: Promise<unknown> = Promise.resolve();

export function recordBackupStatus(
  patch: Partial<BackupStatus>,
  store: KeyValueStore = asyncStorageStore,
  onlyWhileEnabled = false,
): Promise<BackupStatus> {
  const change = statusQueue.then(async () => {
    const current = await getBackupStatus(store);
    if (onlyWhileEnabled && !current.enabled) return current;
    const updated: BackupStatus = { ...current, ...patch };
    await store.setItem(BACKUP_STATUS_STORE_KEY, JSON.stringify(updated));
    listeners.forEach((listener) => listener(updated));
    return updated;
  });
  statusQueue = change.catch(() => undefined);
  return change;
}

async function forgetKey(vault: Vault): Promise<void> {
  try {
    await vault.remove(AUTOBACKUP_KEY_KEY);
  } catch {
    // Ignore if key is not present
  }
}

/** Turns automatic backup on or off. Turning it off deletes the stored passphrase and its key. */
export async function setAutoBackupConfig(
  enabled: boolean,
  passphrase?: string,
  vault: Vault = secureVault,
  store: KeyValueStore = asyncStorageStore,
): Promise<void> {
  if (enabled) {
    if (!passphrase || passphrase.trim().length === 0) {
      throw new Error('A backup passphrase is required to enable automated backup.');
    }
    await forgetKey(vault);
    await vault.set(AUTOBACKUP_PASSPHRASE_KEY, passphrase);
    await recordBackupStatus({ enabled: true, lastError: null, needsUser: false, retryAfter: null }, store);
  } else {
    try {
      await vault.remove(AUTOBACKUP_PASSPHRASE_KEY);
    } catch {
      // Ignore if key is not present
    }
    await forgetKey(vault);
    await recordBackupStatus({ enabled: false, lastError: null, needsUser: false, retryAfter: null }, store);
  }
}

/** The saved key, or a new one saved for next time. The check ties it to this exact passphrase. */
async function backupKeyFor(passphrase: string, vault: Vault, store: KeyValueStore): Promise<BackupKey> {
  const checkFor = (salt: string) => computeSha256Hex(JSON.stringify([DEFAULT_KDF, salt, passphrase]));
  try {
    const saved = JSON.parse((await vault.get(AUTOBACKUP_KEY_KEY)) ?? 'null');
    const salt = base64Decode(saved.salt);
    const key = base64Decode(saved.key);
    if (saved.check === checkFor(saved.salt) && salt?.length === 16 && key?.length === 32) return { salt, key };
  } catch {
    // Missing or unreadable: make a new one
  }
  const made = await deriveBackupKey(passphrase, systemRandom);
  if ((await getBackupStatus(store)).enabled) {
    const salt = base64Encode(made.salt);
    try {
      await vault.set(AUTOBACKUP_KEY_KEY, JSON.stringify({ salt, key: base64Encode(made.key), check: checkFor(salt) }));
    } catch {
      // Without it the next backup is only slower
    }
  }
  return made;
}

export interface AutoBackupDeps {
  vault?: Vault;
  store?: KeyValueStore;
  config?: DriveConfig;
  fetchFn?: FetchFunction;
}

export type AutoBackupResult =
  | { status: 'success'; fileId: string; filename: string }
  | { status: 'skipped'; reason: string }
  | { status: 'error'; error: string };

/** Runs one automatic backup. Never throws; the result says what happened. */
export async function performAutoBackup(
  data: AppData,
  deps: AutoBackupDeps = {},
): Promise<AutoBackupResult> {
  const vault = deps.vault ?? secureVault;
  const store = deps.store ?? asyncStorageStore;
  const config = deps.config ?? getDriveConfig();
  const fetchFn = deps.fetchFn ?? fetch;

  // Drive switched off entirely
  if (!isDriveFeatureEnabled(config)) {
    return { status: 'skipped', reason: 'Google Drive backup feature is disabled by feature flag.' };
  }

  const nowIso = new Date().toISOString();
  await recordBackupStatus({ lastAttempt: nowIso, retryAfter: null }, store);

  const status = await getBackupStatus(store);
  if (!status.enabled) {
    return { status: 'skipped', reason: 'Automated backup is turned off.' };
  }

  const fail = async (error: string, needsUser: boolean): Promise<AutoBackupResult> => {
    const retryAfter = new Date(Date.now() + RETRY_AFTER_MS).toISOString();
    await recordBackupStatus({ lastError: error, needsUser, retryAfter }, store, true);
    return { status: 'error', error };
  };
  const noToken = async () => ((await getStoredTokens(vault))
    ? fail(OFFLINE_MESSAGE, false)
    : fail(SIGNED_OUT_MESSAGE, true));

  let passphrase: string | null = null;
  try {
    passphrase = await vault.get(AUTOBACKUP_PASSPHRASE_KEY);
  } catch {
    passphrase = null;
  }
  if (!passphrase) {
    return fail('The backup passphrase is no longer on this phone. Turn automatic backup off and on again in Settings.', true);
  }

  try {
    let accessToken = await getValidAccessToken(vault, config, fetchFn);
    if (!accessToken) return await noToken();
    // Asked first, so being offline is noticed before the slow encryption.
    const folderId = await findOrCreateBackupFolder(accessToken, config.folderName, fetchFn);

    // Encrypt on the device before anything leaves it
    let encryptedText: string;
    try {
      const savedKey = await backupKeyFor(passphrase, vault, store);
      encryptedText = await createEncryptedBackup(data, passphrase, { random: systemRandom, savedKey, seal: sealOnPhone });
    } catch (err) {
      return await fail(err instanceof Error ? err.message : 'Encryption failed during auto-backup', true);
    }

    // Turned off, or given another passphrase, while this one was being encrypted
    if (!(await getBackupStatus(store)).enabled || (await vault.get(AUTOBACKUP_PASSPHRASE_KEY)) !== passphrase) {
      await forgetKey(vault);
      return { status: 'skipped', reason: 'Automated backup was changed.' };
    }
    accessToken = await getValidAccessToken(vault, config, fetchFn);
    if (!accessToken) return await noToken();

    const source = status.source ?? newId('phone');
    if (!status.source) await recordBackupStatus({ source }, store, true);
    const filename = `personal-assistant-backup-${nowIso.replace(/[:.]/g, '-')}.json`;
    const uploaded = await uploadEncryptedBackupFile(
      accessToken, filename, encryptedText, folderId, fetchFn, undefined, undefined, source, await sha256OnPhone(encryptedText),
      await reserveFileId(accessToken, fetchFn),
    );

    try {
      await enforceRetentionPolicy(accessToken, folderId, undefined, fetchFn, undefined, config, source);
    } catch {
      // Retention pruning failure does not fail the backup itself
    }

    await recordBackupStatus({ lastSuccess: nowIso, lastError: null, needsUser: false }, store, true);
    return { status: 'success', fileId: uploaded.id, filename };
  } catch (err) {
    const kind = err instanceof DriveError ? err.kind : null;
    if (kind === 'network_error') return fail(OFFLINE_MESSAGE, false);
    if (kind === 'auth_expired') {
      // Google no longer accepts this sign-in; without it Settings offers to connect again.
      await clearTokens(vault);
      return fail(SIGNED_OUT_MESSAGE, true);
    }
    return fail(
      err instanceof Error ? err.message : 'Upload to Google Drive failed',
      kind === 'quota_exceeded' || kind === 'forbidden',
    );
  }
}

/** True once per calendar day, or an hour after a failed try. */
export function isBackupDue(status: BackupStatus, now = new Date()): boolean {
  if (!status.enabled) return false;
  if (status.lastSuccess && toDateStr(new Date(status.lastSuccess)) === toDateStr(now)) return false;
  // A wait longer than an hour means the phone's clock was changed.
  const wait = status.retryAfter ? Date.parse(status.retryAfter) - now.getTime() : 0;
  return !(wait > 0 && wait <= RETRY_AFTER_MS);
}

/** An empty app, or one showing only sample data, must not push good backups out. */
export function hasOwnRecords(data: AppData): boolean {
  const lists: readonly { sample?: boolean; deletedAt?: string | null }[][] = [
    data.tasks, data.expenses, data.goals, data.debts, data.wallets, data.messGroups, data.syncedContacts,
    data.dailyExpenseSheets, data.cycleBills ?? [], data.cycleIncomes ?? [], data.cyclePayments ?? [],
  ];
  return lists.some((list) => list.some((item) => !item.sample && !item.deletedAt));
}

let running: { since: number; result: Promise<AutoBackupResult | null> } | null = null;

/** Backs up if automatic backup is on and today's is still missing. Null when there was nothing to do. */
export function backUpIfDue(data: AppData, deps: AutoBackupDeps = {}): Promise<AutoBackupResult | null> {
  // Android never gives up on a dead connection, so an hour-old run no longer blocks the next one.
  if (running && Date.now() - running.since < RETRY_AFTER_MS) return running.result;
  const result = (async () => {
    if (!isDriveConfigured(deps.config ?? getDriveConfig()) || !hasOwnRecords(data)) return null;
    if (!isBackupDue(await getBackupStatus(deps.store))) return null;
    return performAutoBackup(data, deps);
  })().finally(() => { if (running?.result === result) running = null; });
  running = { since: Date.now(), result };
  return result;
}

/** What Home says when automatic backup has stopped working, or null. */
export function backupWarning(status: BackupStatus, now = new Date()): string | null {
  if (!status.enabled || !status.lastError) return null;
  const stale = !status.lastSuccess || now.getTime() - Date.parse(status.lastSuccess) > STALE_AFTER_MS;
  if (!status.needsUser && !stale) return null;
  const last = status.lastSuccess
    ? `Last automatic Drive backup: ${toDateStr(new Date(status.lastSuccess))}.`
    : 'Automatic Drive backup has not worked yet.';
  return `${last} ${status.lastError}`;
}
