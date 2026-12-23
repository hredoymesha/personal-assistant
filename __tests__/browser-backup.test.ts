import { webcrypto } from 'crypto';
import { decryptBackup, encryptBackup } from '../src/crypto/backup';
import { sampleData } from '../src/domain/sample';
import type { AppData } from '../src/domain/types';
import { backUpByTap, getBackupStatus, isTapBackupDue, recordBackupStatus, setAutoBackupConfig, type TapBackupDeps } from '../src/services/autoBackup';
import { browserBackupKey as onPhone, type BrowserBackupKey } from '../src/services/browserBackupKey';
import { browserBackupKey } from '../src/services/browserBackupKey.web';
import { eraseDeviceData } from '../src/services/eraseDevice';
import type { DriveConfig } from '../src/services/driveConfig';
import { getStoredTokens, requestGoogleIdentityToken, saveTokens, type GoogleTokens } from '../src/services/googleAuth';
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
const key = browserBackupKey as BrowserBackupKey;
const config: DriveConfig = {
  clientId: 'id', redirectUri: 'uri', folderName: 'Personal Assistant Backups', enableFullDriveScope: false,
  retention: { enabled: true, maxBackups: 5 },
};
const token = (expiresAt = Date.now() + 3_600_000): GoogleTokens => ({ accessToken: 'token', expiresAt, scope: 's', tokenType: 'Bearer' });

class MemoryVault implements Vault {
  mem = new Map<string, string>();
  async isAvailable() { return true; }
  async set(k: string, v: string) { this.mem.set(k, v); }
  async get(k: string) { return this.mem.get(k) ?? null; }
  async remove(k: string) { this.mem.delete(k); }
}

/** One object store of IndexedDB. */
function fakeIndexedDb() {
  const rows = new Map<string, unknown>();
  const request = <T>(result: T) => {
    const req: { result: T; onsuccess?: () => void; onupgradeneeded?: () => void } = { result };
    queueMicrotask(() => { req.onupgradeneeded?.(); req.onsuccess?.(); });
    return req;
  };
  const objectStore = () => ({
    put: (value: unknown, id: string) => { rows.set(id, value); return { result: id }; },
    get: (id: string) => ({ result: rows.get(id) }),
    delete: (id: string) => { rows.delete(id); return { result: undefined }; },
  });
  const db = {
    createObjectStore: () => {},
    close: () => {},
    transaction: () => {
      const tx: { objectStore: typeof objectStore; oncomplete?: () => void } = { objectStore };
      setTimeout(() => tx.oncomplete?.(), 0);
      return tx;
    },
  };
  return { rows, open: () => request(db) };
}

interface DriveFile { id: string; name: string; createdTime: string; body: string; appProperties: Record<string, string> }

function fakeDrive() {
  const drive = {
    files: [] as DriveFile[],
    answer: null as ((url: string) => Response | Error | null) | null,
    beforeUpload: null as (() => Promise<void>) | null,
    add: (name: string, appProperties: Record<string, string>, body = '') => {
      const n = drive.files.length + 1;
      drive.files.push({ id: `${name}-${n}`, name, body, appProperties, createdTime: new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString() });
      return drive.files[n - 1];
    },
    fetch: async (url: string, init?: RequestInit): Promise<Response> => {
      const special = drive.answer?.(url);
      if (special instanceof Error) throw special;
      if (special) return special;
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
      if (url.includes('/upload/drive/v3/files')) {
        await drive.beforeUpload?.();
        const parts = String(init?.body).split('\r\n');
        const meta = JSON.parse(parts[3]);
        return json({ id: drive.add(meta.name, meta.appProperties, parts[7]).id, name: meta.name });
      }
      if (init?.method === 'DELETE') {
        drive.files = drive.files.filter((f) => !url.endsWith(`/${f.id}`));
        return new Response(null, { status: 204 });
      }
      if (decodeURIComponent(url).includes('in parents')) return json({ files: [...drive.files].reverse() });
      return json({ files: [{ id: 'folder', name: 'Personal Assistant Backups' }] });
    },
  };
  return drive;
}

function ownData(note = 'rice'): AppData {
  const d = sampleData('2026-12-23');
  return { ...d, expenses: d.expenses.map((e, i) => (i === 0 ? { ...e, id: 'mine', sample: false, note } : e)) };
}

const names = ['indexedDB', 'crypto', 'navigator'] as const;
const originals = names.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
let idb: ReturnType<typeof fakeIndexedDb>;
let vault: MemoryVault;
let store: MemoryStore;
let drive: ReturnType<typeof fakeDrive>;
let signIn: jest.Mock;
let deps: TapBackupDeps;

beforeEach(() => {
  idb = fakeIndexedDb();
  for (const [name, value] of [['indexedDB', idb], ['crypto', webcrypto], ['navigator', {}]] as const) {
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  vault = new MemoryVault();
  store = new MemoryStore();
  drive = fakeDrive();
  signIn = jest.fn(async () => token());
  deps = { vault, store, config, fetchFn: drive.fetch, browserKey: key, signIn };
});
afterEach(() => {
  names.forEach((name, i) => {
    const original = originals[i];
    if (original) Object.defineProperty(globalThis, name, original);
    else delete (globalThis as Record<string, unknown>)[name];
  });
});

const turnOn = (pass = PASS) => setAutoBackupConfig(true, pass, vault, store, key);
const turnOff = () => setAutoBackupConfig(false, undefined, vault, store, key);
const tap = (data = ownData()) => backUpByTap(async () => data, deps);

describe('the key a browser keeps', () => {
  it('cannot be read out, and nothing else is kept', async () => {
    await turnOn();
    const saved = idb.rows.get('daily') as { salt: Uint8Array; key: CryptoKey };
    expect(Object.keys(saved)).toEqual(['salt', 'key']);
    expect(saved.key.extractable).toBe(false);
    await expect(webcrypto.subtle.exportKey('raw', saved.key as never)).rejects.toThrow();
    expect(vault.mem.size).toBe(0);
    expect(JSON.stringify(await store.getItem('aio.backup.status'))).not.toContain(PASS);
  });

  it('makes files that open with the passphrase and with no other', async () => {
    await key.make('নদী পাথর ﬁne lamp ৪২');
    const keptKey = (await key.load())!;
    const random = { bytes: (n: number) => webcrypto.getRandomValues(new Uint8Array(n)) };
    const file = await encryptBackup('{"চা":"☕"}', '', { random, schemaVersion: 1, keptKey });
    expect(await decryptBackup(file, 'নদী পাথর fine lamp ৪২')).toMatchObject({ ok: true, plaintext: '{"চা":"☕"}' });
    expect(await decryptBackup(file, `${PASS}!`)).toMatchObject({ ok: false, reason: 'wrong_passphrase' });
    const again = await encryptBackup('{"চা":"☕"}', '', { random, schemaVersion: 1, keptKey });
    expect(JSON.parse(again).cipher.nonce).not.toBe(JSON.parse(file).cipher.nonce);
  });

  it('still wants a passphrase when there is no kept key', async () => {
    await expect(encryptBackup('{}', '', { random: { bytes: (n) => new Uint8Array(n) }, schemaVersion: 1 })).rejects.toThrow('at least 12');
  });

  it('is refused where the browser has no safe place for it, and the switch stays off', async () => {
    const refuse = () => { throw new DOMException('The object could not be cloned.', 'DataCloneError'); };
    for (const [name, value] of [['indexedDB', { open: refuse }], ['crypto', {}]] as const) {
      Object.defineProperty(globalThis, name, { configurable: true, value });
      await expect(turnOn()).rejects.toThrow('Back up by hand here.');
      expect((await getBackupStatus(store)).enabled).toBe(false);
    }
  });

  it('can be turned off even when the browser storage fails', async () => {
    await turnOn();
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: { open: () => { throw new Error('blocked'); } } });
    await turnOff();
    expect((await getBackupStatus(store)).enabled).toBe(false);
  });

  it('is gone after turning off and after Delete all my data', async () => {
    await turnOn();
    await turnOff();
    expect(idb.rows.size).toBe(0);
    await turnOn();
    await eraseDeviceData({ store, vault, fetchFn: drive.fetch, browserKey: key, clearCache: () => true });
    expect(idb.rows.size).toBe(0);
    expect((await getBackupStatus(store)).enabled).toBe(false);
  });

  it('is not used on the phone', () => { expect(onPhone).toBeNull(); });
});

it('can try the Google sign-in again after its script failed to load', async () => {
  const page = new Map<string, { id: string; onload?: () => void; onerror?: () => void; remove: () => void }>();
  let online = false;
  const names = ['document', 'google'] as const;
  const before = names.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
  const google = { accounts: { oauth2: { initTokenClient: (c: { callback: (r: object) => void }) => ({ requestAccessToken: () => c.callback({ access_token: 'token' }) }) } } };
  Object.defineProperty(globalThis, 'google', { configurable: true, writable: true, value: undefined });
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      getElementById: (id: string) => { const found = page.get(id); return found && { ...found, addEventListener: () => {} }; },
      createElement: () => { const el = { id: '', remove: () => { page.delete(el.id); } }; return el; },
      head: { appendChild: (el: { id: string; onload?: () => void; onerror?: () => void; remove: () => void }) => {
        page.set(el.id, el);
        queueMicrotask(() => { if (online) { Object.assign(globalThis, { google }); el.onload?.(); } else el.onerror?.(); });
      } },
    },
  });
  try {
    await expect(requestGoogleIdentityToken('id', 's', '')).rejects.toThrow('Could not load Google sign-in.');
    online = true;
    const second = await Promise.race([requestGoogleIdentityToken('id', 's', ''), new Promise((resolve) => { setTimeout(() => resolve('still waiting'), 200); })]);
    expect(second).toMatchObject({ accessToken: 'token' });
  } finally {
    names.forEach((name, i) => { const d = before[i]; if (d) Object.defineProperty(globalThis, name, d); else delete (globalThis as Record<string, unknown>)[name]; });
  }
});

describe('a tap on Back up', () => {
  it('signs in, uploads one backup that restores, and is not due again that day', async () => {
    await turnOn();
    expect(isTapBackupDue(await getBackupStatus(store))).toBe(true);
    expect(await tap()).toMatchObject({ status: 'success' });
    expect(signIn).toHaveBeenCalledTimes(1);
    expect(drive.files).toHaveLength(1);
    expect(drive.files[0].appProperties.autoSource).toMatch(/^web/);
    const opened = await unlockEncryptedBackup(drive.files[0].body, PASS);
    expect(opened.ok && opened.data.expenses.find((e) => e.id === 'mine')?.note).toBe('rice');
    const status = await getBackupStatus(store);
    expect(isTapBackupDue(status)).toBe(false);
    expect(isTapBackupDue(status, new Date(Date.now() + 86_400_000))).toBe(true);
  });

  it('does not ask Google again while the sign-in is good, and does once it ran out', async () => {
    await turnOn();
    await saveTokens(token(), vault);
    await tap();
    expect(signIn).not.toHaveBeenCalled();
    await recordBackupStatus({ lastSuccess: null }, store);
    await saveTokens(token(Date.now() - 1000), vault);
    await tap();
    expect(signIn).toHaveBeenCalledTimes(1);
  });

  it('changes nothing when the sign-in window is closed', async () => {
    await turnOn();
    const before = await getBackupStatus(store);
    signIn.mockRejectedValue(new Error('Google sign-in was closed before it finished.'));
    expect(await tap()).toEqual({ status: 'error', error: 'Google sign-in was closed before it finished.' });
    expect(await getBackupStatus(store)).toEqual(before);
    expect(drive.files).toHaveLength(0);
  });

  it('reads the data only after the sign-in, so a change made meanwhile is in the backup', async () => {
    await turnOn();
    let note = 'before';
    signIn.mockImplementation(async () => { note = 'after'; return token(); });
    await backUpByTap(async () => ownData(note), deps);
    const opened = await unlockEncryptedBackup(drive.files[0].body, PASS);
    expect(opened.ok && opened.data.expenses.find((e) => e.id === 'mine')?.note).toBe('after');
  });

  it('leaves an empty app and one with only sample data alone', async () => {
    await turnOn();
    expect(await tap(sampleData('2026-12-23'))).toBeNull();
    expect(drive.files).toHaveLength(0);
  });

  it('makes one backup from two taps', async () => {
    await turnOn();
    await Promise.all([tap(), tap()]);
    expect(drive.files).toHaveLength(1);
  });

  it('finds nothing to do when another tab was first', async () => {
    await turnOn();
    signIn.mockImplementation(async () => { await recordBackupStatus({ lastSuccess: new Date().toISOString() }, store); return token(); });
    expect(await tap()).toBeNull();
    expect(drive.files).toHaveLength(0);
  });

  it('stays due after a failed try, without a wait', async () => {
    await turnOn();
    drive.answer = () => new TypeError('Failed to fetch');
    expect(await tap()).toEqual({ status: 'error', error: 'Could not reach Google Drive. Check the internet and try again.' });
    expect(isTapBackupDue(await getBackupStatus(store))).toBe(true);
    drive.answer = null;
    expect(await tap()).toMatchObject({ status: 'success' });
  });

  it('asks to sign in on the next tap when Google refuses the old sign-in', async () => {
    await turnOn();
    await saveTokens(token(), vault);
    drive.answer = () => new Response('{}', { status: 401 });
    expect(await tap()).toEqual({ status: 'error', error: 'Google Drive sign-in expired. Try again.' });
    expect(await getStoredTokens(vault)).toBeNull();
    expect((await getBackupStatus(store)).needsUser).toBe(false);
    drive.answer = null;
    expect(await tap()).toMatchObject({ status: 'success' });
    expect(signIn).toHaveBeenCalledTimes(1);
  });

  it('says so when the browser has lost the key, before any sign-in', async () => {
    await turnOn();
    idb.rows.clear();
    expect(await tap()).toMatchObject({ status: 'error', error: expect.stringContaining('no longer in this browser') });
    expect(signIn).not.toHaveBeenCalled();
    expect((await getBackupStatus(store)).needsUser).toBe(true);
  });

  it('uploads nothing when it is turned off, or given another passphrase, meanwhile', async () => {
    for (const change of [turnOff, () => turnOn('another long passphrase')]) {
      await turnOn();
      const load = key.load;
      const spy = jest.spyOn(key, 'load').mockImplementation(async () => {
        const kept = await load();
        return kept && { ...kept, seal: async (...args) => { const text = await kept.seal(...args); await change(); return text; } };
      });
      expect(await tap()).toMatchObject({ status: 'skipped' });
      spy.mockRestore();
      expect(drive.files).toHaveLength(0);
    }
  });

  it('cleans up only this browser\'s own backups', async () => {
    await turnOn();
    for (let i = 0; i < 6; i++) drive.add(`phone${i}`, { owner: 'aio', autoSource: 'phone-1' });
    for (let i = 0; i < 6; i++) drive.add(`hand${i}`, { owner: 'aio' });
    for (let i = 0; i < 7; i++) {
      await recordBackupStatus({ lastSuccess: null }, store);
      expect(await tap()).toMatchObject({ status: 'success' });
    }
    const left = (test: (f: DriveFile) => boolean) => drive.files.filter(test).length;
    expect(left((f) => f.name.startsWith('phone'))).toBe(6);
    expect(left((f) => f.name.startsWith('hand'))).toBe(6);
    expect(left((f) => /^web/.test(f.appProperties.autoSource ?? ''))).toBe(5);
  });
});
