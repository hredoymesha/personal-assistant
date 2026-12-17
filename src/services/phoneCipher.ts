import { AESEncryptionKey, CryptoDigestAlgorithm, aesDecryptAsync, aesEncryptAsync, digest, digestStringAsync } from 'expo-crypto';
import { base64Encode } from '../crypto/bytes';
import type { SealText } from '../crypto/backup';

const sha256Base64 = async (bytes: Uint8Array) =>
  base64Encode(new Uint8Array(await digest(CryptoDigestAlgorithm.SHA256, bytes as Uint8Array<ArrayBuffer>)));

/**
 * The same AES-256-GCM as in crypto/backup, done by the phone itself. The JavaScript version holds
 * the screen for 20 seconds or more once there are about 10 MB of receipts.
 */
export const sealOnPhone: SealText = async (key, nonce, text, aad) => {
  const bytes = new TextEncoder().encode(text);
  const phoneKey = await AESEncryptionKey.import(key);
  const sealed = await aesEncryptAsync(bytes, phoneKey, { nonce: { bytes: nonce }, tagLength: 16, additionalData: aad });
  const back = await aesDecryptAsync(sealed, phoneKey, { output: 'bytes', additionalData: aad });
  // nonce + ciphertext + tag; the nonce is 12 bytes, so exactly the first 16 characters
  const combined = await sealed.combined('base64');
  if (combined.slice(0, 16) !== base64Encode(nonce) || (await sha256Base64(back)) !== (await sha256Base64(bytes))) {
    throw new Error('Backup self-check failed; nothing was written.');
  }
  return combined.slice(16);
};

export const sha256OnPhone = (text: string) => digestStringAsync(CryptoDigestAlgorithm.SHA256, text);
