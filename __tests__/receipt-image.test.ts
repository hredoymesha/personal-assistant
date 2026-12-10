import { base64Encode } from '../src/crypto/bytes';
import { RECEIPT_MAX_EDGE, shrinkReceiptImage } from '../src/services/receiptImage';

const mockSaveAsync = jest.fn();
const mockManipulate = jest.fn(() => ({ renderAsync: async () => ({ saveAsync: mockSaveAsync }) }));
jest.mock('expo-image-manipulator', () => ({ ImageManipulator: { manipulate: (...args: unknown[]) => mockManipulate(...(args as [])) }, SaveFormat: { JPEG: 'jpeg' } }));


const file = (name: string, mimeType: string, size: number) => ({ name, mimeType, bytes: new Uint8Array(size).fill(7) });

describe('shrinking receipt photos', () => {
  beforeEach(() => { mockSaveAsync.mockReset(); mockManipulate.mockClear(); });

  it('turns a big camera photo into a small JPEG no wider than the limit', async () => {
    mockSaveAsync.mockResolvedValue({ base64: base64Encode(new Uint8Array(250_000)) });
    const out = await shrinkReceiptImage(file('IMG_2041.jpeg', 'image/jpeg', 4_000_000));
    expect(out).toMatchObject({ name: 'IMG_2041.jpg', mimeType: 'image/jpeg' });
    expect(out.bytes.byteLength).toBe(250_000);
    expect(mockManipulate).toHaveBeenCalledWith(expect.stringMatching(/^data:image\/jpeg;base64,/), { maxWidth: RECEIPT_MAX_EDGE, maxHeight: RECEIPT_MAX_EDGE });
  });

  it('leaves small photos, PDFs and GIFs exactly as picked', async () => {
    for (const f of [file('a.png', 'image/png', 200_000), file('bill.pdf', 'application/pdf', 4_000_000), file('a.gif', 'image/gif', 900_000)]) {
      expect(await shrinkReceiptImage(f)).toBe(f);
    }
    expect(mockManipulate).not.toHaveBeenCalled();
  });

  it('converts HEIC even when small, so exports can show it', async () => {
    mockSaveAsync.mockResolvedValue({ base64: base64Encode(new Uint8Array(180_000)) });
    expect(await shrinkReceiptImage(file('photo.HEIC', 'image/heic', 120_000))).toMatchObject({ name: 'photo.jpg', mimeType: 'image/jpeg' });
  });

  it('keeps the original when converting would not make it smaller, or fails', async () => {
    const png = file('screen.png', 'image/png', 600_000);
    mockSaveAsync.mockResolvedValue({ base64: base64Encode(new Uint8Array(700_000)) });
    expect(await shrinkReceiptImage(png)).toBe(png);
    mockSaveAsync.mockRejectedValue(new Error('cannot decode'));
    expect(await shrinkReceiptImage(png)).toBe(png);
  });
});
