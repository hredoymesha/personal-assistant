import { base64Encode } from '../src/crypto/bytes';
import { shrinkReceiptImage, type PickedFile } from '../src/services/receiptImage';

const mockSaveAsync = jest.fn();
const mockManipulate = jest.fn((..._args: unknown[]) => ({ renderAsync: async () => ({ saveAsync: mockSaveAsync }) }));
jest.mock('expo-image-manipulator', () => ({
  ImageManipulator: { manipulate: (...args: unknown[]) => mockManipulate(...args) },
  SaveFormat: { JPEG: 'jpeg', PNG: 'png', WEBP: 'webp' },
}));

const pngOf = (size: number) => { const bytes = new Uint8Array(size).fill(7); bytes.set([0x89, 0x50, 0x4e, 0x47]); return bytes; };
const webp = (flags: number) => { const bytes = new Uint8Array(200); [...'RIFF\x10\x00\x00\x00WEBPVP8X'].forEach((c, i) => { bytes[i] = c.charCodeAt(0); }); bytes[20] = flags; return base64Encode(bytes); };
const big = { name: 'bill.png', mimeType: 'image/png', bytes: pngOf(600_000) };

/** What the phone gives for each format. */
function phoneGives(answers: { webp?: string; png?: number; jpeg?: number }) {
  mockSaveAsync.mockImplementation(async ({ format }: { format: string }) => {
    if (format === 'webp') return { base64: answers.webp };
    return { base64: base64Encode(format === 'png' ? pngOf(answers.png ?? 0) : new Uint8Array(answers.jpeg ?? 0)) };
  });
}
/** Name, type and size only: a failed comparison of the bytes themselves would print for minutes. */
async function attach(file: PickedFile) {
  const { name, mimeType, bytes } = await shrinkReceiptImage(file);
  return [name, mimeType, bytes.byteLength];
}
const formats = () => mockSaveAsync.mock.calls.map(([options]) => options.format);

beforeEach(() => { mockSaveAsync.mockReset(); mockManipulate.mockClear(); });

describe('attaching a big PNG', () => {
  it('keeps a see-through one as a smaller PNG', async () => {
    phoneGives({ webp: webp(0x10), png: 200_000, jpeg: 40_000 });
    expect(await attach(big)).toEqual(['bill.png', 'image/png', 200_000]);
    expect(formats()).toEqual(['webp', 'png']);
  });

  it('corrects the name when a see-through PNG is called .jpg', async () => {
    phoneGives({ webp: webp(0x10), png: 200_000 });
    expect(await attach({ ...big, name: 'bill.jpg', mimeType: 'image/jpeg' })).toEqual(['bill.png', 'image/png', 200_000]);
  });

  it('leaves a see-through one as picked when a smaller PNG would weigh more', async () => {
    phoneGives({ webp: webp(0x10), png: 700_000, jpeg: 40_000 });
    expect(await attach(big)).toEqual(['bill.png', 'image/png', 600_000]);
  });

  it('turns a screenshot into a JPEG', async () => {
    phoneGives({ webp: webp(0), png: 200_000, jpeg: 40_000 });
    expect(await attach(big)).toEqual(['bill.jpg', 'image/jpeg', 40_000]);
    expect(formats()).toEqual(['webp', 'jpeg']);
  });

  it('never makes a JPEG when it cannot tell', async () => {
    phoneGives({ png: 200_000, jpeg: 40_000 });
    expect(await attach(big)).toEqual(['bill.png', 'image/png', 200_000]);
    mockSaveAsync.mockRejectedValue(new Error('cannot decode'));
    expect(await attach(big)).toEqual(['bill.png', 'image/png', 600_000]);
  });

  it('asks nothing for a small PNG or a photo', async () => {
    expect(await attach({ ...big, bytes: pngOf(200_000) })).toEqual(['bill.png', 'image/png', 200_000]);
    const jpeg = new Uint8Array(900_000); jpeg.set([0xff, 0xd8]);
    phoneGives({ jpeg: 90_000 });
    await attach({ name: 'a.jpg', mimeType: 'image/jpeg', bytes: jpeg });
    expect(formats()).toEqual(['jpeg']);
  });
});
