import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import fontkit from '@pdf-lib/fontkit';
import * as pdfLib from 'pdf-lib';
import * as XLSX from 'xlsx';
import { base64Decode, base64Encode, utf8Decode } from '../src/crypto/bytes';
import type { ReceiptRow } from '../src/domain/expenseSheet';
import { SAMPLE_RECEIPT_JPEGS } from '../src/domain/sampleReceipts';
import type { ReceiptAttachment } from '../src/domain/types';
import { buildReportWorkbook, imageSize, jpegTurn, renderReportPdf, type ReportFonts, type ReportTable } from '../src/services/reportFiles';

const font = (name: string) => new Uint8Array(readFileSync(join(__dirname, '..', 'assets', 'fonts', name)));
const fonts: ReportFonts = { regular: font('Caladea-Regular.ttf'), bold: font('Caladea-Bold.ttf'), fallback: font('NotoSerifBengali.ttf') };

const jpeg = base64Decode(SAMPLE_RECEIPT_JPEGS.electricity)!;

/** The sample JPEG with an EXIF block holding just the Orientation tag. */
function withOrientation(orientation: number, little = false): Uint8Array {
  const u16 = (n: number) => (little ? [n & 255, n >> 8] : [n >> 8, n & 255]);
  const u32 = (n: number) => (little ? [n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24] : [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255]);
  const tiff = [...(little ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42), ...u32(8), ...u16(1), ...u16(0x0112), ...u16(3), ...u32(1), ...u16(orientation), 0, 0, ...u32(0)];
  const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  const app1 = [0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
  return new Uint8Array([...jpeg.slice(0, 2), ...app1, ...jpeg.slice(2)]);
}

const receipt = (id: string, mimeType: string, bytes: Uint8Array): ReceiptAttachment => ({
  id, recordType: 'daily_expense', recordId: 'e1', fileName: `${id}.${mimeType.split('/')[1]}`, mimeType,
  sizeBytes: bytes.length, dataBase64: base64Encode(bytes), createdAt: '2026-12-04T10:00:00Z',
});
const row = (item: ReceiptAttachment, date = '2026-12-04'): ReceiptRow => ({ date, place: 'Pharmacy', amount: { minor: 15000, currency: 'BDT' }, receipt: item });

const table: ReportTable = { title: 'Daily', sheetName: 'Daily', columns: [{ label: 'Date', width: 12 }], rows: [{ cells: [{ date: '2026-12-04' }] }] };

function zipText(bytes: Uint8Array, path: string): string {
  const found = XLSX.CFB.find(XLSX.CFB.read(bytes, { type: 'array' }), path);
  if (!found) throw new Error(`missing ${path}`);
  return utf8Decode(found.content);
}

describe('picture headers', () => {
  it('reads the size of a JPEG and a PNG', () => {
    expect(imageSize(jpeg, 'image/jpeg')).toEqual({ width: 300, height: 400 });
    const png = new Uint8Array(24);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0x04, 0xb0, 0, 0, 0x01, 0xf4]);
    expect(imageSize(png, 'image/png')).toEqual({ width: 1200, height: 500 });
  });

  it('gives up on files that are not what they claim to be', () => {
    expect(imageSize(new Uint8Array(30), 'image/jpeg')).toBeNull();
    expect(imageSize(jpeg.slice(0, 40), 'image/jpeg')).toBeNull();
    expect(imageSize(jpeg, 'image/png')).toBeNull();
    expect(imageSize(jpeg, 'application/pdf')).toBeNull();
  });

  it('finds the turn a phone photo needs from its EXIF orientation', () => {
    expect(jpegTurn(jpeg)).toBe(0);
    expect([1, 3, 6, 8].map((value) => jpegTurn(withOrientation(value)))).toEqual([0, 180, 90, 270]);
    expect(jpegTurn(withOrientation(6, true))).toBe(90);
    expect(jpegTurn(withOrientation(6).slice(0, 20))).toBe(0);
    expect(imageSize(withOrientation(6), 'image/jpeg')).toEqual({ width: 300, height: 400 });
  });
});

describe('Excel receipts sheet', () => {
  const bytes = buildReportWorkbook([table], [row(receipt('photo', 'image/jpeg', jpeg)), row(receipt('bill', 'application/pdf', new Uint8Array([0x25, 0x50]))), row(receipt('turned', 'image/jpeg', withOrientation(6)))]);
  const book = XLSX.read(bytes, { type: 'array' });

  it('lists date, place, amount and file for every receipt, then the picture', () => {
    const rows = XLSX.utils.sheet_to_json<unknown[]>(book.Sheets.Receipts, { header: 1, raw: false, defval: '' });
    expect(rows[0]).toEqual(['Date', 'Place', 'Amount', 'Currency', 'File name', 'Type', 'Size (KB)', 'Picture']);
    expect(rows[1].slice(0, 5)).toEqual(['2026-12-04', 'Pharmacy', '150.00', 'BDT', 'photo.jpeg']);
    expect(rows.map((cells) => cells[7])).toEqual(['Picture', '', 'Not a picture. Open it from the app or a backup.', '']);
  });

  it('puts each photo in its own row of the Picture column', () => {
    const drawing = zipText(bytes, '/xl/drawings/drawing1.xml');
    const anchors = [...drawing.matchAll(/<xdr:from><xdr:col>(\d+)<\/xdr:col><xdr:colOff>\d+<\/xdr:colOff><xdr:row>(\d+)<\/xdr:row>/g)].map((m) => [Number(m[1]), Number(m[2])]);
    expect(anchors).toEqual([[7, 1], [7, 3]]);
    expect(zipText(bytes, '/xl/drawings/_rels/drawing1.xml.rels')).toContain('Target="../media/receipt2.jpeg"');
    const media = XLSX.CFB.find(XLSX.CFB.read(bytes, { type: 'array' }), '/xl/media/receipt1.jpeg')!;
    expect(Buffer.from(media.content)).toEqual(Buffer.from(jpeg));
    expect(zipText(bytes, '/xl/worksheets/sheet2.xml')).toMatch(/<drawing r:id="rId1"\/><\/worksheet>$/);
    expect(zipText(bytes, '/xl/worksheets/_rels/sheet2.xml.rels')).toContain('Target="../drawings/drawing1.xml"');
    expect(zipText(bytes, '/[Content_Types].xml')).toContain('<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>');
  });

  it('stands a sideways photo upright in a box of its upright size', () => {
    const drawing = zipText(bytes, '/xl/drawings/drawing1.xml');
    const [, turned] = drawing.split('</xdr:twoCellAnchor>');
    const offsets = [...turned.matchAll(/<xdr:(?:colOff|rowOff)>(\d+)</g)].map((m) => Number(m[1]) / 9525);
    // Stored 300 x 400 is seen 400 x 300 and scales to 240 x 180. The anchor is that box; the
    // picture keeps its stored shape (180 x 240) and a quarter turn.
    expect(offsets).toEqual([6, 6, 6 + 240, 6 + 180]);
    expect(turned).toContain(`<a:xfrm rot="5400000"><a:off x="0" y="0"/><a:ext cx="${180 * 9525}" cy="${240 * 9525}"/>`);
  });

  it('makes each picture row tall enough for its picture', () => {
    const sheet = zipText(bytes, '/xl/worksheets/sheet2.xml');
    const heights = [...sheet.matchAll(/<row r="(\d+)"[^>]*?(?: ht="([\d.]+)")?[^>]*>/g)].map((m) => [Number(m[1]), m[2] ? Number(m[2]) : null]);
    expect(heights).toEqual([[1, null], [2, (320 + 12) * 0.75], [3, null], [4, (180 + 12) * 0.75]]);
  });

  it('leaves workbooks without receipts free of drawings', () => {
    const plain = XLSX.CFB.read(buildReportWorkbook([table]), { type: 'array' });
    expect(plain.FullPaths.some((path: string) => path.includes('drawing') || path.includes('/media/'))).toBe(false);
  });
});

describe('PDF receipts', () => {
  it('stands a sideways photo upright and gives the amount in the caption', async () => {
    const drawImage = jest.spyOn(pdfLib.PDFPage.prototype, 'drawImage');
    const drawText = jest.spyOn(pdfLib.PDFPage.prototype, 'drawText');
    try {
      await renderReportPdf(pdfLib, fontkit, fonts, 'Report', [table], [row(receipt('turned', 'image/jpeg', withOrientation(6)))]);
      const options = drawImage.mock.calls[0][1]!;
      // 300 x 400 stored is 400 x 300 seen; it fits 520 x 400 as it is, turned a quarter clockwise.
      expect(options.rotate).toEqual(pdfLib.degrees(-90));
      expect([options.width, options.height]).toEqual([300, 400]);
      expect(drawText.mock.calls.map(([text]) => text)).toContain('2026-12-04 - Pharmacy - 150.00 BDT - turned.jpeg');
    } finally {
      drawImage.mockRestore();
      drawText.mockRestore();
    }
  });
});
