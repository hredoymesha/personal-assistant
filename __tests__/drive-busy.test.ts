import { sampleData } from '../src/domain/sample';
import { backUpIfDue, backupWarning, getBackupStatus, setAutoBackupConfig } from '../src/services/autoBackup';
import type { DriveConfig } from '../src/services/driveConfig';
import { saveTokens } from '../src/services/googleAuth';
import {
  deleteCloudBackupFile, downloadBackupFile, fetchWithRetry, findOrCreateBackupFolder, listBackupFiles, uploadEncryptedBackupFile,
} from '../src/services/googleDrive';
import type { Vault } from '../src/services/vault';
import { MemoryStore } from '../src/storage/store';

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(() => Promise.resolve(null)),
  setItem: jest.fn(),
  removeItem: jest.fn(),
  getAllKeys: jest.fn(() => Promise.resolve([])),
}));

class MemoryVault implements Vault {
  items = new Map<string, string>();
  async isAvailable() { return true; }
  async get(key: string) { return this.items.get(key) ?? null; }
  async set(key: string, value: string) { this.items.set(key, value); }
  async remove(key: string) { this.items.delete(key); }
}

const BUSY = 'Google Drive is busy. Wait a moment and try again.';
const refusal = (reason: string, message: string, status = 403) =>
  new Response(JSON.stringify({ error: { errors: [{ domain: 'usageLimits', reason, message }], code: status, message } }), { status });
const busy = () => refusal('userRateLimitExceeded', 'User Rate Limit Exceeded');
const answer = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

/** Refuses the first calls, then answers as usual. */
function drive(refuse: () => Response, times: number, body: unknown = { files: [] }) {
  const calls: string[] = [];
  const fetchFn = async (url: string, init?: RequestInit) => {
    calls.push(`${init?.method} ${url}`);
    return calls.length <= times ? refuse() : answer(body);
  };
  return { calls, fetchFn };
}

const waits: number[] = [];
const quick = { sleepFn: async (ms: number) => { waits.push(ms); } };
beforeEach(() => { waits.length = 0; });

describe('Google Drive says "too many requests" with 403', () => {
  it.each([
    ['userRateLimitExceeded', 'User Rate Limit Exceeded'],
    ['rateLimitExceeded', 'Rate Limit Exceeded'],
  ])('%s is tried again after a pause', async (reason, message) => {
    const { calls, fetchFn } = drive(() => refusal(reason, message), 2);
    expect(await listBackupFiles('token', 'folder', fetchFn, quick)).toEqual([]);
    expect(calls).toHaveLength(3);
    expect(waits).toHaveLength(2);
    expect(waits[0]).toBeGreaterThanOrEqual(500);
    expect(waits[1]).toBeGreaterThanOrEqual(1000);
  });

  it.each([
    ['403', () => busy()],
    ['403 that mentions a quota', () => refusal('rateLimitExceeded', "Quota exceeded for quota metric 'Queries'")],
    ['429', () => refusal('rateLimitExceeded', 'Rate Limit Exceeded', 429)],
    ['429 without a reason', () => new Response('', { status: 429 })],
  ])('says so in plain words when it stays busy: %s', async (_name, refuse) => {
    const { calls, fetchFn } = drive(refuse, 99);
    await expect(listBackupFiles('token', 'folder', fetchFn, quick)).rejects.toMatchObject({ kind: 'rate_limited', message: BUSY });
    expect(calls).toHaveLength(3);
  });

  it('is waited for by every kind of request', async () => {
    const requests: ((fetchFn: any) => Promise<unknown>)[] = [
      (f) => findOrCreateBackupFolder('token', 'Backups', f, quick),
      (f) => uploadEncryptedBackupFile('token', 'a.json', 'text', 'folder', f, undefined, quick, undefined, 'abc', 'given1'),
      (f) => downloadBackupFile('token', 'given1', f, undefined, quick),
      (f) => deleteCloudBackupFile('token', 'given1', f, quick),
    ];
    for (const request of requests) {
      const { fetchFn } = drive(busy, 1, { files: [{ id: 'folder' }] });
      await expect(request(fetchFn)).resolves.not.toThrow();
    }
  });

  it('does not keep the user waiting when Google asks for a long pause', async () => {
    for (const status of [403, 429, 503]) {
      const { calls, fetchFn } = drive(() => new Response(
        JSON.stringify({ error: { errors: [{ reason: 'rateLimitExceeded' }] } }), { status, headers: { 'Retry-After': '3600' } },
      ), 99);
      await expect(listBackupFiles('token', 'folder', fetchFn, quick)).rejects.toMatchObject({ status });
      expect(calls).toHaveLength(1);
    }
    expect(waits).toEqual([]);

    const { fetchFn } = drive(() => new Response('', { status: 429, headers: { 'Retry-After': '30' } }), 1);
    expect(await listBackupFiles('token', 'folder', fetchFn, quick)).toEqual([]);
    expect(waits).toEqual([30_000]);
  });

  it('leaves the answer readable for the caller', async () => {
    const res = await fetchWithRetry('https://example.com', {}, async () => busy(), quick);
    expect(res.status).toBe(403);
    expect(await res.text()).toContain('userRateLimitExceeded');
  });
});

describe('every other 403', () => {
  it.each([
    ['no permission', () => refusal('insufficientPermissions', 'Insufficient Permission'), 'forbidden', 'Insufficient Permission'],
    ['no access to the file', () => refusal('appNotAuthorizedToFile', 'The user has not granted the app access'), 'forbidden', 'The user has not granted the app access'],
    ['the daily limit of the app', () => refusal('dailyLimitExceeded', 'Daily Limit Exceeded'), 'forbidden', 'Daily Limit Exceeded'],
    ['a full Drive', () => refusal('storageQuotaExceeded', 'The limit is reached.'), 'quota_exceeded', 'Your Google Drive is full. Free up space and try again.'],
    ['an empty answer', () => new Response('', { status: 403 }), 'forbidden', 'Insufficient permissions to perform this operation on Google Drive.'],
    ['a page instead of JSON', () => new Response('<html>rateLimitExceeded</html>', { status: 403 }), 'forbidden', 'Insufficient permissions to perform this operation on Google Drive.'],
    ['JSON without details', () => new Response('null', { status: 403 }), 'forbidden', 'Insufficient permissions to perform this operation on Google Drive.'],
  ])('is not tried again: %s', async (_name, refuse, kind, message) => {
    const { calls, fetchFn } = drive(refuse, 99);
    await expect(listBackupFiles('token', 'folder', fetchFn, quick)).rejects.toMatchObject({ kind, message });
    expect(calls).toHaveLength(1);
    expect(waits).toHaveLength(0);
  });
});

describe('the automatic backup while Drive is busy', () => {
  const config: DriveConfig = {
    clientId: 'id', redirectUri: 'uri', folderName: 'Personal Assistant Backups', enableFullDriveScope: false,
    retention: { enabled: true, maxBackups: 5 },
  };

  async function run(refuse: () => Response) {
    const vault = new MemoryVault();
    const store = new MemoryStore();
    await saveTokens({ accessToken: 'token', refreshToken: 'refresh', expiresAt: Date.now() + 3_600_000, scope: '', tokenType: 'Bearer' }, vault);
    await setAutoBackupConfig(true, 'river stone lamp 42', vault, store);
    const yesterday = new Date(Date.now() - 26 * 3_600_000).toISOString();
    await store.setItem('aio.backup.status', JSON.stringify({ enabled: true, source: 'phone-1', lastSuccess: yesterday }));
    const data = sampleData('2026-12-29');
    data.expenses[0] = { ...data.expenses[0], sample: false };
    const result = await backUpIfDue(data, { vault, store, config, fetchFn: async () => refuse() });
    return { result, status: await getBackupStatus(store) };
  }

  it('does not ask the user for anything and tries again later', async () => {
    const { result, status } = await run(busy);
    expect(result).toEqual({ status: 'error', error: BUSY });
    expect(status).toMatchObject({ enabled: true, needsUser: false, lastError: BUSY });
    expect(status.retryAfter).not.toBeNull();
    expect(backupWarning(status)).toBeNull();
  });

  it('still asks when the permission is really missing', async () => {
    const { status } = await run(() => refusal('insufficientPermissions', 'Insufficient Permission'));
    expect(status.needsUser).toBe(true);
    expect(backupWarning(status)).toContain('Insufficient Permission');
  });
});
