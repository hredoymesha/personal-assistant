import { base64Decode } from '../crypto/bytes';

async function draw(base64: string, type: string, maxEdge: number): Promise<CanvasRenderingContext2D | null> {
  const image = new Image();
  image.src = `data:${type};base64,${base64}`;
  await image.decode();
  const scale = Math.min(1, maxEdge / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext('2d');
  context?.drawImage(image, 0, 0, canvas.width, canvas.height);
  return context;
}

// Frees the pixels now; iOS Safari keeps them otherwise and runs out of canvas memory.
function free({ canvas }: CanvasRenderingContext2D): void {
  canvas.width = canvas.height = 0;
}

// expo-image-manipulator uses canvas.toBlob here. After several exports in a row Chrome holds each of
// those calls back for a second, and one picture needs two.
export async function convertPicture(base64: string, type: string, format: 'jpeg' | 'png', maxEdge: number): Promise<Uint8Array | null> {
  const context = await draw(base64, type, maxEdge);
  if (!context) return null;
  const bytes = base64Decode(context.canvas.toDataURL(`image/${format}`, 0.75).split(',')[1] ?? '');
  free(context);
  return bytes?.byteLength ? bytes : null;
}

export async function isSeeThrough(base64: string, type: string): Promise<boolean> {
  const context = await draw(base64, type, 256);
  if (!context) return true;
  const { data } = context.getImageData(0, 0, context.canvas.width, context.canvas.height);
  free(context);
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true;
  return false;
}
