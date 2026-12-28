import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { base64Decode } from '../crypto/bytes';
import { hasClearParts } from '../domain/pictureType';

async function save(base64: string, type: string, format: SaveFormat, maxEdge: number): Promise<Uint8Array | null> {
  const context = ImageManipulator.manipulate(`data:${type};base64,${base64}`, { maxWidth: maxEdge, maxHeight: maxEdge });
  const image = await context.renderAsync();
  const saved = await image.saveAsync({ format, compress: 0.75, base64: true });
  const bytes = saved.base64 ? base64Decode(saved.base64) : null;
  return bytes?.byteLength ? bytes : null;
}

/** The picture as a JPEG or PNG no larger than maxEdge, or null when nothing came out. Throws if it can't be read. */
export async function convertPicture(base64: string, type: string, format: 'jpeg' | 'png', maxEdge: number): Promise<Uint8Array | null> {
  return save(base64, type, format === 'png' ? SaveFormat.PNG : SaveFormat.JPEG, maxEdge);
}

/** Whether any of the picture is really clear: phone screenshots are PNGs that could be, but are not. */
export async function isSeeThrough(base64: string, type: string): Promise<boolean> {
  // Android marks a WebP as clear only when some of its pixels are.
  const copy = await save(base64, type, SaveFormat.WEBP, 256);
  return !copy || hasClearParts(copy);
}
