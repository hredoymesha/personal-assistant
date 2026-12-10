import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { base64Decode, base64Encode } from '../crypto/bytes';

export interface PickedFile { name: string; mimeType: string; bytes: Uint8Array }

/** Long edge after shrinking: still sharp enough to read a printed receipt. */
export const RECEIPT_MAX_EDGE = 1600;
const KEEP_AS_IS_BYTES = 300 * 1024;
const READY_TYPES = new Set(['image/jpeg', 'image/png']);

/**
 * Phone photos are 3-10 MB; a receipt needs a few hundred KB. Big or unusual images (HEIC, WebP)
 * become a JPEG no larger than RECEIPT_MAX_EDGE, which every export can also embed.
 * Anything that can't be converted is kept as picked.
 */
export async function shrinkReceiptImage(file: PickedFile): Promise<PickedFile> {
  const type = file.mimeType.toLowerCase();
  if (!type.startsWith('image/') || type === 'image/gif' || type === 'image/svg+xml') return file;
  if (READY_TYPES.has(type) && file.bytes.byteLength <= KEEP_AS_IS_BYTES) return file;
  try {
    const context = ImageManipulator.manipulate(`data:${type};base64,${base64Encode(file.bytes)}`, { maxWidth: RECEIPT_MAX_EDGE, maxHeight: RECEIPT_MAX_EDGE });
    const image = await context.renderAsync();
    const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.75, base64: true });
    const bytes = saved.base64 ? base64Decode(saved.base64) : null;
    if (!bytes || bytes.byteLength === 0) return file;
    if (READY_TYPES.has(type) && bytes.byteLength >= file.bytes.byteLength) return file;
    return { name: file.name.replace(/\.[^.]*$/, '') + '.jpg', mimeType: 'image/jpeg', bytes };
  } catch {
    return file;
  }
}
