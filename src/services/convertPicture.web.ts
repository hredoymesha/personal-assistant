import { base64Decode } from '../crypto/bytes';

// expo-image-manipulator uses canvas.toBlob here. After several exports in a row Chrome holds each of
// those calls back for a second, and one picture needs two.
export async function convertPicture(base64: string, type: string, format: 'jpeg' | 'png', maxEdge: number): Promise<Uint8Array | null> {
  const image = new Image();
  image.src = `data:${type};base64,${base64}`;
  await image.decode();
  const scale = Math.min(1, maxEdge / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const bytes = base64Decode(canvas.toDataURL(`image/${format}`, 0.75).split(',')[1] ?? '');
  // Frees the pixels now; iOS Safari keeps them otherwise and runs out of canvas memory.
  canvas.width = canvas.height = 0;
  return bytes?.byteLength ? bytes : null;
}
