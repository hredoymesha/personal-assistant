import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';

// Node in place of the phone's own random numbers, SHA-256 and AES-256-GCM

const toBytes = (v: string | Uint8Array) => (typeof v === 'string' ? Buffer.from(v, 'base64') : Buffer.from(v));

export const CryptoDigestAlgorithm = { SHA256: 'SHA-256' };

export const getRandomBytes = (length: number) => new Uint8Array(randomBytes(length));

export const digest = async (_algorithm: string, data: Uint8Array) =>
  new Uint8Array(createHash('sha256').update(data).digest()).buffer;

export const digestStringAsync = async (_algorithm: string, text: string) =>
  createHash('sha256').update(text, 'utf8').digest('hex');

export const AESEncryptionKey = { import: async (key: Uint8Array) => Buffer.from(key) };

interface Sealed { all: Buffer; combined: () => Promise<string> }

export const AESSealedData = {
  fromParts: (iv: Uint8Array, ciphertextWithTag: string | Uint8Array) => ({ all: Buffer.concat([Buffer.from(iv), toBytes(ciphertextWithTag)]) }),
};

export async function aesEncryptAsync(
  text: Uint8Array,
  key: Buffer,
  options: { nonce: { bytes: Uint8Array }; additionalData: Uint8Array },
): Promise<Sealed> {
  const cipher = createCipheriv('aes-256-gcm', key, options.nonce.bytes).setAAD(toBytes(options.additionalData));
  const all = Buffer.concat([options.nonce.bytes, cipher.update(text), cipher.final(), cipher.getAuthTag()]);
  return { all, combined: async () => all.toString('base64') };
}

export async function aesDecryptAsync({ all }: Sealed, key: Buffer, options: { additionalData: Uint8Array }) {
  const plain = createDecipheriv('aes-256-gcm', key, all.subarray(0, 12))
    .setAAD(toBytes(options.additionalData)).setAuthTag(all.subarray(-16));
  return new Uint8Array(Buffer.concat([plain.update(all.subarray(12, -16)), plain.final()]));
}
