import { base64Decode, base64Encode } from '../crypto/bytes';
import type { ReceiptRow } from '../domain/expenseSheet';
import { hasClearParts, pictureType } from '../domain/pictureType';
import { convertPicture, isSeeThrough } from './convertPicture';

export interface PickedFile { name: string; mimeType: string; bytes: Uint8Array }

/** Long edge after shrinking: still sharp enough to read a printed receipt. */
export const RECEIPT_MAX_EDGE = 1600;
const KEEP_AS_IS_BYTES = 300 * 1024;
const READY_TYPES = new Set(['image/jpeg', 'image/png']);
// A browser that does not know HEIC gives no type at all.
const PHOTO_TYPES = /^(image\/(jpe?g|png|gif|webp|hei[cf]))?$/i;

/**
 * Phone photos are 3-10 MB; a receipt needs a few hundred KB. Big or unusual images (HEIC, WebP)
 * become a JPEG no larger than RECEIPT_MAX_EDGE, which every export can also embed. A see-through
 * PNG stays a PNG, because in a JPEG its clear parts turn black.
 * Anything that can't be converted is kept as picked.
 */
export async function shrinkReceiptImage(file: PickedFile): Promise<PickedFile> {
  const named = file.mimeType.toLowerCase();
  const type = pictureType(file.bytes) ?? named;
  const picked = type === named ? file : { ...file, mimeType: type };
  if (!type.startsWith('image/') || type === 'image/gif' || type === 'image/svg+xml' || hasClearParts(file.bytes)) return picked;
  if (READY_TYPES.has(type) && file.bytes.byteLength <= KEEP_AS_IS_BYTES) return picked;
  try {
    const base64 = base64Encode(file.bytes);
    const png = type === 'image/png' && await isSeeThrough(base64, type);
    const bytes = await convertPicture(base64, type, png ? 'png' : 'jpeg', RECEIPT_MAX_EDGE);
    if (!bytes) return picked;
    if (READY_TYPES.has(type) && bytes.byteLength >= file.bytes.byteLength) return picked;
    return { name: file.name.replace(/\.[^.]*$/, '') + (png ? '.png' : '.jpg'), mimeType: png ? 'image/png' : 'image/jpeg', bytes };
  } catch {
    return picked;
  }
}

/** A text file or an empty one can be called .jpg too. */
export async function isRealPhoto(file: PickedFile): Promise<boolean> {
  if (!PHOTO_TYPES.test(file.mimeType) || pictureType(file.bytes)) return true;
  // HEIC and AVIF come in more kinds than a browser or an older phone can read.
  if (String.fromCharCode(...file.bytes.subarray(4, 8)) === 'ftyp') return true;
  return convertPicture(base64Encode(file.bytes), file.mimeType, 'jpeg', 64).then((bytes) => bytes !== null, () => false);
}

/** Excel and PDF show only JPEG and PNG, so any other picture gets a converted copy. The receipt itself stays as it is. */
export async function withPictures(rows: ReceiptRow[]): Promise<ReceiptRow[]> {
  const out: ReceiptRow[] = [];
  for (const row of rows) {
    const { mimeType, dataBase64 } = row.receipt;
    const start = base64Decode(dataBase64.slice(0, 40));
    const type = (start && pictureType(start)) ?? mimeType.toLowerCase();
    let picture: Uint8Array | null = null;
    if (type.startsWith('image/') && !READY_TYPES.has(type) && type !== 'image/svg+xml') {
      // A clear background would turn black in a JPEG.
      picture = await convertPicture(dataBase64, type, start && hasClearParts(start) ? 'png' : 'jpeg', RECEIPT_MAX_EDGE).catch(() => null);
    }
    out.push(picture ? { ...row, picture } : row);
  }
  return out;
}
