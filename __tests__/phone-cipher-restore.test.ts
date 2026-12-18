import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decryptBackup, encryptBackup } from '../src/crypto/backup';
import type { RandomSource } from '../src/crypto/random';
import { computeSha256Hex, downloadBackupFile, uploadEncryptedBackupFile } from '../src/services/googleDrive';
import { openOnPhone, sealOnPhone } from '../src/services/phoneCipher';

// The phone's AES and SHA-256 come from __mocks__/expo-crypto (Node's own), so these check
// that files from either cipher open with the other one.

const random: RandomSource = { bytes: (n) => new Uint8Array(randomBytes(n)) };
const PASS = 'correct horse battery staple';
const deps = { random, schemaVersion: 1, kdfParams: { N: 2 ** 14, r: 8, p: 1 } };
const text = JSON.stringify({ note: 'রসিদ ৫০০ টাকা 🧾', receipt: 'A'.repeat(50_000) });

describe('backups opened by the phone', () => {
  it('opens a file the JavaScript cipher wrote, and the other way round', async () => {
    const fromJs = await encryptBackup(text, PASS, deps);
    const fromPhone = await encryptBackup(text, PASS, { ...deps, seal: sealOnPhone });
    expect(await decryptBackup(fromJs, PASS, { open: openOnPhone })).toEqual({ ok: true, plaintext: text, schemaVersion: 1 });
    expect(await decryptBackup(fromPhone, PASS)).toEqual({ ok: true, plaintext: text, schemaVersion: 1 });
  });

  it('restores nothing with a wrong passphrase or a changed file', async () => {
    const file = await encryptBackup(text, PASS, deps);
    expect(await decryptBackup(file, 'wrong horse battery staple', { open: openOnPhone })).toMatchObject({ ok: false, reason: 'wrong_passphrase' });

    const doc = JSON.parse(file);
    const flipped = doc.ciphertext[10] === 'A' ? 'B' : 'A';
    const changedData = JSON.stringify({ ...doc, ciphertext: doc.ciphertext.slice(0, 10) + flipped + doc.ciphertext.slice(11) });
    expect(await decryptBackup(changedData, PASS, { open: openOnPhone })).toMatchObject({ ok: false, reason: 'wrong_passphrase' });

    const changedHeader = JSON.stringify({ ...doc, payload: { ...doc.payload, schemaVersion: 2 } });
    expect(await decryptBackup(changedHeader, PASS, { open: openOnPhone })).toMatchObject({ ok: false, reason: 'wrong_passphrase' });
  });

  it('is used by every backup and restore the user starts, and not on the web', () => {
    const read = (f: string) => readFileSync(join(__dirname, '..', 'src', f), 'utf8');
    const local = read('ui/EncryptedBackup.tsx');
    const drive = read('ui/GoogleDriveBackupModal.tsx');
    expect(local.match(/createEncryptedBackup\(data, pass, \{\n\s+\.\.\.phoneSeal,/g)).toHaveLength(1);
    expect(local.match(/unlockEncryptedBackup\(text, passphrase, phoneOpen\)/g)).toHaveLength(1);
    expect(local.match(/unlockEncryptedBackup\(text, pass, \{\n\s+\.\.\.phoneOpen,/g)).toHaveLength(1);
    expect(drive.match(/createEncryptedBackup\(data, uploadPassphrase, \{\n\s+\.\.\.phoneSeal,/g)).toHaveLength(1);
    expect(drive.match(/unlockEncryptedBackup\(fileToRestoreText, restorePassphrase, phoneOpen\)/g)).toHaveLength(1);

    jest.isolateModules(() => {
      jest.doMock('react-native', () => ({ Platform: { OS: 'web' } }));
      const web = jest.requireActual<typeof import('../src/services/phoneCipher')>('../src/services/phoneCipher');
      expect(web.phoneSeal).toEqual({});
      expect(web.phoneOpen).toEqual({});
    });
    jest.isolateModules(() => {
      jest.doMock('react-native', () => ({ Platform: { OS: 'android' } }));
      const phone = jest.requireActual<typeof import('../src/services/phoneCipher')>('../src/services/phoneCipher');
      expect(phone.phoneSeal.seal).toBe(phone.sealOnPhone);
      expect(phone.phoneOpen.open).toBe(phone.openOnPhone);
    });
  });
});

describe('the Drive file check', () => {
  const file = JSON.stringify({ ciphertext: 'QUJD'.repeat(1000) });

  it('stores the same SHA-256 as before when none is given', async () => {
    const fetchFn = jest.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ id: 'f1', name: 'b.json' }), { status: 200 }));
    const uploaded = await uploadEncryptedBackupFile('token', 'b.json', file, 'folder', fetchFn as unknown as typeof fetch);
    expect(uploaded.sha256).toBe(computeSha256Hex(file));
    expect(String(fetchFn.mock.calls[0][1]?.body)).toContain(computeSha256Hex(file));
  });

  it('still refuses a download that does not match', async () => {
    const fetchFn = async () => new Response(`${file} `, { status: 200 });
    await expect(downloadBackupFile('token', 'f1', fetchFn as unknown as typeof fetch, computeSha256Hex(file))).rejects.toMatchObject({ kind: 'corrupt_file' });
    const good = async () => new Response(file, { status: 200 });
    await expect(downloadBackupFile('token', 'f1', good as unknown as typeof fetch, computeSha256Hex(file).toUpperCase())).resolves.toBe(file);
  });
});
