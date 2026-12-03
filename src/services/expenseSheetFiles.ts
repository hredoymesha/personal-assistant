import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';
import { Platform } from 'react-native';
import { dailyExpenseReportRows, dailyReceiptRows } from '../domain/expenseSheet';
import type { DailyExpenseEntry, DailyExpenseField, DailyExpenseSheet, ReceiptAttachment } from '../domain/types';
import { exportBinaryFile } from './files';
import { loadFontkit, type Fontkit } from './fontkit';
import { loadPdfLib } from './pdfLib';
import { buildReportWorkbook, renderReportPdf, XLSX_MIME, type ReportTable } from './reportFiles';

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
  const bytes = buildReportWorkbook([dailySheetTable(sheet, entries, fields)], dailyReceiptRows(receipts, entries));
  await exportBinaryFile(filename, bytes, XLSX_MIME);
}

export async function loadReportFont(): Promise<Uint8Array> {
  const asset = Asset.fromModule(require('../../assets/fonts/NotoSerifBengali.ttf'));
  await asset.downloadAsync();
  if (asset.localUri && Platform.OS !== 'web') return new File(asset.localUri).bytes();
  const response = await fetch(asset.uri);
  return new Uint8Array(await response.arrayBuffer());
}

export async function exportDailyExpensePdf(
  filename: string,
  sheet: DailyExpenseSheet,
  entries: DailyExpenseEntry[],
  fields: DailyExpenseField[],
  receipts: ReceiptAttachment[] = [],
): Promise<void> {
  const [pdfLib, fontkit] = await Promise.all([loadPdfLib(), loadFontkit()]);
  const bytes = await renderDailyExpensePdf(pdfLib, fontkit, await loadReportFont(), sheet, entries, fields, receipts);
  await exportBinaryFile(filename, bytes, 'application/pdf');
}

export function renderDailyExpensePdf(
  pdfLib: typeof import('pdf-lib'),
  fontkit: Fontkit,
  fontBytes: Uint8Array,
  sheet: DailyExpenseSheet,
  entries: DailyExpenseEntry[],
  fields: DailyExpenseField[],
  receipts: ReceiptAttachment[] = [],
): Promise<Uint8Array> {
  return renderReportPdf(pdfLib, fontkit, fontBytes, sheet.name, [dailySheetTable(sheet, entries, fields)], dailyReceiptRows(receipts, entries));
}
