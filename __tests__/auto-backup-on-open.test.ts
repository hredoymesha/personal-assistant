import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { sampleData } from '../src/domain/sample';
import { emptyData, type AppData } from '../src/domain/types';
import {
  AUTOBACKUP_KEY_KEY,
  AUTOBACKUP_PASSPHRASE_KEY,
  INITIAL_BACKUP_STATUS,
  backUpIfDue,
  backupWarning,
  getBackupStatus,
  hasOwnRecords,
  isBackupDue,
  onBackupStatus,
  recordBackupStatus,
  setAutoBackupConfig,
  type BackupStatus,
} from '../src/services/autoBackup';
import { eraseDeviceData } from '../src/services/eraseDevice';
import type { DriveConfig } from '../src/services/driveConfig';
import { getStoredTokens, saveTokens } from '../src/services/googleAuth';
import { enforceRetentionPolicy } from '../src/services/googleDrive';
import type { Vault } from '../src/services/vault';
import { unlockEncryptedBackup } from '../src/storage/backup';
import { MemoryStore } from '../src/storage/store';

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(() => Promise.resolve(null)),
  setItem: jest.fn(),
  removeItem: jest.fn(),
  getAllKeys: jest.fn(() => Promise.resolve([])),
}));

const PASS = 'river stone lamp 42';
const config: DriveConfig = {
  clientId: 'id', redirectUri: 'uri', folderName: 'Personal Assistant Backups', enableFullDriveScope: false,
  retention: { enabled: true, maxBackups: 5 },
};

class MemoryVault implements Vault {
  mem = new Map<string, string>();
  async isAvailable() { return true; }
  async set(k: string, v: string) { this.mem.set(k, v); }
  async get(k: string) { return this.mem.get(k) ?? null; }
  async remove(k: string) { this.mem.delete(k); }
}

interface StoredFile { id: string; name: string; createdTime: string; body: string; appProperties: Record<string, string> }

/** Just enough of Google Drive: one folder, uploads, listing and deleting. */
class FakeDrive {
  files: StoredFile[] = [];
  uploads = 0;
  calls = 0;
  fail: ((url: string) => Response | Error | null) | null = null;
  beforeUpload: (() => Promise<void>) | null = null;

  add(name: string, appProperties: Record<string, string> = { owner: 'aio' }) {
    const n = this.files.length + 1;
    this.files.push({ id: `file${n}-${name}`, name, body: '', appProperties, createdTime: new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString() });
  }

  fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    this.calls++;
    const failure = this.fail?.(url);
    if (failure instanceof Error) throw failure;
    if (failure) return failure;
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    if (url.includes('/upload/drive/v3/files')) {
      await this.beforeUpload?.();
      const parts = String(init?.body).split('\r\n');
      const meta = JSON.parse(parts[3]);
      this.uploads++;
      this.add(meta.name, meta.appProperties);
      this.files[this.files.length - 1].body = parts[7];
      return json({ id: this.files[this.files.length - 1].id, name: meta.name });
    }
    if (init?.method === 'DELETE') {
      this.files = this.files.filter((f) => !url.endsWith(`/${f.id}`));
      return new Response(null, { status: 204 });
    }
    if (decodeURIComponent(url).includes('in parents')) return json({ files: [...this.files].reverse() });
    return json({ files: [{ id: 'folder', name: 'Personal Assistant Backups' }] });
  };
}

function ownData(): AppData {
  const d = sampleData('2026-12-17');
  return { ...d, expenses: d.expenses.map((e, i) => (i === 0 ? { ...e, id: 'mine', sample: false, note: 'rice' } : e)) };
}

let vault: MemoryVault;
let store: MemoryStore;
let drive: FakeDrive;
const run = (data = ownData()) => backUpIfDue(data, { vault, store, config, fetchFn: drive.fetch });
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

beforeEach(async () => {
  vault = new MemoryVault();
  store = new MemoryStore();
  drive = new FakeDrive();
  await saveTokens({ accessToken: 'token', refreshToken: 'refresh', expiresAt: Date.now() + 3_600_000, scope: '', tokenType: 'Bearer' }, vault);
  await setAutoBackupConfig(true, PASS, vault, store);
});

describe('backup when the app opens', () => {
  it('makes one backup a day, and it opens with the passphrase', async () => {
    expect((await run())?.status).toBe('success');
    expect(await run()).toBeNull();
    expect(drive.uploads).toBe(1);
    const opened = await unlockEncryptedBackup(drive.files[0].body, PASS);
    expect(opened.ok && opened.data.expenses.some((e) => e.note === 'rice')).toBe(true);

    await recordBackupStatus({ lastSuccess: daysAgo(1) }, store);
    expect((await run())?.status).toBe('success');
    expect(drive.uploads).toBe(2);
  });

  it('makes only one when the app comes to the front twice in a row', async () => {
    const results = await Promise.all([run(), run(), run()]);
    expect(results.every((r) => r?.status === 'success')).toBe(true);
    expect(drive.uploads).toBe(1);
  });

  it('starts again an hour after a connection that never answered', async () => {
    const hangs = () => new Promise<Response>(() => {});
    void backUpIfDue(ownData(), { vault, store, config, fetchFn: hangs });
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now + 61 * 60_000);
    try {
      await saveTokens({ accessToken: 'token', refreshToken: 'refresh', expiresAt: now + 7_200_000, scope: '', tokenType: 'Bearer' }, vault);
      expect((await run())?.status).toBe('success');
    } finally {
      clock.mockRestore();
    }
    expect(drive.uploads).toBe(1);
  });

  it('does nothing while the switch is off or Drive is not set up', async () => {
    await setAutoBackupConfig(false, undefined, vault, store);
    expect(await run()).toBeNull();
    await setAutoBackupConfig(true, PASS, vault, store);
    expect(await backUpIfDue(ownData(), { vault, store, config: { ...config, clientId: '' }, fetchFn: drive.fetch })).toBeNull();
    expect(drive.calls).toBe(0);
  });

  it('does not back up an empty app or sample data', async () => {
    expect(await run(emptyData())).toBeNull();
    expect(await run(sampleData('2026-12-17'))).toBeNull();
    expect(drive.calls).toBe(0);
    expect(hasOwnRecords({ ...emptyData(), tasks: [{ ...ownData().tasks[0], sample: false, deletedAt: '2026-12-01' }] })).toBe(false);
    expect(hasOwnRecords(ownData())).toBe(true);
  });

  it('does not upload once the switch is turned off half way', async () => {
    let folderAsked = false;
    drive.fail = () => { folderAsked = true; return null; };
    const going = run();
    while (!folderAsked) await new Promise((r) => setTimeout(r, 5));
    await setAutoBackupConfig(false, undefined, vault, store);
    expect((await going)?.status).toBe('skipped');
    expect(drive.uploads).toBe(0);
    expect((await getBackupStatus(store)).enabled).toBe(false);
    expect(await vault.get(AUTOBACKUP_PASSPHRASE_KEY)).toBeNull();
    expect(await vault.get(AUTOBACKUP_KEY_KEY)).toBeNull();
  });

  it('stays off when turned off during the upload', async () => {
    drive.beforeUpload = () => setAutoBackupConfig(false, undefined, vault, store);
    await run();
    const status = await getBackupStatus(store);
    expect(status.enabled).toBe(false);
    expect(status.lastError).toBeNull();
  });
});

it('keeps every character, Bangla and emoji too, and sends the right checksum', async () => {
  const data = ownData();
  data.expenses[0] = { ...data.expenses[0], note: 'রিকশা ভাড়া 😀 "৫৫"' };
  await backUpIfDue(data, { store, vault, config, fetchFn: drive.fetch });
  const opened = await unlockEncryptedBackup(drive.files[0].body, PASS);
  expect(opened.ok && opened.data.expenses[0].note).toBe('রিকশা ভাড়া 😀 "৫৫"');
  expect(drive.files[0].appProperties.sha256).toBe(createHash('sha256').update(drive.files[0].body).digest('hex'));
});

describe('the saved key', () => {
  const nextDay = () => recordBackupStatus({ lastSuccess: daysAgo(1) }, store);
  const header = (i: number) => JSON.parse(drive.files[i].body);

  it('is made once, with a new nonce every day, and every backup opens with the passphrase', async () => {
    await run(); await nextDay(); await run();
    expect(header(1).kdf.salt).toBe(header(0).kdf.salt);
    expect(header(1).cipher.nonce).not.toBe(header(0).cipher.nonce);
    expect((await unlockEncryptedBackup(drive.files[1].body, PASS)).ok).toBe(true);
    expect((await unlockEncryptedBackup(drive.files[1].body, 'some other words')).ok).toBe(false);
  });

  it('is never used with another passphrase or when it is damaged', async () => {
    await run();
    const old = await vault.get(AUTOBACKUP_KEY_KEY);
    await setAutoBackupConfig(true, 'a new passphrase 7', vault, store);
    expect(await vault.get(AUTOBACKUP_KEY_KEY)).toBeNull();

    await vault.set(AUTOBACKUP_KEY_KEY, old!);
    await nextDay(); await run();
    expect((await unlockEncryptedBackup(drive.files[1].body, 'a new passphrase 7')).ok).toBe(true);

    for (const broken of ['{', '{}', JSON.stringify({ ...JSON.parse(old!), key: 'AAAA' })]) {
      await vault.set(AUTOBACKUP_KEY_KEY, broken);
      await nextDay();
      expect((await run())?.status).toBe('success');
    }
    expect((await unlockEncryptedBackup(drive.files[4].body, 'a new passphrase 7')).ok).toBe(true);
  }, 20_000);

  it('goes away with the switch and with "Delete all my data"', async () => {
    await run();
    expect(await vault.get(AUTOBACKUP_KEY_KEY)).not.toBeNull();
    await setAutoBackupConfig(false, undefined, vault, store);
    expect(await vault.get(AUTOBACKUP_KEY_KEY)).toBeNull();

    await setAutoBackupConfig(true, PASS, vault, store);
    await nextDay(); await run();
    await eraseDeviceData({ store, vault, fetchFn: drive.fetch });
    expect([...vault.mem.keys()]).toEqual([]);
    expect(await getBackupStatus(store)).toEqual(INITIAL_BACKUP_STATUS);
  });
});

describe('cleaning up old backups', () => {
  it('keeps five of its own and never touches any other file', async () => {
    drive.add('by-hand-1'); drive.add('by-hand-2');
    drive.add('old-phone', { owner: 'aio', autoSource: 'phone_old' });
    drive.add('holiday.jpg', {});
    for (let day = 0; day < 8; day++) {
      await recordBackupStatus({ lastSuccess: daysAgo(1) }, store);
      expect((await run())?.status).toBe('success');
    }
    const source = (await getBackupStatus(store)).source!;
    expect(drive.files.filter((f) => f.appProperties.autoSource === source)).toHaveLength(5);
    expect(drive.files.map((f) => f.name)).toEqual(expect.arrayContaining(['by-hand-1', 'by-hand-2', 'old-phone', 'holiday.jpg']));
    expect(drive.files).toHaveLength(9);
  }, 60_000);

  it('a backup made by hand pushes out only older ones made by hand', async () => {
    for (let i = 1; i <= 7; i++) drive.add(`by-hand-${i}`);
    for (let i = 1; i <= 5; i++) drive.add(`auto-${i}`, { owner: 'aio', autoSource: 'phone_a' });
    await enforceRetentionPolicy('token', 'folder', 5, drive.fetch, undefined, config, null);
    expect(drive.files.filter((f) => f.name.startsWith('auto-'))).toHaveLength(5);
    expect(drive.files.map((f) => f.name).filter((n) => n.startsWith('by-hand'))).toEqual(['by-hand-3', 'by-hand-4', 'by-hand-5', 'by-hand-6', 'by-hand-7']);
  });
});

describe('when it fails', () => {
  it('says nothing about being offline until three days have passed, and waits an hour', async () => {
    await recordBackupStatus({ lastSuccess: daysAgo(1) }, store);
    drive.fail = () => new TypeError('Network request failed');
    expect((await run())?.status).toBe('error');
    let status = await getBackupStatus(store);
    expect(status.lastError).toContain('Could not reach Google Drive');
    expect(backupWarning(status)).toBeNull();
    expect(await run()).toBeNull();

    expect(isBackupDue(status, new Date(Date.now() + 61 * 60_000))).toBe(true);
    status = { ...status, lastSuccess: daysAgo(4) };
    expect(backupWarning(status)).toContain('Last automatic Drive backup: ');
  }, 20_000);

  it('asks to connect again when Google ended the sign-in, and keeps the passphrase for that', async () => {
    drive.fail = () => new Response('{}', { status: 401 });
    expect((await run())?.status).toBe('error');
    const status = await getBackupStatus(store);
    expect(backupWarning(status)).toContain('Connect it again in Settings');
    expect(await getStoredTokens(vault)).toBeNull();
    expect(status.enabled).toBe(true);
    expect(await vault.get(AUTOBACKUP_PASSPHRASE_KEY)).toBe(PASS);
  });

  it('tells offline from signed out when the sign-in needs renewing', async () => {
    const expired = { accessToken: 'old', refreshToken: 'refresh', expiresAt: Date.now() - 1000, scope: '', tokenType: 'Bearer' };
    await saveTokens(expired, vault);
    drive.fail = () => new TypeError('Network request failed');
    await run();
    expect((await getBackupStatus(store)).needsUser).toBe(false);

    await recordBackupStatus({ retryAfter: null }, store);
    drive.fail = () => new Response('{"error":"invalid_grant"}', { status: 400 });
    await run();
    const status = await getBackupStatus(store);
    expect(status.needsUser).toBe(true);
    expect(status.lastError).toContain('signed out');
  });

  it('reports a full Drive and a lost passphrase, and a later success clears it', async () => {
    drive.fail = (url) => (url.includes('/upload/')
      ? new Response(JSON.stringify({ error: { errors: [{ reason: 'storageQuotaExceeded' }] } }), { status: 403 }) : null);
    await run();
    expect(backupWarning(await getBackupStatus(store))).toContain('Google Drive is full');

    drive.fail = null;
    await recordBackupStatus({ retryAfter: null }, store);
    await run();
    expect((await getBackupStatus(store)).lastError).toBeNull();

    await vault.remove(AUTOBACKUP_PASSPHRASE_KEY);
    await recordBackupStatus({ lastSuccess: null }, store);
    await run();
    expect(backupWarning(await getBackupStatus(store))).toContain('passphrase is no longer on this phone');
  });
});

describe('when it is due', () => {
  const on: BackupStatus = { ...INITIAL_BACKUP_STATUS, enabled: true };
  it('goes by the calendar day, so a slightly earlier opening still counts', () => {
    const evening = new Date(2026, 11, 16, 23, 50).toISOString();
    expect(isBackupDue({ ...on, lastSuccess: evening }, new Date(2026, 11, 16, 23, 59))).toBe(false);
    expect(isBackupDue({ ...on, lastSuccess: evening }, new Date(2026, 11, 17, 0, 5))).toBe(true);
    expect(isBackupDue(INITIAL_BACKUP_STATUS)).toBe(false);
  });

  it('is not stuck after the phone clock was wrong', () => {
    const now = new Date(2026, 11, 17, 9, 0);
    expect(isBackupDue({ ...on, lastSuccess: new Date(2030, 0, 1).toISOString(), retryAfter: new Date(2030, 0, 1).toISOString() }, now)).toBe(true);
  });

  it('reads a status saved by an older version', async () => {
    await store.setItem('aio.backup.status', JSON.stringify({ enabled: true, lastAttempt: null, lastSuccess: null, lastError: null }));
    expect(await getBackupStatus(store)).toEqual(on);
  });
});

it('tells open screens about a change until they stop listening', async () => {
  const seen: boolean[] = [];
  const stop = onBackupStatus((s) => seen.push(s.enabled));
  await setAutoBackupConfig(false, undefined, vault, store);
  stop();
  await setAutoBackupConfig(true, PASS, vault, store);
  expect(seen).toEqual([false]);
});

it('starts from the app root and warns on Home', () => {
  const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');
  expect(read('src/app/_layout.tsx')).toContain('<AutoBackup />');
  expect(read('src/app/index.tsx')).toContain('<BackupWarning />');
});
