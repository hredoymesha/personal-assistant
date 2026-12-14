import { File } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { isInsideCache, MAX_PICKED_RECEIPT_BYTES, PICKED_TOO_BIG } from './files';

export const CAMERA_DENIED = 'Camera access is off for Personal Assistant. Allow it in your phone settings, or use Attach receipt to pick a saved photo.';

function photoName(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `receipt-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.jpg`;
}

/** Opens the phone camera for one receipt photo. Returns null when the user backs out. */
export async function takeReceiptPhoto(now = new Date()): Promise<{ name: string; mimeType: string; bytes: Uint8Array } | null> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) throw new Error(CAMERA_DENIED);
  const r = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.85, exif: false });
  if (r.canceled || !r.assets?.[0]) return null;
  const asset = r.assets[0];
  const copy = new File(asset.uri);
  try {
    const bytes = await copy.bytes();
    if (bytes.byteLength > MAX_PICKED_RECEIPT_BYTES) throw new Error(PICKED_TOO_BIG);
    return { name: photoName(now), mimeType: asset.mimeType ?? 'image/jpeg', bytes };
  } finally {
    try {
      if (isInsideCache(copy) && copy.exists) copy.delete();
    } catch {
      // The photo is already read; Android clears a leftover cache file later.
    }
  }
}
