import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import fontkit from '@pdf-lib/fontkit';
import * as pdfLib from 'pdf-lib';
import { dailyExpenseReportRows } from '../src/domain/expenseSheet';
import { sampleData } from '../src/domain/sample';
import type { DailyExpenseEntry, Expense } from '../src/domain/types';
import { expensesReport } from '../src/services/moneyExport';
import { renderReportPdf, type ReportFonts, type ReportTable } from '../src/services/reportFiles';

const font = (name: string) => new Uint8Array(readFileSync(join(__dirname, '..', 'assets', 'fonts', name)));
const fonts: ReportFonts = { regular: font('Caladea-Regular.ttf'), bold: font('Caladea-Bold.ttf'), fallback: font('NotoSerifBengali.ttf') };

const notes = (rows: string[]): ReportTable => ({
  title: 'Notes', sheetName: 'Notes', columns: [{ label: 'Note', width: 20 }, { label: 'More', width: 80 }],
  rows: rows.map((note) => ({ cells: [note, ''] })),
});
const NOTE_WIDTH = 770 * 0.2 - 6;

async function render(table: ReportTable) {
  const drawn: string[] = [];
  const measured: string[] = [];
  const { drawText } = pdfLib.PDFPage.prototype;
  const { widthOfTextAtSize } = pdfLib.PDFFont.prototype;
  const draw = jest.spyOn(pdfLib.PDFPage.prototype, 'drawText').mockImplementation(function (this: pdfLib.PDFPage, text, options) {
    drawn.push(text);
    drawText.call(this, text, options);
  });
  const width = jest.spyOn(pdfLib.PDFFont.prototype, 'widthOfTextAtSize').mockImplementation(function (this: pdfLib.PDFFont, text, size) {
    measured.push(text);
    return widthOfTextAtSize.call(this, text, size);
  });
  try {
    await renderReportPdf(pdfLib, fontkit, fonts, 'Report', [table]);
  } finally {
    draw.mockRestore();
    width.mockRestore();
  }
  return { drawn, measured };
}

async function widthIn(name: keyof ReportFonts) {
  const pdf = await pdfLib.PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const embedded = await pdf.embedFont(fonts[name], { subset: false });
  return (text: string) => embedded.widthOfTextAtSize(text, 9);
}

describe('cutting long texts in a PDF', () => {
  it('keeps as many letters as the column holds', async () => {
    const width = await widthIn('regular');
    for (const note of ['Lunch with everyone from the office after the long meeting', 'WAVE '.repeat(40).trim(), 'i'.repeat(400)]) {
      const { drawn } = await render(notes([note]));
      const shown = drawn.find((text) => text.endsWith('...'))!;
      const kept = shown.slice(0, -3);
      expect(note.startsWith(kept)).toBe(true);
      expect(width(shown)).toBeLessThanOrEqual(NOTE_WIDTH);
      expect(width(`${note.slice(0, kept.length + 1)}...`)).toBeGreaterThan(NOTE_WIDTH);
    }
  });

  it('keeps as much Bengali as the column holds', async () => {
    const [latin, bengali] = [await widthIn('regular'), await widthIn('fallback')];
    const note = 'ক্ষুধা স্ত্রী বিদ্যুৎ লক্ষ্মী সৌন্দর্য '.replace(/ /g, '').repeat(6);
    const { drawn } = await render(notes([note]));
    const kept = drawn.find((text) => text.length > 5 && note.startsWith(text))!;
    const letters = Array.from(note);
    const next = letters.slice(0, Array.from(kept).length + 1).join('');
    expect(bengali(kept) + latin('...')).toBeLessThanOrEqual(NOTE_WIDTH);
    expect(bengali(next) + latin('...')).toBeGreaterThan(NOTE_WIDTH);
  });

  it('leaves a text that fits as it is', async () => {
    const { drawn } = await render(notes(['Tea', '', 'চা']));
    expect(drawn).toEqual(expect.arrayContaining(['Tea', 'চা']));
    expect(drawn.some((text) => text.endsWith('...'))).toBe(false);
  });

  it('finds the cut of a very long note in a few steps', async () => {
    const { measured } = await render(notes(['word '.repeat(200)]));
    expect(measured.filter((text) => text.startsWith('word ')).length).toBeLessThan(20);
  });
});

describe('long reports', () => {
  it('lets other work run while the PDF is written', async () => {
    let clock = 0;
    const now = jest.spyOn(Date, 'now').mockImplementation(() => (clock += 50));
    let turns = 0;
    let running = true;
    const count = () => { if (running) { turns += 1; setTimeout(count, 0); } };
    const writing = renderReportPdf(pdfLib, fontkit, fonts, 'Report', [notes(Array.from({ length: 300 }, (_, i) => `Note ${i}`))]);
    const save = jest.spyOn(pdfLib.PDFDocument.prototype, 'save').mockImplementation(async () => { running = false; return new Uint8Array(); });
    setTimeout(count, 0);
    try {
      await writing;
    } finally {
      running = false;
      now.mockRestore();
      save.mockRestore();
    }
    expect(turns).toBeGreaterThan(20);
  });

  it('adds up each day and currency of a mixed-up Daily sheet', () => {
    const entries = Array.from({ length: 400 }, (_, i): DailyExpenseEntry => ({
      id: `e${(i * 37) % 400}`, sheetId: 's', date: `2026-11-${String(1 + ((i * 7) % 23)).padStart(2, '0')}`, category: 'Tea', amountMinor: 100 + i, currency: i % 3 ? 'BDT' : 'USD', customValues: {}, note: '',
    }));
    const rows = dailyExpenseReportRows(entries);
    const totals = rows.flatMap((row) => (row.kind === 'day_total' ? [[row.date, row.currency, row.amountMinor]] : []));
    const expected = [...new Set(entries.map((entry) => entry.date))].sort().flatMap((date) => ['BDT', 'USD'].map((currency) => [
      date, currency, entries.filter((entry) => entry.date === date && entry.currency === currency).reduce((sum, entry) => sum + entry.amountMinor, 0),
    ]));
    expect(totals).toEqual(expected);
    expect(rows.filter((row) => row.kind === 'entry')).toHaveLength(400);
  });

  it('puts expenses in date order and adds up every category', () => {
    const base = sampleData('2026-12-26');
    const expenses = Array.from({ length: 300 }, (_, i): Expense => ({
      ...base.expenses[0], id: `x${(i * 29) % 300}`, date: `2026-${String(1 + (i % 12)).padStart(2, '0')}-05`, category: ['Food', 'Rent', 'Travel'][i % 3], amountMinor: 100 + i, currency: 'BDT', note: '',
    }));
    const [list, byCategory] = expensesReport({ ...base, expenses, messExpenses: [], receiptAttachments: [] }, 'all').tables;
    const dates = list.rows.filter((row) => !row.kind).map((row) => (row.cells[0] as { date: string }).date);
    expect(dates).toEqual([...dates].sort());
    const sums = Object.fromEntries(byCategory.rows.filter((row) => !row.kind).map((row) => [row.cells[0], [row.cells[1], (row.cells[2] as { minor: number }).minor]]));
    const sum = (rest: number) => expenses.filter((_, i) => i % 3 === rest).reduce((total, e) => total + e.amountMinor, 0);
    expect(sums).toEqual({ Food: ['100', sum(0)], Rent: ['100', sum(1)], Travel: ['100', sum(2)] });
  });
});
