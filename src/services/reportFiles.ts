import type { PDFFont, PDFPage } from 'pdf-lib';
import * as XLSX from 'xlsx';
import { decimalsFor, toDecimalString } from '../domain/money';
import type { ReceiptRow } from '../domain/expenseSheet';
import { base64Decode, utf8Decode, utf8Encode } from '../crypto/bytes';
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

/** Caladea is metric-compatible with Cambria and free (OFL), so it can be embedded in a PDF. */
export interface ReportFonts { regular: Uint8Array; bold: Uint8Array; fallback: Uint8Array }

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

/** Appends the table and returns the 1-based rows to set in bold: the header and every total. */
function appendTable(workbook: XLSX.WorkBook, table: ReportTable, name: string): number[] {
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
  return [1, ...table.rows.flatMap((row, index) => (row.kind ? [index + 2] : []))];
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

export const EXCEL_FONT = 'Cambria';

interface ZipEntry { content: Uint8Array; size: number }

/**
 * The free SheetJS build cannot write fonts, so the finished file is opened and its style sheet
 * edited: Cambria for every cell, bold header and total rows, the header row kept in view, and an
 * unused East Asian time format that SheetJS always adds is dropped.
 */
function styleWorkbook(bytes: Uint8Array, boldRows: number[][]): Uint8Array {
  const zip = XLSX.CFB.read(bytes, { type: 'array' });
  const entry = (path: string): ZipEntry => {
    const found = XLSX.CFB.find(zip, path) as ZipEntry | null;
    if (!found) throw new Error(`Excel export is missing ${path}`);
    return found;
  };
  const edit = (path: string, change: (xml: string) => string) => {
    const file = entry(path);
    file.content = utf8Encode(change(utf8Decode(file.content)));
    file.size = file.content.length;
  };

  let plainStyles = 0;
  edit('/xl/styles.xml', (xml) => {
    let out = xml.replace(/<numFmt numFmtId="\d+" formatCode="[^"]*(?:上午|時)[^"]*"\/>/g, '');
    out = out.replace(/<numFmts count="\d+">(.*?)<\/numFmts>/, (_, inner: string) => {
      const count = (inner.match(/<numFmt /g) ?? []).length;
      return count ? `<numFmts count="${count}">${inner}</numFmts>` : '';
    });
    const font = (bold: boolean) => `<font>${bold ? '<b/>' : ''}<sz val="11"/><color theme="1"/><name val="${EXCEL_FONT}"/><family val="1"/></font>`;
    out = out.replace(/<fonts count="\d+">.*?<\/fonts>/, `<fonts count="2">${font(false)}${font(true)}</fonts>`);
    return out.replace(/<cellXfs count="\d+">(.*?)<\/cellXfs>/, (_, inner: string) => {
      const xfs = inner.match(/<xf [^>]*\/>/g) ?? [];
      plainStyles = xfs.length;
      const bold = xfs.map((xf) => xf.replace('fontId="0"', 'fontId="1" applyFont="1"'));
      return `<cellXfs count="${xfs.length * 2}">${[...xfs, ...bold].join('')}</cellXfs>`;
    });
  });
  if (!plainStyles) throw new Error('Excel export has no cell styles to change.');

  edit('/xl/theme/theme1.xml', (xml) => xml.replace(/(<a:minorFont><a:latin typeface=")[^"]*(")/, `$1${EXCEL_FONT}$2`));

  boldRows.forEach((rows, index) => {
    const bold = new Set(rows);
    edit(`/xl/worksheets/sheet${index + 1}.xml`, (xml) => xml
      .replace('<sheetView workbookViewId="0"/>', '<sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView>')
      .replace(/<row r="(\d+)"([^>]*)>(.*?)<\/row>/g, (row: string, r: string, attrs: string, cells: string) => {
        if (!bold.has(Number(r))) return row;
        const styled = cells.replace(/<c r="([A-Z]+\d+)"([^>]*?)(\/?)>/g, (_: string, ref: string, rest: string, close: string) => {
          const match = rest.match(/ s="(\d+)"/);
          const s = (match ? Number(match[1]) : 0) + plainStyles;
          return `<c r="${ref}"${match ? rest.replace(/ s="\d+"/, ` s="${s}"`) : `${rest} s="${s}"`}${close}>`;
        });
        return `<row r="${r}"${attrs}>${styled}</row>`;
      }));
  });

  return new Uint8Array(XLSX.CFB.write(zip, { fileType: 'zip', type: 'array', compression: true }) as ArrayLike<number>);
}

export function buildReportWorkbook(tables: ReportTable[], receipts: ReceiptRow[] = []): Uint8Array {
  const workbook = XLSX.utils.book_new();
  const used = new Set<string>();
  const boldRows: number[][] = [];
  for (const table of tables) {
    let name = worksheetName(table.sheetName);
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${worksheetName(table.sheetName).slice(0, 26)} (${n})`;
    used.add(name.toLowerCase());
    boldRows.push(appendTable(workbook, table, name));
  }
  // worksheetName never returns "Receipts", so this tab can't clash. A cell holds at most
  // 32,767 characters, so the photos themselves go in the PDF export.
  if (receipts.length > 0) boldRows.push(appendTable(workbook, reportReceiptTable(receipts), 'Receipts'));
  return styleWorkbook(new Uint8Array(XLSX.write(workbook, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer), boldRows);
}

type PdfColor = NonNullable<NonNullable<Parameters<PDFPage['drawText']>[1]>['color']>;

function pdfText(cell: ReportCell): string {
  if (typeof cell === 'string') return cell;
  if ('date' in cell) return cell.date;
  return toDecimalString(cell.minor, cell.currency);
}

const PAGE: [number, number] = [842, 595];
const MARGIN = 36;
const TABLE_WIDTH = 770;
const TOP = 555;
const BOTTOM = 60;
const SIZE = 9;

type ShapedGlyph = { id: number; codePoints: number[] };
interface WholeFontEmbedder {
  font: { layout(text: string, features?: unknown): { glyphs: ShapedGlyph[] } };
  fontFeatures?: unknown;
  glyphCache: { access(): ShapedGlyph[] };
  encodeText(text: string): unknown;
  embedUnicodeCmap(context: unknown): unknown;
}

// A whole embedded font only gets widths and a copy-paste map for glyphs that one character maps to.
// Shaping swaps in other glyphs (Bengali conjuncts and vowel-sign forms, Latin fi/ff), and a viewer
// spaces those wrongly without a width, so every glyph actually drawn is added as well.
function includeShapedGlyphs(font: PDFFont): void {
  const embedder = (font as unknown as { embedder: WholeFontEmbedder }).embedder;
  const drawn = new Map<number, ShapedGlyph>();
  const encodeText = embedder.encodeText.bind(embedder);
  embedder.encodeText = (text) => {
    for (const glyph of embedder.font.layout(text, embedder.fontFeatures).glyphs) if (!drawn.has(glyph.id)) drawn.set(glyph.id, glyph);
    return encodeText(text);
  };
  const mapped = embedder.glyphCache;
  const all = () => {
    const byId = new Map(mapped.access().map((glyph) => [glyph.id, glyph]));
    for (const [id, glyph] of drawn) if (!byId.has(id)) byId.set(id, glyph);
    return [...byId.values()].sort((a, b) => a.id - b.id);
  };
  embedder.glyphCache = { access: all };
  const embedUnicodeCmap = embedder.embedUnicodeCmap.bind(embedder);
  embedder.embedUnicodeCmap = (context) => {
    embedder.glyphCache = { access: () => all().filter((glyph) => glyph.codePoints.length > 0) };
    try {
      return embedUnicodeCmap(context);
    } finally {
      embedder.glyphCache = { access: all };
    }
  };
}

/** Latin text in Caladea; anything it lacks (Bengali, ৳) in Noto Serif Bengali. */
class Typesetter {
  private constructor(
    private readonly regular: PDFFont,
    private readonly bold: PDFFont,
    private readonly fallback: PDFFont | null,
    private readonly covered: Set<number>,
    private readonly fallbackCovered: Set<number>,
  ) {}

  static async create(pdf: import('pdf-lib').PDFDocument, fonts: ReportFonts, texts: string[]): Promise<Typesetter> {
    // pdf-lib's subsetting has dropped glyph outlines and left text invisible, so fonts go in whole.
    // The large Bengali font is added only when a report has text Caladea cannot show.
    const regular = await pdf.embedFont(fonts.regular, { subset: false });
    const bold = await pdf.embedFont(fonts.bold, { subset: false });
    const covered = new Set(regular.getCharacterSet());
    const needsFallback = texts.some((text) => Array.from(text).some((ch) => !covered.has(ch.codePointAt(0)!)));
    const fallback = needsFallback ? await pdf.embedFont(fonts.fallback, { subset: false }) : null;
    for (const font of [regular, bold, fallback]) if (font) includeShapedGlyphs(font);
    return new Typesetter(regular, bold, fallback, covered, new Set(fallback?.getCharacterSet() ?? []));
  }

  runs(text: string, bold: boolean): { text: string; font: PDFFont }[] {
    const out: { text: string; font: PDFFont }[] = [];
    for (const ch of Array.from(text)) {
      const code = ch.codePointAt(0)!;
      const main = this.covered.has(code);
      const font = main || !this.fallback ? (bold ? this.bold : this.regular) : this.fallback;
      const shown = main || this.fallbackCovered.has(code) ? ch : '?';
      const last = out[out.length - 1];
      if (last && last.font === font) last.text += shown;
      else out.push({ text: shown, font });
    }
    return out;
  }

  width(text: string, size: number, bold = false): number {
    return this.runs(text, bold).reduce((sum, run) => sum + run.font.widthOfTextAtSize(run.text, size), 0);
  }

  fit(text: string, size: number, maxWidth: number, bold = false): string {
    if (this.width(text, size, bold) <= maxWidth) return text;
    let fitted = Array.from(text);
    while (fitted.length > 0 && this.width(`${fitted.join('')}...`, size, bold) > maxWidth) fitted = fitted.slice(0, -1);
    return `${fitted.join('')}...`;
  }

  draw(page: PDFPage, text: string, x: number, y: number, size: number, options: { bold?: boolean; color?: PdfColor } = {}) {
    let at = x;
    for (const run of this.runs(text, options.bold ?? false)) {
      page.drawText(run.text, { x: at, y, size, font: run.font, color: options.color });
      at += run.font.widthOfTextAtSize(run.text, size);
    }
  }
}

export interface ReportPdfOptions {
  /** One line under the title, e.g. the period covered and the export date. */
  subtitle?: string;
}

export async function renderReportPdf(
  { PDFDocument, rgb }: typeof import('pdf-lib'),
  fontkit: Fontkit,
  fonts: ReportFonts,
  title: string,
  tables: ReportTable[],
  receipts: ReceiptRow[] = [],
  options: ReportPdfOptions = {},
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  pdf.setTitle(title);
  pdf.setCreator('Personal Assistant');
  pdf.setProducer('Personal Assistant');
  const receiptCaption = ({ date, place, receipt }: ReceiptRow) => [date, place, receipt.fileName].filter(Boolean).join(' - ');
  const type = await Typesetter.create(pdf, fonts, [
    title, options.subtitle ?? '',
    ...tables.flatMap((table) => [table.title, ...table.columns.map((column) => column.label), ...table.rows.flatMap((row) => row.cells.map(pdfText))]),
    ...receipts.map(receiptCaption),
  ]);
  const grey = rgb(0.35, 0.35, 0.35);
  const shade: Record<string, PdfColor> = { header: rgb(0.9, 0.92, 0.98), total: rgb(0.95, 0.95, 0.95), grand_total: rgb(0.86, 0.9, 1) };
  const pages: PDFPage[] = [];
  let page = pdf.addPage(PAGE);
  pages.push(page);
  let y = TOP;
  const newPage = () => { page = pdf.addPage(PAGE); pages.push(page); y = TOP; };
  const text = (value: string, x: number, size: number, maxWidth = TABLE_WIDTH, bold = false, color?: PdfColor) => {
    type.draw(page, type.fit(value, size, maxWidth, bold), x, y, size, { bold, color });
  };

  text(title, MARGIN, 16, TABLE_WIDTH, true);
  y -= 18;
  if (options.subtitle) { text(options.subtitle, MARGIN, SIZE, TABLE_WIDTH, false, grey); y -= 12; }
  y -= 14;
  for (const table of tables) {
    const total = table.columns.reduce((sum, column) => sum + column.width, 0);
    const widths = table.columns.map((column) => (column.width / total) * TABLE_WIDTH);
    const xs = widths.map((_, index) => MARGIN + widths.slice(0, index).reduce((sum, width) => sum + width, 0));
    // Columns that hold amounts are right-aligned, header included, so the digits line up.
    const numeric = table.columns.map((_, index) => table.rows.some((row) => {
      const cell = row.cells[index];
      return typeof cell === 'object' && 'minor' in cell;
    }));
    const row = (cells: ReportCell[], bold: boolean, fill?: PdfColor) => {
      if (fill) page.drawRectangle({ x: MARGIN - 4, y: y - 5, width: TABLE_WIDTH + 4, height: 18, color: fill });
      cells.forEach((cell, index) => {
        const room = widths[index] - 6;
        const value = type.fit(pdfText(cell), SIZE, room, bold);
        const x = numeric[index] ? xs[index] + room - type.width(value, SIZE, bold) : xs[index];
        type.draw(page, value, x, y, SIZE, { bold });
      });
      y -= fill ? 20 : 17;
    };
    const header = () => row(table.columns.map((column) => column.label), true, shade.header);
    if (y < BOTTOM + 60) newPage();
    if (tables.length > 1) { text(table.title, MARGIN, 12, TABLE_WIDTH, true); y -= 20; }
    header();
    if (table.rows.length === 0) { text('Nothing to show for this period.', MARGIN, SIZE); y -= 17; }
    for (const item of table.rows) {
      if (y < BOTTOM) { newPage(); header(); }
      row(item.cells, Boolean(item.kind), item.kind ? shade[item.kind] : undefined);
    }
    y -= 14;
  }

  if (receipts.length > 0) {
    newPage();
    text('Receipts', MARGIN, 16, TABLE_WIDTH, true);
    y -= 28;
    for (const item of receipts) {
      const { receipt } = item;
      let image: Awaited<ReturnType<typeof pdf.embedJpg>> | null = null;
      let failed = false;
      if (receipt.mimeType === 'image/png' || receipt.mimeType === 'image/jpeg') {
        try {
          const bytes = base64Decode(receipt.dataBase64);
          if (!bytes) throw new Error('unreadable');
          image = receipt.mimeType === 'image/png' ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
        } catch {
          failed = true;
        }
      }
      const scale = image ? Math.min(1, 520 / image.width, 400 / image.height) : 1;
      const height = image ? image.height * scale : 0;
      // Keep the caption on the same page as its picture.
      if (y - 16 - (image ? height : 18) < BOTTOM - 20) newPage();
      text(receiptCaption(item), MARGIN, SIZE);
      y -= 16;
      if (image) {
        page.drawImage(image, { x: MARGIN, y: y - height, width: image.width * scale, height });
        y -= height + 22;
      } else {
        const note = failed
          ? 'This image could not be added. The receipt is still in the app and in backups.'
          : `${receipt.mimeType}, ${Math.ceil(receipt.sizeBytes / 1024)} KB. Open it from the app or a backup.`;
        text(note, MARGIN + 12, 8);
        y -= 18;
      }
    }
  }
  pages.forEach((item, index) => {
    const label = `Page ${index + 1} of ${pages.length}`;
    type.draw(item, label, MARGIN + TABLE_WIDTH - type.width(label, 8), 24, 8, { color: grey });
  });
  return new Uint8Array(await pdf.save());
}
