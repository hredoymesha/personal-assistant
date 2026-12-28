import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isRealPhoto } from '../src/services/receiptImage';

const mockConvert = jest.fn();
jest.mock('../src/services/convertPicture', () => ({ convertPicture: (...args: unknown[]) => mockConvert(...args) }));

const file = (name: string, mimeType: string, text: string) => ({ name, mimeType, bytes: Uint8Array.from([...text], (c) => c.charCodeAt(0)) });

beforeEach(() => { mockConvert.mockReset().mockRejectedValue(new Error('cannot decode')); });

describe('a file named like a photo', () => {
  it('is refused when there is no picture in it', async () => {
    for (const type of ['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp', 'image/heic', 'IMAGE/JPEG', '']) {
      expect(await isRealPhoto(file('note', type, 'just some text'))).toBe(false);
    }
    expect(await isRealPhoto(file('empty.jpg', 'image/jpeg', ''))).toBe(false);
    expect(await isRealPhoto(file('bill.jpg', 'image/jpeg', '%PDF-1.7 and the rest'))).toBe(false);
  });

  it('is taken when it is a picture of another kind', async () => {
    expect(await isRealPhoto(file('a.jpg', 'image/jpeg', 'GIF89a'))).toBe(true);
    expect(await isRealPhoto(file('a.png', 'image/png', '\xff\xd8\xff'))).toBe(true);
    expect(await isRealPhoto(file('new.heic', 'image/heic', '\x00\x00\x00\x18ftypabcd'))).toBe(true);
    expect(await isRealPhoto(file('photo.heic', '', '\x00\x00\x00\x18ftypheic'))).toBe(true);
    expect(mockConvert).not.toHaveBeenCalled();
    mockConvert.mockResolvedValue(new Uint8Array([1]));
    expect(await isRealPhoto(file('scan.jpg', 'image/jpeg', 'BM and the pixels'))).toBe(true);
  });
});

describe('any other file', () => {
  it('is not looked into', async () => {
    for (const [name, type] of [['bill.pdf', 'application/pdf'], ['note.txt', 'text/plain'], ['NOEXT', 'application/octet-stream'], ['scan.tiff', 'image/tiff'], ['logo.svg', 'image/svg+xml']]) {
      expect(await isRealPhoto(file(name, type, 'anything'))).toBe(true);
    }
    expect(mockConvert).not.toHaveBeenCalled();
  });
});

it('is asked before the receipt is made smaller or saved', () => {
  const source = readFileSync(join(process.cwd(), 'src/ui/ReceiptAttachments.tsx'), 'utf8');
  const asked = source.indexOf("if (!await isRealPhoto(chosen)) throw new Error('This file is not a photo.');");
  expect(asked).toBeGreaterThan(0);
  expect(asked).toBeLessThan(source.indexOf('await shrinkReceiptImage(chosen)'));
});
