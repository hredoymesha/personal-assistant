import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { base64Decode } from '../crypto/bytes';

/** The picture as a JPEG or PNG no larger than maxEdge, or null when nothing came out. Throws if it can't be read. */
export async function convertPicture(base64: string, type: string, format: 'jpeg' | 'png', maxEdge: number): Promise<Uint8Array | null> {
  const context = ImageManipulator.manipulate(`data:${type};base64,${base64}`, { maxWidth: maxEdge, maxHeight: maxEdge });
  const image = await context.renderAsync();
  const saved = await image.saveAsync({ format: format === 'png' ? SaveFormat.PNG : SaveFormat.JPEG, compress: 0.75, base64: true });
  const bytes = saved.base64 ? base64Decode(saved.base64) : null;
  return bytes?.byteLength ? bytes : null;
}
