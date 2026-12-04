import { gcm } from '@noble/ciphers/aes.js';
import { scryptAsync } from '@noble/hashes/scrypt.js';
import { base64Encode, utf8Encode } from '../src/crypto/bytes';
import {
  BACKUP_FORMAT,
  BACKUP_PAYLOAD_TYPE,
  LEGACY_BACKUP_FORMAT,
  LEGACY_BACKUP_PAYLOAD_TYPE,
  decryptBackup,
  encryptBackup,
  inspectBackup,
} from '../src/crypto/backup';
import { isEncryptedBackupText } from '../src/storage/backup';

const PASS = 'correct horse battery staple';

/** A file exactly as older builds wrote it, sealed with the given names. */
async function sealedWith(format: string, payloadType: string): Promise<string> {
  const salt = new Uint8Array(16).fill(3);
  const nonce = new Uint8Array(12).fill(5);
  const header = {
    format,
    version: 1,
    kdf: { name: 'scrypt', N: 16384, r: 8, p: 1, salt: base64Encode(salt) },
    passphraseNormalization: 'NFKC',
    cipher: { name: 'AES-256-GCM', nonce: base64Encode(nonce) },
    payload: { type: payloadType, schemaVersion: 10 },
  };
  const aad = utf8Encode([format, 1, 'scrypt', 16384, 8, 1, header.kdf.salt, 'NFKC', 'AES-256-GCM', header.cipher.nonce, payloadType, 10].join('|'));
  const key = await scryptAsync(utf8Encode(PASS), salt, { N: 16384, r: 8, p: 1, dkLen: 32 });
  return JSON.stringify({ ...header, ciphertext: base64Encode(gcm(key, nonce, aad).encrypt(utf8Encode('{"old":true}'))) });
}

describe('Backup file names', () => {
  it('writes new backups under the Personal Assistant names', async () => {
    const random = { bytes: (n: number) => new Uint8Array(n).fill(1) };
    const file = JSON.parse(await encryptBackup('{}', PASS, { random, schemaVersion: 10, kdfParams: { N: 16384, r: 8, p: 1 } }));
    expect(file.format).toBe('personal-assistant-backup');
    expect(file.payload.type).toBe('personal-assistant-data');
    expect(JSON.stringify(file)).not.toMatch(/ai-o/);
  }, 30_000);

  it('still opens backups made by earlier builds', async () => {
    const old = await sealedWith(LEGACY_BACKUP_FORMAT, LEGACY_BACKUP_PAYLOAD_TYPE);
    expect(isEncryptedBackupText(old)).toBe(true);
    const opened = await decryptBackup(old, PASS);
    expect(opened).toMatchObject({ ok: true, plaintext: '{"old":true}', schemaVersion: 10 });
  }, 30_000);

  it('recognises the new name when a file is picked or pasted', async () => {
    expect(isEncryptedBackupText(await sealedWith(BACKUP_FORMAT, BACKUP_PAYLOAD_TYPE))).toBe(true);
    expect(isEncryptedBackupText('{"format":"something-else"}')).toBe(false);
  }, 30_000);

  it('refuses a header that mixes old and new names', async () => {
    expect(inspectBackup(await sealedWith(BACKUP_FORMAT, LEGACY_BACKUP_PAYLOAD_TYPE))).toMatchObject({ ok: false, reason: 'invalid' });
    expect(inspectBackup(await sealedWith(LEGACY_BACKUP_FORMAT, BACKUP_PAYLOAD_TYPE))).toMatchObject({ ok: false, reason: 'invalid' });
  }, 30_000);

  it('cannot be fooled into treating a renamed old file as new', async () => {
    const old = JSON.parse(await sealedWith(LEGACY_BACKUP_FORMAT, LEGACY_BACKUP_PAYLOAD_TYPE));
    const relabelled = JSON.stringify({ ...old, format: BACKUP_FORMAT, payload: { ...old.payload, type: BACKUP_PAYLOAD_TYPE } });
    expect(inspectBackup(relabelled).ok).toBe(true);
    await expect(decryptBackup(relabelled, PASS)).resolves.toMatchObject({ ok: false, reason: 'wrong_passphrase' });
  }, 30_000);
});
