export type PictureType = 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp' | 'image/heic';

const HEIC_BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'mif1', 'msf1']);

/** What a picture really is, read from its first bytes because the file name can be wrong. Null for anything else. */
export function pictureType(bytes: Uint8Array): PictureType | null {
  const text = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  if (bytes[0] === 0x89 && text(1, 4) === 'PNG') return 'image/png';
  if (text(0, 4) === 'GIF8') return 'image/gif';
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'image/webp';
  if (text(4, 8) === 'ftyp' && HEIC_BRANDS.has(text(8, 12))) return 'image/heic';
  return null;
}

/** Whether a GIF or WebP can have a clear background. Needs the first 25 bytes. */
export function hasClearParts(bytes: Uint8Array): boolean {
  const type = pictureType(bytes);
  if (type !== 'image/webp') return type === 'image/gif';
  const kind = String.fromCharCode(...bytes.subarray(12, 16));
  return (kind === 'VP8X' && (bytes[20] & 0x10) !== 0) || (kind === 'VP8L' && (bytes[24] & 0x10) !== 0);
}
