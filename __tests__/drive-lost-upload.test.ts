import { sampleData } from '../src/domain/sample';
import { backUpIfDue, setAutoBackupConfig } from '../src/services/autoBackup';
import type { DriveConfig } from '../src/services/driveConfig';
import { saveTokens } from '../src/services/googleAuth';
import { enforceRetentionPolicy, reserveFileId, uploadEncryptedBackupFile } from '../src/services/googleDrive';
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

interface Stored { id: string; name: string; body: string; createdTime: string; appProperties: Record<string, string> }

/** A Drive that keeps the file but can lose the answer, and refuses an id it already has. */
class ForgetfulDrive {
  files: Stored[] = [];
  uploads = 0;
  loseAnswers = 0;
  failWith: number[] = [];
  idAnswer: (() => Response) | null = null;
  ids = 0;

  seed(count: number, appProperties: Record<string, string>) {
    for (let i = 1; i <= count; i++) this.store(`old${i}`, `old${i}.json`, '', appProperties);
  }

  store(id: string, name: string, body: string, appProperties: Record<string, string>) {
    this.files.unshift({ id, name, body, appProperties, createdTime: new Date(Date.UTC(2026, 0, 1, 0, this.files.length)).toISOString() });
  }

  fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url.includes('/files/generateIds')) return this.idAnswer ? this.idAnswer() : json({ ids: [`given${++this.ids}`] });
    if (url.includes('/upload/drive/v3/files')) {
      this.uploads++;
      const parts = String(init?.body).split('\r\n');
      const meta = JSON.parse(parts[3]);
      if (meta.id && this.files.some((f) => f.id === meta.id)) {
        return json({ error: { code: 409, message: 'A file already exists with the provided ID.', errors: [{ reason: 'fileIdInUse' }] } }, 409);
      }
      const id = meta.id ?? `drive${this.uploads}`;
      this.store(id, meta.name, parts[7], meta.appProperties);
      if (this.loseAnswers > 0) {
        this.loseAnswers--;
        throw new TypeError('Network request failed');
      }
      const status = this.failWith.shift();
      return status ? json({ error: { message: 'Backend Error' } }, status) : json({ id, name: meta.name });
    }
    if (init?.method === 'DELETE') {
      this.files = this.files.filter((f) => !url.endsWith(`/${f.id}`));
      return new Response(null, { status: 204 });
    }
    if (decodeURIComponent(url).includes('in parents')) return json({ files: this.files });
    return json({ files: [{ id: 'folder' }] });
  };
}

const quick = { baseDelayMs: 1, sleepFn: async () => {} };
const upload = (drive: ForgetfulDrive, fileId?: string) => uploadEncryptedBackupFile(
  'token', 'new.json', 'encrypted', 'folder', drive.fetch, undefined, quick, undefined, 'abc', fileId,
);

describe('an upload that Drive kept but whose answer was lost', () => {
  it('is stored once and counts as done', async () => {
    const drive = new ForgetfulDrive();
    drive.loseAnswers = 1;
    const id = await reserveFileId('token', drive.fetch, quick);

    const file = await upload(drive, id);

    expect(drive.files.map((f) => f.id)).toEqual(['given1']);
    expect(file).toMatchObject({ id: 'given1', name: 'new.json', sizeBytes: 9, sha256: 'abc' });
  });

  it('is stored once when a server error hides the answer', async () => {
    const drive = new ForgetfulDrive();
    drive.failWith = [503, 500];
    const file = await upload(drive, await reserveFileId('token', drive.fetch, quick));
    expect(drive.files).toHaveLength(1);
    expect(file.id).toBe('given1');
  });

  it('leaves the older backups alone', async () => {
    const drive = new ForgetfulDrive();
    drive.seed(4, { owner: 'aio' });
    drive.loseAnswers = 1;
    await upload(drive, await reserveFileId('token', drive.fetch, quick));
    await enforceRetentionPolicy('token', 'folder', 5, drive.fetch, quick, undefined, null);
    expect(drive.files.map((f) => f.id)).toEqual(['given1', 'old4', 'old3', 'old2', 'old1']);
  });

  it('leaves the older automatic backups alone', async () => {
    const config: DriveConfig = {
      clientId: 'id', redirectUri: 'uri', folderName: 'Personal Assistant Backups', enableFullDriveScope: false,
      retention: { enabled: true, maxBackups: 5 },
    };
    const vault = new MemoryVault();
    const store = new MemoryStore();
    const drive = new ForgetfulDrive();
    await saveTokens({ accessToken: 'token', refreshToken: 'refresh', expiresAt: Date.now() + 3_600_000, scope: '', tokenType: 'Bearer' }, vault);
    await setAutoBackupConfig(true, 'river stone lamp 42', vault, store);
    await store.setItem('aio.backup.status', JSON.stringify({ enabled: true, source: 'phone-1' }));
    drive.seed(4, { owner: 'aio', autoSource: 'phone-1' });
    drive.loseAnswers = 1;
    const data = sampleData('2026-12-22');
    data.expenses[0] = { ...data.expenses[0], sample: false };

    const result = await backUpIfDue(data, { vault, store, config, fetchFn: drive.fetch });

    expect(result?.status).toBe('success');
    expect(drive.files.map((f) => f.id)).toEqual(['given1', 'old4', 'old3', 'old2', 'old1']);
  });
});

describe('when Drive gives no id', () => {
  it.each([
    ['refuses', () => new Response('{"error":{"message":"no"}}', { status: 403 })],
    ['answers with something else', () => new Response('', { status: 200 })],
    ['answers with an empty list', () => new Response('{"ids":[]}', { status: 200 })],
  ])('and %s, the backup is still sent, but only once', async (_name, answer) => {
    const drive = new ForgetfulDrive();
    drive.idAnswer = answer;
    const id = await reserveFileId('token', drive.fetch, quick);
    expect(id).toBeUndefined();
    await expect(upload(drive, id)).resolves.toMatchObject({ id: 'drive1' });

    drive.loseAnswers = 3;
    await expect(upload(drive, id)).rejects.toMatchObject({ kind: 'network_error' });
    expect(drive.uploads).toBe(2);
  });

  it('reports a refused sign-in and a missing connection', async () => {
    const refused = async () => new Response('', { status: 401 });
    await expect(reserveFileId('token', refused, quick)).rejects.toMatchObject({ kind: 'auth_expired' });
    const offline = async () => { throw new TypeError('Network request failed'); };
    await expect(reserveFileId('token', offline, quick)).rejects.toMatchObject({ kind: 'network_error' });
  });
});

it('still reports a conflict for an upload that had no id', async () => {
  const conflict = async () => new Response('{"error":{"message":"Conflict"}}', { status: 409 });
  await expect(uploadEncryptedBackupFile('token', 'a.json', 'x', 'folder', conflict, undefined, quick, undefined, 'abc'))
    .rejects.toMatchObject({ status: 409 });
});
