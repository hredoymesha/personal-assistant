import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import fontkit from '@pdf-lib/fontkit';
import * as pdfLib from 'pdf-lib';
import * as XLSX from 'xlsx';
import { utf8Decode } from '../src/crypto/bytes';
import { dailyExpenseEntriesToCsv, dailyExpenseReportRows, previewDailyExpenseCsv } from '../src/domain/expenseSheet';
import { sampleData, withoutSampleData } from '../src/domain/sample';
import type { DailyExpenseEntry, ReceiptAttachment } from '../src/domain/types';
import { validateAppData } from '../src/domain/validation';
import { cycleMonthCsv, cycleMonthReport } from '../src/services/cycleExport';
import { buildReportWorkbook, renderReportPdf, type ReportFonts, type ReportTable } from '../src/services/reportFiles';

const font = (name: string) => new Uint8Array(readFileSync(join(__dirname, '..', 'assets', 'fonts', name)));
const fonts: ReportFonts = { regular: font('Caladea-Regular.ttf'), bold: font('Caladea-Bold.ttf'), fallback: font('NotoSerifBengali.ttf') };

const entry = (id: string, date: string, amountMinor: number, category = `Place ${id}`): DailyExpenseEntry => ({
  id, sheetId: 's1', date, amountMinor, currency: 'BDT', category, note: '', customValues: {},
});

const table: ReportTable = {
  title: 'Daily', sheetName: 'Daily',
  columns: [{ label: 'Date', width: 12 }, { label: 'Place', width: 20 }, { label: 'Amount', width: 12 }],
  rows: [
    { cells: [{ date: '2026-11-20' }, 'Tea', { minor: 2000, currency: 'BDT' }] },
    { kind: 'grand_total', cells: ['', 'Grand Total', { minor: 2000, currency: 'BDT' }] },
  ],
};

function zipText(bytes: Uint8Array, path: string): string {
  const zip = XLSX.CFB.read(bytes, { type: 'array' });
  return utf8Decode(XLSX.CFB.find(zip, path).content);
}

describe('Excel styling', () => {
  const bytes = buildReportWorkbook([table]);
  const styles = zipText(bytes, '/xl/styles.xml');

  it('uses Cambria and drops the unused East Asian time format', () => {
    expect(styles).toContain('<name val="Cambria"/>');
    expect(styles).not.toContain('Calibri');
    expect(styles).not.toMatch(/上午|時/);
    expect(zipText(bytes, '/xl/theme/theme1.xml')).toContain('<a:minorFont><a:latin typeface="Cambria"/>');
  });

  it('sets the header and total rows in bold and keeps the header in view', () => {
    const xfs = styles.match(/<cellXfs count="\d+">(.*?)<\/cellXfs>/)![1].match(/<xf [^>]*>/g)!;
    const sheet = zipText(bytes, '/xl/worksheets/sheet1.xml');
    const fontOf = (ref: string) => {
      const cell = sheet.match(new RegExp(`<c r="${ref}"([^>]*)>`))![1];
      const s = Number(cell.match(/ s="(\d+)"/)?.[1] ?? 0);
      return Number(xfs[s].match(/fontId="(\d+)"/)![1]);
    };
    expect([fontOf('A1'), fontOf('C1'), fontOf('B3'), fontOf('C3')]).toEqual([1, 1, 1, 1]);
    expect([fontOf('A2'), fontOf('B2'), fontOf('C2')]).toEqual([0, 0, 0]);
    expect(sheet).toContain('state="frozen"');
  });

  it('still reads back with real dates and numbers', () => {
    const ws = XLSX.read(bytes, { type: 'array' }).Sheets.Daily;
    expect(ws.C2).toMatchObject({ t: 'n', v: 20, w: '20.00' });
    expect(ws.A2.w).toBe('2026-11-20');
    expect(ws.C3).toMatchObject({ t: 'n', v: 20 });
  });
});

describe('PDF text and fonts', () => {
  async function render(tables: ReportTable[], subtitle?: string) {
    const drawn: { text: string; size: number; font: string }[] = [];
    const spy = jest.spyOn(pdfLib.PDFPage.prototype, 'drawText').mockImplementation(function (this: object, text: string, options?: { size?: number; font?: pdfLib.PDFFont }) {
      drawn.push({ text, size: options?.size ?? 0, font: options?.font?.name ?? '' });
    });
    const bytes = await renderReportPdf(pdfLib, fontkit, fonts, 'Report', tables, [], { subtitle });
    spy.mockRestore();
    const doc = await pdfLib.PDFDocument.load(bytes);
    const fontNames = doc.context.enumerateIndirectObjects()
      .map(([, obj]) => (obj instanceof pdfLib.PDFDict ? String(obj.get(pdfLib.PDFName.of('BaseFont')) ?? '') : ''))
      .filter(Boolean);
    return { drawn, bytes, fontNames };
  }

  it('leaves the large Bengali font out when every letter is Latin', async () => {
    const { fontNames, bytes, drawn } = await render([table], 'Period: 2026-11-20 · Exported 2026-12-04');
    expect(fontNames.some((name) => /Caladea/.test(name))).toBe(true);
    expect(fontNames.some((name) => /Bengali/.test(name))).toBe(false);
    expect(bytes.length).toBeLessThan(400_000);
    expect(drawn.map((item) => item.text)).toContain('Period: 2026-11-20 · Exported 2026-12-04');
  });

  it('draws Bengali and ৳ with the Bengali font and the rest in Caladea', async () => {
    const bengali: ReportTable = { ...table, rows: [{ cells: [{ date: '2026-11-20' }, 'চা ৳20 tea', { minor: 2000, currency: 'BDT' }] }] };
    const { drawn, fontNames } = await render([bengali]);
    expect(fontNames.some((name) => /Bengali/.test(name))).toBe(true);
    const runs = drawn.filter((item) => ['চা ৳', '20 tea', 'চা', '৳'].some((part) => item.text.includes(part)));
    expect(runs.find((item) => item.text.includes('চা'))!.font).toMatch(/Bengali/);
    expect(runs.find((item) => item.text.includes('tea'))!.font).toMatch(/Caladea/);
  });

  it('gives every shaped Bengali glyph a width, so letters are not spaced apart', async () => {
    const words = ['নাস্তা', 'অফিসের', 'কর্মী', 'ক্ষুধা'];
    const bengali: ReportTable = { ...table, rows: [{ cells: [{ date: '2026-11-20' }, words.join(' '), { minor: 2000, currency: 'BDT' }] }] };
    const doc = await pdfLib.PDFDocument.load(await renderReportPdf(pdfLib, fontkit, fonts, 'Report', [bengali]));
    const widthsById = new Map<number, number>();
    for (const [, obj] of doc.context.enumerateIndirectObjects()) {
      if (!(obj instanceof pdfLib.PDFDict) || !/Bengali/.test(String(obj.get(pdfLib.PDFName.of('BaseFont')) ?? ''))) continue;
      const w = obj.lookup(pdfLib.PDFName.of('W'));
      if (!(w instanceof pdfLib.PDFArray)) continue;
      for (let i = 0; i < w.size(); i += 2) {
        const first = (w.lookup(i) as pdfLib.PDFNumber).asNumber();
        (w.lookup(i + 1) as pdfLib.PDFArray).asArray().forEach((value, k) => widthsById.set(first + k, (value as pdfLib.PDFNumber).asNumber()));
      }
    }
    const shaper = fontkit.create(Buffer.from(fonts.fallback));
    const glyphs = words.flatMap((word) => shaper.layout(word).glyphs);
    expect(glyphs.some((glyph) => glyph.codePoints.length !== 1)).toBe(true);
    for (const glyph of glyphs) expect([String.fromCodePoint(...glyph.codePoints), widthsById.has(glyph.id)]).toEqual([String.fromCodePoint(...glyph.codePoints), true]);
  });

  it('prints totals in bold at the same size as other rows', async () => {
    const { drawn } = await render([table]);
    const tea = drawn.find((item) => item.text === 'Tea')!;
    const total = drawn.find((item) => item.text === 'Grand Total')!;
    expect(total.size).toBe(tea.size);
    expect(total.font).toMatch(/Bold/);
    expect(tea.font).not.toMatch(/Bold/);
  });
});

describe('Daily sheet exports', () => {
  it('adds a total under a day only when the day has more than one entry', () => {
    const rows = dailyExpenseReportRows([entry('a', '2026-11-20', 1000), entry('b', '2026-11-21', 2000), entry('c', '2026-11-21', 3000)]);
    expect(rows.filter((row) => row.kind === 'day_total').map((row) => row.kind === 'day_total' && row.date)).toEqual(['2026-11-21']);
    expect(rows.filter((row) => row.kind === 'grand_total')).toHaveLength(1);
  });

  it('puts receipt file names in the same CSV, and the file still imports', () => {
    const entries = [entry('a', '2026-11-20', 1000), entry('b', '2026-11-21', 2000)];
    const receipt = (id: string, recordId: string): ReceiptAttachment => ({
      id, recordType: 'daily_expense', recordId, fileName: `${id}.jpg`, mimeType: 'image/jpeg', sizeBytes: 10, dataBase64: 'AA==', createdAt: '2026-11-21T00:00:00Z',
    });
    const csv = dailyExpenseEntriesToCsv(entries, [], [receipt('one', 'b'), receipt('two', 'b')]);
    expect(csv.split('\n')).toEqual([
      'Date,Place,Amount,Currency,Note,Receipt files',
      '2026-11-20,Place a,10.00,BDT,,',
      '2026-11-21,Place b,20.00,BDT,,one.jpg; two.jpg',
      '',
    ]);
    expect(previewDailyExpenseCsv(csv).map((row) => [row.error, row.entry?.amountMinor])).toEqual([[undefined, 1000], [undefined, 2000]]);
    expect(dailyExpenseEntriesToCsv(entries)).not.toContain('Receipt files');
  });
});

describe('Cycle export', () => {
  const today = '2026-11-26';
  const data = sampleData(today);

  it('lists bills by due date with readable status and who paid', () => {
    const [bills] = cycleMonthReport(data, '2026-11', today).tables;
    const rows = bills.rows.filter((row) => !row.kind);
    const due = rows.map((row) => (row.cells[2] as { date: string }).date);
    expect(due).toEqual([...due].sort());
    expect(bills.columns.at(-1)!.label).toBe('Paid by');
    for (const row of rows) {
      expect(['Upcoming', 'Due soon', 'Paid', 'Overdue', 'Paused', 'Skipped', 'Completed']).toContain(row.cells[3]);
      expect(String(row.cells[9]).length).toBeGreaterThan(0);
    }
    const karim = (data.cycleBills ?? []).find((bill) => bill.paidBy && bill.paidBy !== 'self');
    if (karim) expect(rows.find((row) => row.cells[0] === karim.name)!.cells[9]).not.toBe('You');
  });

  it('totals expected, carried in, paid and remaining per currency', () => {
    const [bills] = cycleMonthReport(data, '2026-11', today).tables;
    const rows = bills.rows.filter((row) => !row.kind);
    const total = bills.rows.find((row) => row.kind === 'grand_total')!;
    const sum = (index: number) => rows.reduce((acc, row) => acc + (row.cells[index] as { minor: number }).minor, 0);
    expect([4, 5, 6, 7].map((index) => (total.cells[index] as { minor: number }).minor)).toEqual([4, 5, 6, 7].map(sum));
  });

  it('keeps receipts in the one CSV file as their own section', () => {
    const csv = cycleMonthCsv(cycleMonthReport(data, '2026-11', today));
    expect(csv).toContain('\nReceipts\nDate,Place,Amount,Currency,File name,Type,Size (KB)\n');
    expect(csv).toContain('\n2026-11-26,Sample: Electricity Bill,500.00,BDT,sample-electricity-payment.jpg,image/jpeg,');
  });
});

describe('Sample receipts', () => {
  const data = sampleData('2026-12-04');

  it('come with the sample on every kind of record, are valid, and are tied to sample records', () => {
    expect(data.receiptAttachments).toHaveLength(10);
    expect(new Set(data.receiptAttachments.map((r) => r.recordType))).toEqual(new Set([
      'expense', 'debt', 'wallet', 'wallet_entry', 'wallet_transfer', 'mess_expense', 'daily_expense', 'cycle_bill', 'cycle_payment', 'cycle_income',
    ]));
    expect(validateAppData(data).ok).toBe(true);
    expect(data.receiptAttachments.every((r) => r.id.startsWith('sample_') && r.recordId.startsWith('sample_'))).toBe(true);
    for (const receipt of data.receiptAttachments) {
      expect(receipt.mimeType).toBe('image/jpeg');
      expect(Buffer.from(receipt.dataBase64, 'base64').subarray(0, 2).toString('hex')).toBe('ffd8');
    }
  });

  it('never catch a receipt the user added', () => {
    const own = [
      { ...data.receiptAttachments[0], id: 'receipt_x', recordId: 'exp_abc' },
      { ...data.receiptAttachments[0], id: 'receipt_y', recordId: 'sample_e1' },
    ];
    expect(withoutSampleData({ ...data, receiptAttachments: [...data.receiptAttachments, ...own] }).receiptAttachments).toEqual(own);
  });

  it('are removed together with the sample data', () => {
    expect(withoutSampleData(data).receiptAttachments).toEqual([]);
  });
});
