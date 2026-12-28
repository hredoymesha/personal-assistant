import type { PDFFont, PDFPage } from 'pdf-lib';
import * as XLSX from 'xlsx';
import { decimalsFor, toDecimalString } from '../domain/money';
import type { ReceiptRow } from '../domain/expenseSheet';
import { pictureType } from '../domain/pictureType';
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

/**
 * Appends the table and returns the 1-based rows to set in bold: the header and every total.
 * `rowHeights` (in points) are for the data rows, in table order.
 */
function appendTable(workbook: XLSX.WorkBook, table: ReportTable, name: string, rowHeights: (number | undefined)[] = []): number[] {
  const worksheet: XLSX.WorkSheet = {};
  const all = [table.columns.map((column) => column.label as ReportCell), ...table.rows.map((row) => row.cells)];
  all.forEach((cells, r) => cells.forEach((cell, c) => {
    worksheet[XLSX.utils.encode_cell({ r, c })] = xlsxCell(cell);
  }));
  const lastColumn = XLSX.utils.encode_col(table.columns.length - 1);
  worksheet['!ref'] = `A1:${lastColumn}${Math.max(all.length, 1)}`;
  worksheet['!cols'] = table.columns.map((column) => ({ wch: column.width }));
  if (rowHeights.some(Boolean)) worksheet['!rows'] = [{}, ...rowHeights.map((hpt) => (hpt ? { hpt } : {}))];
  worksheet['!autofilter'] = { ref: `A1:${lastColumn}${Math.max(all.length, 1)}` };
  XLSX.utils.book_append_sheet(workbook, worksheet, name);
  return [1, ...table.rows.flatMap((row, index) => (row.kind ? [index + 2] : []))];
}

export function reportReceiptTable(receipts: ReceiptRow[]): ReportTable {
  return {
    title: 'Receipts',
    sheetName: 'Receipts',
    columns: [
      { label: 'Date', width: 12 }, { label: 'Place', width: 26 }, { label: 'Amount', width: 12 }, { label: 'Currency', width: 9 },
      { label: 'File name', width: 32 }, { label: 'Type', width: 14 }, { label: 'Size (KB)', width: 10 },
    ],
    rows: receipts.map(({ date, place, amount, receipt }) => ({
      cells: [date ? { date } : '', place, amount ?? '', amount?.currency ?? '', receipt.fileName, receipt.mimeType, String(Math.ceil(receipt.sizeBytes / 1024))],
    })),
  };
}

/** Pixel size read from the PNG header or the JPEG frame header, or null if the file isn't one. */
export function imageSize(bytes: Uint8Array, mimeType: string): { width: number; height: number } | null {
  if (mimeType === 'image/png') {
    if (bytes.length < 24 || bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const size = { width: view.getUint32(16), height: view.getUint32(20) };
    return size.width && size.height ? size : null;
  }
  if (mimeType !== 'image/jpeg' || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1];
    if (marker === 0xff) { at += 1; continue; }
    // SOF0-SOF15 hold the size; C4, C8 and CC are other segments in the same range.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const size = { height: (bytes[at + 5] << 8) | bytes[at + 6], width: (bytes[at + 7] << 8) | bytes[at + 8] };
      return size.width && size.height ? size : null;
    }
    at += 2 + ((bytes[at + 2] << 8) | bytes[at + 3]);
  }
  return null;
}

export type Turn = 0 | 90 | 180 | 270;

/**
 * Clockwise turn a JPEG needs to stand upright. Phone cameras often store the picture sideways and
 * only set the EXIF Orientation tag; Excel and PDF draw the stored pixels, so the turn is applied
 * there. Mirrored orientations (2, 4, 5, 7) are treated as their plain turn.
 */
export function jpegTurn(bytes: Uint8Array): Turn {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return 0;
  let at = 2;
  while (at + 4 < bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1];
    const length = (bytes[at + 2] << 8) | bytes[at + 3];
    if (marker === 0xda || length < 2) return 0;
    const start = at + 4;
    const isExif = marker === 0xe1 && bytes[start] === 0x45 && bytes[start + 1] === 0x78 && bytes[start + 2] === 0x69 && bytes[start + 3] === 0x66;
    if (isExif) {
      const tiff = start + 6;
      const little = bytes[tiff] === 0x49;
      const end = Math.min(bytes.length, at + 2 + length);
      const read = (offset: number, size: 2 | 4) => {
        if (offset + size > end) return -1;
        let value = 0;
        for (let i = 0; i < size; i++) value = value * 256 + bytes[offset + (little ? size - 1 - i : i)];
        return value;
      };
      const ifd = read(tiff + 4, 4);
      const count = ifd < 0 ? -1 : read(tiff + ifd, 2);
      for (let i = 0; i < count; i++) {
        const entry = tiff + ifd + 2 + i * 12;
        if (read(entry, 2) !== 0x0112) continue;
        const orientation = read(entry + 8, 2);
        if (orientation === 3 || orientation === 4) return 180;
        if (orientation === 5 || orientation === 6) return 90;
        if (orientation === 7 || orientation === 8) return 270;
        return 0;
      }
      return 0;
    }
    at += 2 + length;
  }
  return 0;
}

// Receipt pictures sit in their own column, scaled to fit this box as seen (pixels).
const PICTURE_BOX = { width: 240, height: 320 };
const PICTURE_PADDING = 6;

/** `width` and `height` are of the stored picture; `turn` stands it upright. */
interface Picture { bytes: Uint8Array; extension: 'png' | 'jpeg'; width: number; height: number; turn: Turn }

const sideways = (turn: Turn) => turn === 90 || turn === 270;

/** The bytes to draw, or null when they are not the JPEG or PNG that Excel and PDF need. */
function drawable({ receipt, picture }: ReceiptRow): { bytes: Uint8Array; type: 'image/png' | 'image/jpeg' } | null {
  if (!receipt.mimeType.startsWith('image/')) return null;
  const bytes = picture ?? base64Decode(receipt.dataBase64);
  const type = bytes && pictureType(bytes);
  return bytes && (type === 'image/png' || type === 'image/jpeg') ? { bytes, type } : null;
}

function receiptPicture(row: ReceiptRow): Picture | null {
  const file = drawable(row);
  const size = file && imageSize(file.bytes, file.type);
  if (!file || !size) return null;
  const { bytes, type } = file;
  const turn = type === 'image/jpeg' ? jpegTurn(bytes) : 0;
  const [shownWidth, shownHeight] = sideways(turn) ? [size.height, size.width] : [size.width, size.height];
  const scale = Math.min(1, PICTURE_BOX.width / shownWidth, PICTURE_BOX.height / shownHeight);
  return { bytes, extension: type === 'image/png' ? 'png' : 'jpeg', width: Math.max(1, Math.round(size.width * scale)), height: Math.max(1, Math.round(size.height * scale)), turn };
}

/** The picture as it is seen: turned a quarter, its width and height swap. */
function shownSize({ width, height, turn }: Picture) {
  return sideways(turn) ? { width: height, height: width } : { width, height };
}

const EMU_PER_PIXEL = 9525;

function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

interface SheetPictures { sheetNumber: number; column: number; pictures: (Picture | null)[]; names: string[] }

type Zip = ReturnType<typeof XLSX.CFB.read>;
type EditZip = (path: string, change: (xml: string) => string) => void;

/** Places each picture inside its own cell of `column`, one per data row, as a drawing on the sheet. */
function addPictures(zip: Zip, edit: EditZip, { sheetNumber, column, pictures, names }: SheetPictures): void {
  const placed = pictures.flatMap((picture, index) => (picture ? [{ picture, row: index + 1, name: names[index] }] : []));
  if (!placed.length) return;
  if (XLSX.CFB.find(zip, `/xl/worksheets/_rels/sheet${sheetNumber}.xml.rels`) || XLSX.CFB.find(zip, '/xl/drawings/drawing1.xml')) {
    throw new Error('Excel export already has a drawing on the receipts sheet.');
  }
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const anchors = placed.map(({ picture, row, name }, index) => {
    // The anchor is the box the picture is seen in; for a quarter turn Excel expects that box,
    // not the stored one, while <a:ext> keeps the stored size.
    const shown = shownSize(picture);
    const [pad, cx, cy, boxWidth, boxHeight] = [PICTURE_PADDING, picture.width, picture.height, shown.width, shown.height].map((pixels) => pixels * EMU_PER_PIXEL);
    const rot = picture.turn ? ` rot="${picture.turn * 60000}"` : '';
    return `<xdr:twoCellAnchor editAs="oneCell"><xdr:from><xdr:col>${column}</xdr:col><xdr:colOff>${pad}</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>${pad}</xdr:rowOff></xdr:from>`
      + `<xdr:to><xdr:col>${column}</xdr:col><xdr:colOff>${pad + boxWidth}</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>${pad + boxHeight}</xdr:rowOff></xdr:to>`
      + `<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${index + 2}" name="Receipt ${index + 1}" descr="${escapeXml(name)}"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>`
      + `<xdr:blipFill><a:blip r:embed="rId${index + 1}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>`
      + `<xdr:spPr><a:xfrm${rot}><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:twoCellAnchor>`;
  });
  const header = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const add = (path: string, content: Uint8Array) => XLSX.CFB.utils.cfb_add(zip, path, content);
  placed.forEach(({ picture }, index) => add(`/xl/media/receipt${index + 1}.${picture.extension}`, picture.bytes));
  add('/xl/drawings/drawing1.xml', utf8Encode(`${header}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${rel}">${anchors.join('')}</xdr:wsDr>`));
  add('/xl/drawings/_rels/drawing1.xml.rels', utf8Encode(`${header}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${placed
    .map(({ picture }, index) => `<Relationship Id="rId${index + 1}" Type="${rel}/image" Target="../media/receipt${index + 1}.${picture.extension}"/>`).join('')}</Relationships>`));
  add(`/xl/worksheets/_rels/sheet${sheetNumber}.xml.rels`, utf8Encode(`${header}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/drawing" Target="../drawings/drawing1.xml"/></Relationships>`));
  // <drawing> comes after <ignoredErrors> and before anything else SheetJS might write here.
  edit(`/xl/worksheets/sheet${sheetNumber}.xml`, (xml) => xml.replace(/(<legacyDrawing|<tableParts|<extLst|<\/worksheet>)/, '<drawing r:id="rId1"/>$1'));
  edit('/[Content_Types].xml', (xml) => {
    const types = [...new Set(placed.map(({ picture }) => picture.extension))]
      .filter((extension) => !xml.includes(`Extension="${extension}"`))
      .map((extension) => `<Default Extension="${extension}" ContentType="image/${extension}"/>`);
    return xml.replace('</Types>', `${types.join('')}<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>`);
  });
}

export const EXCEL_FONT = 'Cambria';

interface ZipEntry { content: Uint8Array; size: number }

/**
 * The free SheetJS build cannot write fonts, so the finished file is opened and its style sheet
 * edited: Cambria for every cell, bold header and total rows, the header row kept in view, and an
 * unused East Asian time format that SheetJS always adds is dropped.
 */
function styleWorkbook(bytes: Uint8Array, boldRows: number[][], pictures?: SheetPictures): Uint8Array {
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
    // Top-aligned, so text stays level with the top of a receipt picture in a tall row. The base
    // style gets it too, because LibreOffice uses that for cells with no style of their own.
    const topAligned = (xf: string) => xf.replace(/\/>$/, ' applyAlignment="1"><alignment vertical="top"/></xf>');
    out = out.replace(/<cellStyleXfs count="(\d+)">(.*?)<\/cellStyleXfs>/, (_, count: string, inner: string) =>
      `<cellStyleXfs count="${count}">${(inner.match(/<xf [^>]*\/>/g) ?? []).map(topAligned).join('')}</cellStyleXfs>`);
    return out.replace(/<cellXfs count="\d+">(.*?)<\/cellXfs>/, (_, inner: string) => {
      const xfs = (inner.match(/<xf [^>]*\/>/g) ?? []).map(topAligned);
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

  if (pictures) addPictures(zip, edit, pictures);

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
  // worksheetName never returns "Receipts", so this tab can't clash. Photos are added as pictures,
  // one per row in the last column; other files (a PDF bill, say) are named there instead.
  let receiptPictures: SheetPictures | undefined;
  if (receipts.length > 0) {
    const table = reportReceiptTable(receipts);
    const pictures = receipts.map(receiptPicture);
    const shown = pictures.map((picture) => picture && shownSize(picture));
    // Column width is in characters of about 7 pixels; the cell holds the picture plus padding.
    const widest = Math.max(0, ...shown.map((size) => size?.width ?? 0));
    table.columns.push({ label: 'Picture', width: Math.max(30, Math.ceil((widest + PICTURE_PADDING * 2) / 7)) });
    table.rows.forEach((row, index) => {
      const isPicture = receipts[index].receipt.mimeType.startsWith('image/');
      row.cells.push(pictures[index] ? '' : isPicture ? 'This picture could not be added. Open it from the app or a backup.' : 'Not a picture. Open it from the app or a backup.');
    });
    const heights = shown.map((size) => (size ? (size.height + PICTURE_PADDING * 2) * 0.75 : undefined));
    boldRows.push(appendTable(workbook, table, 'Receipts', heights));
    receiptPictures = { sheetNumber: boldRows.length, column: table.columns.length - 1, pictures, names: receipts.map(({ receipt }) => receipt.fileName) };
  }
  return styleWorkbook(new Uint8Array(XLSX.write(workbook, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer), boldRows, receiptPictures);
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
type ShapedText = { glyphs: ShapedGlyph[] };
interface WholeFontEmbedder {
  font: { layout(text: string, features?: unknown): ShapedText };
  fontFeatures?: unknown;
  glyphCache: { access(): ShapedGlyph[] };
  encodeText(text: string): unknown;
  embedUnicodeCmap(context: unknown): unknown;
}

const SHAPED_TEXTS_KEPT = 500;

// A text is shaped once to measure it and twice more to draw it, and dates, categories and
// currencies come back on every row. Kept in small numbers: a long report would fill the memory.
function keepShapedTexts(font: PDFFont): void {
  const { embedder } = font as unknown as { embedder: WholeFontEmbedder };
  const layout = embedder.font.layout.bind(embedder.font);
  const shaped = new Map<string, ShapedText>();
  embedder.font.layout = (text, features) => {
    let result = shaped.get(text);
    if (!result) {
      result = layout(text, features);
      if (shaped.size >= SHAPED_TEXTS_KEPT) shaped.clear();
      shaped.set(text, result);
    }
    return result;
  };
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
    for (const font of [regular, bold, fallback]) if (font) { keepShapedTexts(font); includeShapedGlyphs(font); }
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
    const letters = Array.from(text);
    const cut = (count: number) => `${letters.slice(0, count).join('')}...`;
    let fits = 0;
    let tooLong = letters.length;
    while (tooLong - fits > 1) {
      const middle = Math.floor((fits + tooLong) / 2);
      if (this.width(cut(middle), size, bold) <= maxWidth) fits = middle;
      else tooLong = middle;
    }
    return cut(fits);
  }

  draw(page: PDFPage, text: string, x: number, y: number, size: number, options: { bold?: boolean; color?: PdfColor } = {}) {
    let at = x;
    for (const run of this.runs(text, options.bold ?? false)) {
      page.drawText(run.text, { x: at, y, size, font: run.font, color: options.color });
      at += run.font.widthOfTextAtSize(run.text, size);
    }
  }
}

const WORK_MS = 100;
const LONGEST_REST_MS = 1000;

// Browsers hold timers back in a tab nobody looks at, down to one a minute; messages still arrive.
const byMessage = typeof MessageChannel !== 'undefined';

function nextTurn(): Promise<void> {
  if (!byMessage) return new Promise((resolve) => setTimeout(resolve, 0));
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => { port1.close(); resolve(); };
    port2.postMessage(null);
  });
}

/** Lets the app answer taps while a long report is written. */
function breather(): () => Promise<void> {
  let since = Date.now();
  return async () => {
    const rest = Date.now();
    if (rest - since < WORK_MS) return;
    // In a browser React draws a screen in many short turns, so one turn is not enough for it: a turn
    // that took time means there may be more to draw.
    let turn: number;
    do {
      turn = Date.now();
      await nextTurn();
    } while (byMessage && Date.now() - turn > 1 && Date.now() - rest < LONGEST_REST_MS);
    since = Date.now();
  };
}

export interface ReportPdfOptions {
  /** One line under the title, e.g. the period covered and the export date. */
  subtitle?: string;
}

export async function renderReportPdf(
  { PDFDocument, rgb, degrees }: typeof import('pdf-lib'),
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
  const receiptCaption = ({ date, place, amount, receipt }: ReceiptRow) =>
    [date, place, amount && `${toDecimalString(amount.minor, amount.currency)} ${amount.currency}`, receipt.fileName].filter(Boolean).join(' - ');
  const type = await Typesetter.create(pdf, fonts, [
    title, options.subtitle ?? '',
    ...tables.flatMap((table) => [table.title, ...table.columns.map((column) => column.label), ...table.rows.flatMap((row) => row.cells.map(pdfText))]),
    ...receipts.map(receiptCaption),
  ]);
  const grey = rgb(0.35, 0.35, 0.35);
  const shade: Record<string, PdfColor> = { header: rgb(0.9, 0.92, 0.98), total: rgb(0.95, 0.95, 0.95), grand_total: rgb(0.86, 0.9, 1) };
  const breathe = breather();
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
      await breathe();
    }
    y -= 14;
  }

  if (receipts.length > 0) {
    newPage();
    text('Receipts', MARGIN, 16, TABLE_WIDTH, true);
    y -= 28;
    for (const item of receipts) {
      await breathe();
      const { receipt } = item;
      let image: Awaited<ReturnType<typeof pdf.embedJpg>> | null = null;
      let turn: Turn = 0;
      const file = drawable(item);
      let failed = !file && receipt.mimeType.startsWith('image/');
      if (file) {
        try {
          image = file.type === 'image/png' ? await pdf.embedPng(file.bytes) : await pdf.embedJpg(file.bytes);
          if (file.type === 'image/jpeg') turn = jpegTurn(file.bytes);
        } catch {
          failed = true;
        }
      }
      const [shownWidth, shownHeight] = image ? (sideways(turn) ? [image.height, image.width] : [image.width, image.height]) : [0, 0];
      const scale = image ? Math.min(1, 520 / shownWidth, 400 / shownHeight) : 1;
      const height = shownHeight * scale;
      // Keep the caption on the same page as its picture.
      if (y - 16 - (image ? height : 18) < BOTTOM - 20) newPage();
      text(receiptCaption(item), MARGIN, SIZE);
      y -= 16;
      if (image) {
        // drawImage turns counter-clockwise about the corner it is given, so pick the corner that
        // leaves the turned picture in the same box as an unturned one.
        const [w, h] = [image.width * scale, image.height * scale];
        const corner = { 0: { x: MARGIN, y: y - h }, 90: { x: MARGIN, y }, 180: { x: MARGIN + w, y }, 270: { x: MARGIN + h, y: y - w } }[turn];
        page.drawImage(image, { ...corner, width: w, height: h, rotate: degrees(-turn) });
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
