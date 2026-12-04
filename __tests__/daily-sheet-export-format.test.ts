import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import fontkit from '@pdf-lib/fontkit';
import * as pdfLib from 'pdf-lib';
import * as XLSX from 'xlsx';
import type { DailyExpenseEntry, DailyExpenseField, DailyExpenseSheet, ReceiptAttachment } from '../src/domain/types';
import { dailyExpenseEntriesToCsv, dailyExpenseReportRows, dailyReceiptsToCsv, previewDailyExpenseCsv } from '../src/domain/expenseSheet';

const exported: { name: string; bytes: Uint8Array }[] = [];
jest.mock('../src/services/files', () => ({
  exportBinaryFile: jest.fn(async (name: string, bytes: Uint8Array) => { exported.push({ name, bytes }); }),
}));
// eslint-disable-next-line import/first
import { exportDailyExpenseXlsx, renderDailyExpensePdf } from '../src/services/expenseSheetFiles';
// eslint-disable-next-line import/first
import { excelDateSerial } from '../src/services/reportFiles';

const sheet = { id: 's1', name: 'Daily', fieldIds: ['f1'], createdAt: '2026-11-01T00:00:00.000Z' } as DailyExpenseSheet;
const fields: DailyExpenseField[] = [{ id: 'f1', name: 'Paid by', type: 'text', options: [], required: false }];
const entry = (id: string, date: string, amountMinor: number, currency = 'BDT'): DailyExpenseEntry => ({
  id, sheetId: 's1', date, amountMinor, currency, category: `Place ${id}`, note: '', customValues: { f1: 'Cash' },
});
// Deliberately newest first, the way the screen lists them.
const entries = [entry('c', '2026-11-26', 25000), entry('d', '2026-11-26', 500, 'USD'), entry('b', '2026-11-21', 42000), entry('a', '2026-11-20', 22000)];
const receipt = (id: string, recordId: string, createdAt: string): ReceiptAttachment => ({
  id, recordType: 'daily_expense', recordId, fileName: `${id}.jpg`, mimeType: 'image/jpeg', sizeBytes: 2048, dataBase64: 'AA==', createdAt,
});

beforeEach(() => { exported.length = 0; });

async function exportedRows() {
  await exportDailyExpenseXlsx('out.xlsx', sheet, entries, fields, [receipt('late', 'c', '2026-11-26T10:00:00Z'), receipt('early', 'a', '2026-11-20T09:00:00Z')]);
  const book = XLSX.read(exported[0].bytes, { type: 'array', cellStyles: true });
  return { book, ws: book.Sheets.Daily };
}

describe('daily sheet exports', () => {
  it('list entries oldest first in every format', async () => {
    expect(dailyExpenseEntriesToCsv(entries, fields).split('\n').slice(1, 5).map((line) => line.slice(0, 10)))
      .toEqual(['2026-11-20', '2026-11-21', '2026-11-26', '2026-11-26']);
    expect(dailyExpenseReportRows(entries).filter((row) => row.kind === 'entry').map((row) => row.kind === 'entry' && row.entry.id))
      .toEqual(['a', 'b', 'c', 'd']);
  });

  it('write real dates and numbers to Excel', async () => {
    const { ws } = await exportedRows();
    expect(ws.A2).toMatchObject({ t: 'n', v: excelDateSerial('2026-11-20') });
    expect(ws.A2.w).toBe('2026-11-20');
    expect(ws.C2).toMatchObject({ t: 'n', v: 220 });
    expect(ws.C2.w).toBe('220.00');
    expect((ws['!cols'] ?? [])[0]?.wch).toBeGreaterThanOrEqual(10);
  });

  it('put day totals in the Amount column, one line per currency', async () => {
    const { ws } = await exportedRows();
    const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true });
    const totals = rows.filter((row) => row[1] === 'Total for 2026-11-26');
    expect(totals.map((row) => [row[2], row[3]])).toEqual([[250, 'BDT'], [5, 'USD']]);
    const grand = rows.filter((row) => row[1] === 'Grand Total');
    expect(grand.map((row) => [row[2], row[3]])).toEqual([[890, 'BDT'], [5, 'USD']]);
  });

  it('reads its own Excel file back through the importer', async () => {
    const { ws } = await exportedRows();
    const preview = previewDailyExpenseCsv(XLSX.utils.sheet_to_csv(ws), 'BDT', [], fields);
    expect(preview.every((row) => !row.error)).toBe(true);
    expect(preview.map((row) => [row.entry?.date, row.entry?.amountMinor, row.entry?.currency])).toEqual([
      ['2026-11-20', 22000, 'BDT'], ['2026-11-21', 42000, 'BDT'], ['2026-11-26', 25000, 'BDT'], ['2026-11-26', 500, 'USD'],
    ]);
  });

  it('list receipts by date in Excel and in the receipts CSV', async () => {
    const { book } = await exportedRows();
    const rows = XLSX.utils.sheet_to_json<string[]>(book.Sheets.Receipts, { header: 1 });
    expect(rows.slice(1).map((row) => [row[2], row[3], row[4]])).toEqual([[220, 'BDT', 'early.jpg'], [250, 'BDT', 'late.jpg']]);
    const csv = dailyReceiptsToCsv([receipt('late', 'c', '2026-11-26T10:00:00Z'), receipt('early', 'a', '2026-11-20T09:00:00Z')], entries);
    expect(csv.split('\n')).toEqual(['Date,Place,File name,Type,Size (KB)', '2026-11-20,Place a,early.jpg,image/jpeg,2', '2026-11-26,Place c,late.jpg,image/jpeg,2', '']);
  });

  it('keep an Excel date on the same day whatever the time zone', () => {
    expect(excelDateSerial('1900-03-01')).toBe(61);
    expect(excelDateSerial('2026-11-20')).toBe(46346);
  });
});

describe('daily sheet PDF', () => {
  it('draws day totals under the Amount column, with receipts at the end by date', async () => {
    const drawn: { text: string; x: number; right: number; page: number }[] = [];
    let pageNo = 0;
    const draw = jest.spyOn(pdfLib.PDFPage.prototype, 'drawText').mockImplementation(function (this: object, text: string, options?: { x?: number; size?: number; font?: pdfLib.PDFFont }) {
      const x = options?.x ?? 0;
      drawn.push({ text, x, right: x + (options?.font?.widthOfTextAtSize(text, options.size ?? 0) ?? 0), page: pageNo });
    });
    const add = pdfLib.PDFDocument.prototype.addPage;
    const addPage = jest.spyOn(pdfLib.PDFDocument.prototype, 'addPage').mockImplementation(function (this: pdfLib.PDFDocument, ...args: Parameters<typeof add>) {
      pageNo++;
      return add.apply(this, args);
    });
    const font = (name: string) => new Uint8Array(readFileSync(join(__dirname, '..', 'assets', 'fonts', name)));
    const fonts = { regular: font('Caladea-Regular.ttf'), bold: font('Caladea-Bold.ttf'), fallback: font('NotoSerifBengali.ttf') };
    const pdfReceipt = { ...receipt('early', 'a', '2026-11-20T09:00:00Z'), fileName: 'bill.pdf', mimeType: 'application/pdf' };
    await renderDailyExpensePdf(pdfLib, fontkit, fonts, sheet, entries, fields, [receipt('late', 'c', '2026-11-26T10:00:00Z'), pdfReceipt]);
    draw.mockRestore();
    addPage.mockRestore();

    // Amounts are right-aligned under a right-aligned header, so their right edges match.
    const amountRight = drawn.find((item) => item.text === '220.00' && item.page === 1)!.right;
    expect(drawn.find((item) => item.text === 'Amount')!.right).toBeCloseTo(amountRight, 3);
    expect(drawn.filter((item) => item.text === '250.00').map((item) => item.right)).toEqual([amountRight, amountRight].map((r) => expect.closeTo(r, 3)));
    expect(drawn.find((item) => item.text === '5.00')!.right).toBeCloseTo(amountRight, 3);
    const captions = drawn.filter((item) => item.page > 1 && /\.(jpg|pdf)$/.test(item.text)).map((item) => item.text);
    expect(captions).toEqual(['2026-11-20 - Place a - 220.00 BDT - bill.pdf', '2026-11-26 - Place c - 250.00 BDT - late.jpg']);
  });
});
