import type { PDFFont, PDFPage } from 'pdf-lib';
import * as XLSX from 'xlsx';
import { decimalsFor, toDecimalString } from '../domain/money';
import type { ReceiptRow } from '../domain/expenseSheet';
import { base64Decode } from '../crypto/bytes';
import type { Fontkit } from './fontkit';

// Shared writer for the Excel and PDF exports, so every report gets real number and date cells,
// the same row order and totals in the Amount column.

export type ReportCell = string | { date: string } | { minor: number; currency: string };

export interface ReportColumn { label: string; width: number }

export interface ReportRow { cells: ReportCell[]; kind?: 'total' | 'grand_total' }

export interface ReportTable {
  title: string;
  sheetName: string;
  columns: ReportColumn[];
  rows: ReportRow[];
}

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

// Excel refuses worksheet names with : \ / ? * [ ] and anything over 31 characters.
export function worksheetName(name: string): string {
  const cleaned = name.replace(/[:\\/?*[\]]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^'+|'+$/g, '').slice(0, 31).trim();
  const reserved = ['receipts', 'history'];
  return cleaned && !reserved.includes(cleaned.toLowerCase()) ? cleaned : 'Expenses';
}

/** Excel serial day number, counted in UTC so the date never shifts with the phone's time zone. */
export function excelDateSerial(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86_400_000;
}

function xlsxCell(cell: ReportCell): XLSX.CellObject {
  if (typeof cell === 'string') return { t: 's', v: cell };
  if ('date' in cell) return cell.date ? { t: 'n', v: excelDateSerial(cell.date), z: 'yyyy-mm-dd' } : { t: 's', v: '' };
  const decimals = decimalsFor(cell.currency);
  return { t: 'n', v: Number(toDecimalString(cell.minor, cell.currency)), z: decimals ? `0.${'0'.repeat(decimals)}` : '0' };
}

function appendTable(workbook: XLSX.WorkBook, table: ReportTable, name: string) {
  const worksheet: XLSX.WorkSheet = {};
  const all = [table.columns.map((column) => column.label as ReportCell), ...table.rows.map((row) => row.cells)];
  all.forEach((cells, r) => cells.forEach((cell, c) => {
    worksheet[XLSX.utils.encode_cell({ r, c })] = xlsxCell(cell);
  }));
  const lastColumn = XLSX.utils.encode_col(table.columns.length - 1);
  worksheet['!ref'] = `A1:${lastColumn}${Math.max(all.length, 1)}`;
  worksheet['!cols'] = table.columns.map((column) => ({ wch: column.width }));
  worksheet['!autofilter'] = { ref: `A1:${lastColumn}${Math.max(all.length, 1)}` };
  XLSX.utils.book_append_sheet(workbook, worksheet, name);
}

export function reportReceiptTable(receipts: ReceiptRow[]): ReportTable {
  return {
    title: 'Receipts',
    sheetName: 'Receipts',
    columns: [{ label: 'Date', width: 12 }, { label: 'Place', width: 28 }, { label: 'File name', width: 36 }, { label: 'Type', width: 16 }, { label: 'Size (KB)', width: 10 }],
    rows: receipts.map(({ date, place, receipt }) => ({
      cells: [date, place, receipt.fileName, receipt.mimeType, String(Math.ceil(receipt.sizeBytes / 1024))],
    })),
  };
}

export function buildReportWorkbook(tables: ReportTable[], receipts: ReceiptRow[] = []): Uint8Array {
  const workbook = XLSX.utils.book_new();
  const used = new Set<string>();
  for (const table of tables) {
    let name = worksheetName(table.sheetName);
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${worksheetName(table.sheetName).slice(0, 26)} (${n})`;
    used.add(name.toLowerCase());
    appendTable(workbook, table, name);
  }
  // worksheetName never returns "Receipts", so this tab can't clash. A cell holds at most
  // 32,767 characters, so the photos themselves go in the PDF export.
  if (receipts.length > 0) appendTable(workbook, reportReceiptTable(receipts), 'Receipts');
  return new Uint8Array(XLSX.write(workbook, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer);
}

type PdfColor = NonNullable<NonNullable<Parameters<PDFPage['drawText']>[1]>['color']>;

function pdfText(cell: ReportCell): string {
  if (typeof cell === 'string') return cell;
  if ('date' in cell) return cell.date;
  return toDecimalString(cell.minor, cell.currency);
}

function fitText(font: PDFFont, text: string, size: number, maxWidth: number): string {
  if (font.widthOfTextAtSize(text, size) <= maxWidth) return text;
  let fitted = text;
  while (fitted.length > 0 && font.widthOfTextAtSize(`${fitted}...`, size) > maxWidth) fitted = fitted.slice(0, -1);
  return `${fitted}...`;
}

const PAGE: [number, number] = [842, 595];
const MARGIN = 36;
const TABLE_WIDTH = 770;
const TOP = 555;
const BOTTOM = 60;

export async function renderReportPdf(
  { PDFDocument, rgb }: typeof import('pdf-lib'),
  fontkit: Fontkit,
  fontBytes: Uint8Array,
  title: string,
  tables: ReportTable[],
  receipts: ReceiptRow[] = [],
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  // Subsetting this font with pdf-lib drops glyph outlines and leaves text invisible, so embed it whole.
  const font = await pdf.embedFont(fontBytes, { subset: false });
  const shade: Record<string, PdfColor> = { header: rgb(0.9, 0.92, 0.98), total: rgb(0.95, 0.95, 0.95), grand_total: rgb(0.86, 0.9, 1) };
  const pages: PDFPage[] = [];
  let page = pdf.addPage(PAGE);
  pages.push(page);
  let y = TOP;
  const newPage = () => { page = pdf.addPage(PAGE); pages.push(page); y = TOP; };
  const text = (value: string, x: number, size: number, maxWidth = TABLE_WIDTH, color?: PdfColor) => {
    page.drawText(fitText(font, value, size, maxWidth), { x, y, size, font, color });
  };

  text(title, MARGIN, 16);
  y -= 30;
  for (const table of tables) {
    const total = table.columns.reduce((sum, column) => sum + column.width, 0);
    const widths = table.columns.map((column) => (column.width / total) * TABLE_WIDTH);
    const xs = widths.map((_, index) => MARGIN + widths.slice(0, index).reduce((sum, width) => sum + width, 0));
    const row = (cells: ReportCell[], size: number, fill?: PdfColor) => {
      if (fill) page.drawRectangle({ x: MARGIN - 4, y: y - 5, width: TABLE_WIDTH + 4, height: 18, color: fill });
      cells.forEach((cell, index) => text(pdfText(cell), xs[index], size, widths[index] - 4));
      y -= fill ? 20 : 17;
    };
    const header = () => row(table.columns.map((column) => column.label), 8, shade.header);
    if (y < BOTTOM + 60) newPage();
    if (tables.length > 1) { text(table.title, MARGIN, 12); y -= 20; }
    header();
    if (table.rows.length === 0) { text('Nothing to show for this period.', MARGIN, 9); y -= 17; }
    for (const item of table.rows) {
      if (y < BOTTOM) { newPage(); header(); }
      row(item.cells, item.kind ? 9 : 8, item.kind ? shade[item.kind] : undefined);
    }
    y -= 14;
  }

  if (receipts.length > 0) {
    newPage();
    text('Receipts', MARGIN, 16);
    y -= 28;
    for (const { date, place, receipt } of receipts) {
      if (y < BOTTOM + 30) newPage();
      text([date, place, receipt.fileName].filter(Boolean).join(' - '), MARGIN, 9);
      y -= 16;
      if (receipt.mimeType !== 'image/png' && receipt.mimeType !== 'image/jpeg') {
        text(`${receipt.mimeType}, ${Math.ceil(receipt.sizeBytes / 1024)} KB. Open it from the app or a backup.`, MARGIN + 12, 8);
        y -= 18;
        continue;
      }
      const bytes = base64Decode(receipt.dataBase64);
      try {
        if (!bytes) throw new Error('unreadable');
        const image = receipt.mimeType === 'image/png' ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
        const scale = Math.min(1, 520 / image.width, 400 / image.height);
        const height = image.height * scale;
        if (y - height < BOTTOM - 20) {
          newPage();
          text(`${[date, place, receipt.fileName].filter(Boolean).join(' - ')} (continued)`, MARGIN, 9);
          y -= 16;
        }
        page.drawImage(image, { x: MARGIN, y: y - height, width: image.width * scale, height });
        y -= height + 22;
      } catch {
        text('This image could not be added. The receipt is still in the app and in backups.', MARGIN + 12, 8);
        y -= 18;
      }
    }
  }
  pages.forEach((item, index) => {
    item.drawText(`Page ${index + 1} of ${pages.length}`, { x: 730, y: 24, size: 8, font, color: rgb(0.35, 0.35, 0.35) });
  });
  return new Uint8Array(await pdf.save());
}
