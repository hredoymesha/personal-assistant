import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const mockRequest = jest.fn();
const mockLaunch = jest.fn();
const mockDeleted: string[] = [];
let mockBytes = new Uint8Array([1, 2, 3]);

jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: () => mockRequest(),
  launchCameraAsync: (options: unknown) => mockLaunch(options),
}));
jest.mock('expo-file-system', () => ({
  File: class {
    uri: string;

    constructor(path: string) {
      this.uri = path;
    }

    get exists() { return true; }
    async bytes() { return mockBytes; }
    delete() { mockDeleted.push(this.uri); }
  },
}));
jest.mock('../src/services/files', () => ({
  MAX_PICKED_RECEIPT_BYTES: 10,
  PICKED_TOO_BIG: 'This file is over 30 MB.',
  isInsideCache: (file: { uri: string }) => file.uri.startsWith('file:///cache/'),
}));

// eslint-disable-next-line import/first
import { CAMERA_DENIED, takeReceiptPhoto } from '../src/services/receiptCamera';

const when = new Date(2026, 11, 14, 9, 5, 7);

beforeEach(() => {
  mockRequest.mockReset().mockResolvedValue({ granted: true });
  mockLaunch.mockReset().mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///cache/ImagePicker/a.jpg', mimeType: 'image/jpeg' }] });
  mockDeleted.length = 0;
  mockBytes = new Uint8Array([1, 2, 3]);
});

describe('Taking a receipt photo', () => {
  it('returns the photo with a dated name and clears the camera copy', async () => {
    await expect(takeReceiptPhoto(when)).resolves.toEqual({ name: 'receipt-20261214-090507.jpg', mimeType: 'image/jpeg', bytes: new Uint8Array([1, 2, 3]) });
    expect(mockLaunch).toHaveBeenCalledWith(expect.objectContaining({ mediaTypes: ['images'], exif: false }));
    expect(mockDeleted).toEqual(['file:///cache/ImagePicker/a.jpg']);
  });

  it('does nothing when the user backs out of the camera', async () => {
    mockLaunch.mockResolvedValue({ canceled: true, assets: null });
    await expect(takeReceiptPhoto(when)).resolves.toBeNull();
  });

  it('explains how to fix it when camera access is refused, without opening the camera', async () => {
    mockRequest.mockResolvedValue({ granted: false });
    await expect(takeReceiptPhoto(when)).rejects.toThrow(CAMERA_DENIED);
    expect(mockLaunch).not.toHaveBeenCalled();
    expect(CAMERA_DENIED).toContain('Attach receipt');
  });

  it('refuses an oversized photo and still clears the camera copy', async () => {
    mockBytes = new Uint8Array(11);
    await expect(takeReceiptPhoto(when)).rejects.toThrow('over 30 MB');
    expect(mockDeleted).toEqual(['file:///cache/ImagePicker/a.jpg']);
  });

  it('leaves files outside the app cache alone', async () => {
    mockLaunch.mockResolvedValue({ canceled: false, assets: [{ uri: 'content://media/external/images/9' }] });
    const photo = await takeReceiptPhoto(when);
    expect(photo?.mimeType).toBe('image/jpeg');
    expect(mockDeleted).toEqual([]);
  });

  it('offers the camera next to Attach receipt, but not on the web', () => {
    const source = readFileSync(join(process.cwd(), 'src/ui/ReceiptAttachments.tsx'), 'utf8');
    expect(source).toContain("Platform.OS === 'web' ? null");
    expect(source).toContain('accessibilityLabel="Take a receipt photo with the camera"');
    expect(source).toContain("from === 'camera' ? await takeReceiptPhoto() : await pickReceiptFile()");
  });
});
