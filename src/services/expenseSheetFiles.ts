import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';
import { Platform } from 'react-native';
import { toDateStr } from '../domain/dates';
import { dailyExpenseReportRows, dailyReceiptRows } from '../domain/expenseSheet';
import type { DailyExpenseEntry, DailyExpenseField, DailyExpenseSheet, ReceiptAttachment } from '../domain/types';
import { exportBinaryFile } from './files';
import { loadFontkit, type Fontkit } from './fontkit';
import { loadPdfLib } from './pdfLib';
import { withPictures } from './receiptImage';
import { buildReportWorkbook, renderReportPdf, XLSX_MIME, type ReportFonts, type ReportTable } from './reportFiles';

export { worksheetName } from './reportFiles';

function dailySheetTable(sheet: DailyExpenseSheet, entries: DailyExpenseEntry[], fields: DailyExpenseField[]): ReportTable {
  const blanks = fields.map(() => '');
  return {
    title: sheet.name,
    sheetName: sheet.name,
    columns: [
      { label: 'Date', width: 12 },
      { label: 'Place', width: 26 },
      { label: 'Amount', width: 12 },
      { label: 'Currency', width: 9 },
      { label: 'Note', width: 32 },
      ...fields.map((field) => ({ label: field.name, width: 18 })),
    ],
    rows: dailyExpenseReportRows(entries).map((row) => {
      if (row.kind === 'entry') {
        const { entry } = row;
        return { cells: [{ date: entry.date }, entry.category, { minor: entry.amountMinor, currency: entry.currency }, entry.currency, entry.note ?? '', ...fields.map((field) => entry.customValues[field.id] ?? '')] };
      }
      const label = row.kind === 'day_total' ? `Total for ${row.date}` : 'Grand Total';
      return {
        kind: row.kind === 'day_total' ? 'total' as const : 'grand_total' as const,
        cells: ['', label, { minor: row.amountMinor, currency: row.currency }, row.currency, '', ...blanks],
      };
    }),
  };
}

export async function exportDailyExpenseXlsx(
  filename: string,
  sheet: DailyExpenseSheet,
  entries: DailyExpenseEntry[],
  fields: DailyExpenseField[],
  receipts: ReceiptAttachment[] = [],
): Promise<void> {
  const bytes = buildReportWorkbook([dailySheetTable(sheet, entries, fields)], await withPictures(dailyReceiptRows(receipts, entries)));
  await exportBinaryFile(filename, bytes, XLSX_MIME);
}

async function fontBytes(module: number): Promise<Uint8Array> {
  const asset = Asset.fromModule(module);
  await asset.downloadAsync();
  if (asset.localUri && Platform.OS !== 'web') return new File(asset.localUri).bytes();
  const response = await fetch(asset.uri);
  if (!response.ok) throw new Error('Could not load the report font.');
  return new Uint8Array(await response.arrayBuffer());
}

export async function loadReportFonts(): Promise<ReportFonts> {
  const [regular, bold, fallback] = await Promise.all([
    fontBytes(require('../../assets/fonts/Caladea-Regular.ttf')),
    fontBytes(require('../../assets/fonts/Caladea-Bold.ttf')),
    fontBytes(require('../../assets/fonts/NotoSerifBengali.ttf')),
  ]);
  return { regular, bold, fallback };
}

/** "Period: 2026-11-01 to 2026-11-30 · Exported 2026-12-04" for the top of a PDF. */
export function dailyReportSubtitle(entries: DailyExpenseEntry[], range: { from?: string; to?: string } = {}, exportedOn = toDateStr(new Date())): string {
  const dates = entries.map((entry) => entry.date).sort();
  const from = range.from || dates[0];
  const to = range.to || dates[dates.length - 1];
  const period = from && to ? (from === to ? from : `${from} to ${to}`) : 'no entries';
  return `Period: ${period} · Exported ${exportedOn}`;
}

export async function exportDailyExpensePdf(
  filename: string,
  sheet: DailyExpenseSheet,
  entries: DailyExpenseEntry[],
  fields: DailyExpenseField[],
  receipts: ReceiptAttachment[] = [],
  range: { from?: string; to?: string } = {},
): Promise<void> {
  const [pdfLib, fontkit, fonts] = await Promise.all([loadPdfLib(), loadFontkit(), loadReportFonts()]);
  const bytes = await renderDailyExpensePdf(pdfLib, fontkit, fonts, sheet, entries, fields, receipts, dailyReportSubtitle(entries, range));
  await exportBinaryFile(filename, bytes, 'application/pdf');
}

export async function renderDailyExpensePdf(
  pdfLib: typeof import('pdf-lib'),
  fontkit: Fontkit,
  fonts: ReportFonts,
  sheet: DailyExpenseSheet,
  entries: DailyExpenseEntry[],
  fields: DailyExpenseField[],
  receipts: ReceiptAttachment[] = [],
  subtitle = dailyReportSubtitle(entries),
): Promise<Uint8Array> {
  return renderReportPdf(pdfLib, fontkit, fonts, sheet.name, [dailySheetTable(sheet, entries, fields)], await withPictures(dailyReceiptRows(receipts, entries)), { subtitle });
}
