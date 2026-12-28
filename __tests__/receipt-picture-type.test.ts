import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import fontkit from '@pdf-lib/fontkit';
import * as pdfLib from 'pdf-lib';
import * as XLSX from 'xlsx';
import { base64Decode, base64Encode } from '../src/crypto/bytes';
import type { ReceiptRow } from '../src/domain/expenseSheet';
import { hasClearParts, pictureType } from '../src/domain/pictureType';
import { SAMPLE_RECEIPT_JPEGS } from '../src/domain/sampleReceipts';
import { shrinkReceiptImage, withPictures } from '../src/services/receiptImage';
import { buildReportWorkbook, renderReportPdf, type ReportFonts, type ReportTable } from '../src/services/reportFiles';

const mockSaveAsync = jest.fn();
const mockManipulate = jest.fn((_source: string) => ({ renderAsync: async () => ({ saveAsync: mockSaveAsync }) }));
jest.mock('expo-image-manipulator', () => ({ ImageManipulator: { manipulate: (source: string) => mockManipulate(source) }, SaveFormat: { JPEG: 'jpeg', PNG: 'png' } }));

const jpeg = base64Decode(SAMPLE_RECEIPT_JPEGS.electricity)!;
const png = base64Decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==')!;
const starting = (text: string) => { const bytes = new Uint8Array(400).fill(7); [...text].forEach((c, i) => { bytes[i] = c.charCodeAt(0); }); return bytes; };
const webp = starting('RIFF\x10\x00\x00\x00WEBPVP8 '), gif = starting('GIF89a'), heic = starting('\x00\x00\x00\x18ftypheic');

const row = (fileName: string, mimeType: string, bytes: Uint8Array): ReceiptRow => ({
  date: '2026-12-28', place: 'Shop',
  receipt: { id: fileName, recordType: 'expense', recordId: 'e1', fileName, mimeType, sizeBytes: bytes.length, dataBase64: base64Encode(bytes), createdAt: '2026-12-28T10:00:00Z' },
});

beforeEach(() => { mockSaveAsync.mockReset(); mockManipulate.mockClear(); });

describe('what a picture really is', () => {
  it('is read from the first bytes', () => {
    expect([jpeg, png, gif, webp, heic].map(pictureType)).toEqual(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/heic']);
  });

  it('is unknown for anything else', () => {
    for (const bytes of [new Uint8Array(), new Uint8Array([0xff]), starting('%PDF-1.7'), starting('this is not a picture'), starting('RIFF\x10\x00\x00\x00WAVE'), starting('\x00\x00\x00\x18ftypmp42')]) {
      expect(pictureType(bytes)).toBeNull();
    }
  });
});

describe('a clear background', () => {
  const at = (bytes: Uint8Array, index: number, value: number) => { const copy = bytes.slice(); copy[index] = value; return copy; };
  const extended = starting('RIFF\x10\x00\x00\x00WEBPVP8X'), lossless = starting('RIFF\x10\x00\x00\x00WEBPVP8L');

  it('is possible in a GIF and in a WebP that says so', () => {
    expect([gif, at(extended, 20, 0x10), at(lossless, 24, 0x10)].map(hasClearParts)).toEqual([true, true, true]);
    expect([webp, at(extended, 20, 0x08), at(lossless, 24, 0x01), jpeg, heic, new Uint8Array()].map(hasClearParts)).toEqual([false, false, false, false, false, false]);
  });

  it('is kept when the picture is attached', async () => {
    const bytes = at(extended, 20, 0x10);
    expect(await shrinkReceiptImage({ name: 'a.png', mimeType: 'image/png', bytes })).toEqual({ name: 'a.png', mimeType: 'image/webp', bytes });
    expect(mockManipulate).not.toHaveBeenCalled();
  });

  it('is kept in the copy for Excel and PDF', async () => {
    mockSaveAsync.mockResolvedValue({ base64: base64Encode(png) });
    await withPictures([row('a.webp', 'image/webp', at(extended, 20, 0x10)), row('b.webp', 'image/webp', webp)]);
    expect(mockSaveAsync.mock.calls.map(([options]) => options.format)).toEqual(['png', 'jpeg']);
  });
});

describe('attaching a picture under a wrong name', () => {
  it('keeps a small JPEG or PNG and corrects its type', async () => {
    expect(await shrinkReceiptImage({ name: 'a.png', mimeType: 'image/png', bytes: jpeg })).toEqual({ name: 'a.png', mimeType: 'image/jpeg', bytes: jpeg });
    expect(await shrinkReceiptImage({ name: 'a.jpg', mimeType: 'image/jpeg', bytes: png })).toEqual({ name: 'a.jpg', mimeType: 'image/png', bytes: png });
    expect(await shrinkReceiptImage({ name: 'scan', mimeType: '', bytes: jpeg })).toEqual({ name: 'scan', mimeType: 'image/jpeg', bytes: jpeg });
    expect(mockManipulate).not.toHaveBeenCalled();
  });

  it('converts a small WebP or HEIC that is called .jpg', async () => {
    mockSaveAsync.mockResolvedValue({ base64: base64Encode(jpeg) });
    for (const [type, bytes] of [['image/webp', webp], ['image/heic', heic]] as const) {
      expect(await shrinkReceiptImage({ name: 'photo.jpg', mimeType: 'image/jpeg', bytes })).toEqual({ name: 'photo.jpg', mimeType: 'image/jpeg', bytes: jpeg });
      expect(mockManipulate).toHaveBeenLastCalledWith(expect.stringMatching(new RegExp(`^data:${type};base64,`)));
    }
  });
});

describe('receipts in Excel and PDF', () => {
  const font = (name: string) => new Uint8Array(readFileSync(join(__dirname, '..', 'assets', 'fonts', name)));
  const fonts: ReportFonts = { regular: font('Caladea-Regular.ttf'), bold: font('Caladea-Bold.ttf'), fallback: font('NotoSerifBengali.ttf') };
  const table: ReportTable = { title: 'Expenses', sheetName: 'Expenses', columns: [{ label: 'Date', width: 12 }], rows: [] };
  const media = (rows: ReceiptRow[]) => {
    const zip = XLSX.CFB.read(buildReportWorkbook([table], rows), { type: 'array' });
    return ['receipt1', 'receipt2'].flatMap((name) => ['jpeg', 'png'].flatMap((extension) => {
      const found = XLSX.CFB.find(zip, `/xl/media/${name}.${extension}`);
      return found ? [`${name}.${extension} ${base64Encode(new Uint8Array(found.content as ArrayLike<number>))}`] : [];
    }));
  };
  const drawnInPdf = async (rows: ReceiptRow[]) => {
    const drawImage = jest.spyOn(pdfLib.PDFPage.prototype, 'drawImage');
    try {
      await renderReportPdf(pdfLib, fontkit, fonts, 'Expenses', [table], rows);
      return drawImage.mock.calls.length;
    } finally {
      drawImage.mockRestore();
    }
  };

  it('show receipts that were saved earlier with the wrong type', async () => {
    const rows = await withPictures([row('a.png', 'image/png', jpeg), row('b.jpg', 'image/jpeg', png)]);
    expect(mockManipulate).not.toHaveBeenCalled();
    expect(media(rows)).toEqual([`receipt1.jpeg ${base64Encode(jpeg)}`, `receipt2.png ${base64Encode(png)}`]);
    expect(await drawnInPdf(rows)).toBe(2);
  });

  it('show a converted copy of a GIF or WebP and leave the receipt alone', async () => {
    mockSaveAsync.mockImplementation(async ({ format }: { format: string }) => ({ base64: base64Encode(format === 'png' ? png : jpeg) }));
    const before = [row('a.gif', 'image/gif', gif), row('b.jpg', 'image/jpeg', webp)];
    const rows = await withPictures(before);
    expect(rows.map((item) => item.receipt)).toEqual(before.map((item) => item.receipt));
    expect(media(rows)).toEqual([`receipt1.png ${base64Encode(png)}`, `receipt2.jpeg ${base64Encode(jpeg)}`]);
    expect(await drawnInPdf(rows)).toBe(2);
  });

  it('leave an SVG to the app', async () => {
    const before = [row('a.svg', 'image/svg+xml', starting('<svg xmlns='))];
    expect(await withPictures(before)).toEqual(before);
    expect(mockManipulate).not.toHaveBeenCalled();
  });

  it('still come out when one picture cannot be converted', async () => {
    mockSaveAsync.mockRejectedValueOnce(new Error('cannot decode')).mockResolvedValue({ base64: base64Encode(png) });
    const rows = await withPictures([row('a.gif', 'image/gif', gif), row('b.gif', 'image/gif', gif), row('bill.pdf', 'application/pdf', starting('%PDF-1.7')), row('text.jpg', 'image/jpeg', starting('no picture'))]);
    expect(media(rows)).toEqual([`receipt1.png ${base64Encode(png)}`]);
    expect(await drawnInPdf(rows)).toBe(1);
    const notes = XLSX.utils.sheet_to_json<string[]>(XLSX.read(buildReportWorkbook([table], rows), { type: 'array' }).Sheets.Receipts, { header: 1, defval: '' }).slice(1).map((cells) => cells[7]);
    expect(notes).toEqual([expect.stringMatching(/^This picture could not be added/), '', expect.stringMatching(/^Not a picture/), expect.stringMatching(/^This picture could not be added/)]);
    expect(mockManipulate).toHaveBeenCalledTimes(2);
  });
});
