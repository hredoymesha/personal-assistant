import { compareStr, isValidDateStr } from './dates';
import { decimalsFor, isKnownCurrency, parseMoney, unknownCurrencyMessage, sumMinor, toDecimalString, totalsByCurrency } from './money';
import type { DateStr } from './dates';
import type { DailyExpenseEntry, DailyExpenseField, DailyExpenseSheet, ReceiptAttachment } from './types';

export type ExpenseSheetResult<T> = { ok: true; value: T } | { ok: false; error: string };
const ok = <T>(value: T): ExpenseSheetResult<T> => ({ ok: true, value });
const fail = (error: string): ExpenseSheetResult<never> => ({ ok: false, error });

const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
export function normalizeBengaliDigits(value: string): string {
  return value.replace(/[০-৯]/g, (digit) => String(BN_DIGITS.indexOf(digit)));
}
export const bengaliDigitsToAscii = normalizeBengaliDigits;

/** Accepts ISO dates and the common Bengali/English D/M/Y forms. */
export function parseExpenseSheetDate(value: string): DateStr | null {
  const raw = normalizeBengaliDigits(value).trim();
  if (isValidDateStr(raw)) return raw;
  const text: string = raw;
  const match = text.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
  if (!match) return null;
  const day = Number(match[1]), month = Number(match[2]), year = Number(match[3]);
  const iso = `${year.toString().padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return isValidDateStr(iso) ? iso : null;
}
export const parseBengaliDate = parseExpenseSheetDate;

export interface DailyExpenseValidationOptions {
  fields?: DailyExpenseField[];
  sheets?: DailyExpenseSheet[];
  customCurrencies?: readonly string[];
}

export function validateDailyExpenseField(value: unknown): ExpenseSheetResult<DailyExpenseField> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail('Daily expense field must be an object');
  const v = value as Record<string, unknown>;
  if (typeof v.id !== 'string' || !v.id || v.id.length > 64) return fail('Daily expense field id is invalid');
  if (typeof v.name !== 'string' || !v.name.trim() || v.name.length > 80) return fail('Daily expense field name is required');
  if (v.type !== 'text' && v.type !== 'number' && v.type !== 'choice') return fail('Daily expense field type is invalid');
  if (!Array.isArray(v.options) || !v.options.every((x) => typeof x === 'string' && x.length <= 100) || (v.type === 'choice' && v.options.length === 0)) {
    return fail('Daily expense field options are invalid');
  }
  if (typeof v.required !== 'boolean') return fail('Daily expense field required flag is invalid');
  return ok({ id: v.id, name: v.name.trim(), type: v.type, options: v.options, required: v.required, sample: v.sample === true ? true : undefined });
}

export function validateDailyExpenseSheet(value: unknown, custom: readonly string[] = []): ExpenseSheetResult<DailyExpenseSheet> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail('Daily expense sheet must be an object');
  const v = value as Record<string, unknown>;
  if (typeof v.id !== 'string' || !v.id || v.id.length > 64) return fail('Daily expense sheet id is invalid');
  if (typeof v.name !== 'string' || !v.name.trim() || v.name.length > 100) return fail('Daily expense sheet name is required');
  if (typeof v.currency !== 'string' || !isKnownCurrency(v.currency, custom)) return fail('Daily expense sheet currency is invalid');
  if (!Array.isArray(v.fieldIds) || !v.fieldIds.every((x) => typeof x === 'string')) return fail('Daily expense sheet fields are invalid');
  if (typeof v.createdAt !== 'string' || !v.createdAt) return fail('Daily expense sheet creation time is invalid');
  return ok(v as unknown as DailyExpenseSheet);
}

export function validateDailyExpenseEntry(value: unknown, options: DailyExpenseValidationOptions = {}): ExpenseSheetResult<DailyExpenseEntry> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail('Daily expense entry must be an object');
  const v = value as Record<string, unknown>;
  if (typeof v.id !== 'string' || !v.id || v.id.length > 64) return fail('Daily expense entry id is invalid');
  if (typeof v.sheetId !== 'string' || !v.sheetId) return fail('Daily expense entry sheet is invalid');
  if (!parseExpenseSheetDate(String(v.date))) return fail('Daily expense entry date is invalid');
  if (!Number.isSafeInteger(v.amountMinor) || (v.amountMinor as number) <= 0) return fail('Daily expense amount must be a positive integer minor unit');
  if (typeof v.currency !== 'string' || !isKnownCurrency(v.currency, options.customCurrencies)) return fail('Daily expense currency is invalid');
  if (typeof v.category !== 'string' || !v.category.trim()) return fail('Daily expense category is required');
  if (v.category.length > 80) return fail('Place / category is too long');
  if (typeof v.note !== 'string' || v.note.length > 500) return fail('Daily expense note is too long');
  if (!v.customValues || typeof v.customValues !== 'object' || Array.isArray(v.customValues)) return fail('Daily expense custom values are invalid');
  const fields = options.fields ?? [];
  const sheet = options.sheets?.find((item) => item.id === v.sheetId);
  for (const field of fields) {
    const raw = (v.customValues as Record<string, unknown>)[field.id];
    const onSheet = !sheet || sheet.fieldIds.includes(field.id);
    if (field.required && onSheet && (typeof raw !== 'string' || !raw.trim())) return fail(`Custom field "${field.name}" is required`);
    if (raw !== undefined && typeof raw !== 'string') return fail(`Custom field "${field.name}" is invalid`);
    if (field.type === 'choice' && typeof raw === 'string' && !field.options.includes(raw)) return fail(`Custom field "${field.name}" has an invalid choice`);
  }
  return ok({ ...v, date: parseExpenseSheetDate(String(v.date))!, category: v.category.trim() } as unknown as DailyExpenseEntry);
}
export const validateExpenseSheetEntry = validateDailyExpenseEntry;

export interface DailyExpenseGroupTotal { key: string; date?: DateStr; category?: string; currency: string; amountMinor: number; count: number }
export function groupedDailyExpenseTotals(entries: DailyExpenseEntry[], groupBy: 'date' | 'category' | 'currency' = 'date'): DailyExpenseGroupTotal[] {
  const groups = new Map<string, DailyExpenseGroupTotal>();
  for (const entry of entries) {
    const key = entry[groupBy] as string;
    const id = `${groupBy}:${key}:${entry.currency}`;
    const current = groups.get(id);
    const amountMinor = current ? sumMinor([current.amountMinor, entry.amountMinor]) : entry.amountMinor;
    groups.set(id, { key, ...(groupBy === 'date' ? { date: key } : {}), ...(groupBy === 'category' ? { category: key } : {}), currency: entry.currency, amountMinor, count: (current?.count ?? 0) + 1 });
  }
  return [...groups.values()].sort((a, b) => a.key.localeCompare(b.key));
}
export const groupDailyExpenseTotals = groupedDailyExpenseTotals;

export interface DailyExpenseFilter extends Partial<Pick<DailyExpenseEntry, 'sheetId' | 'date' | 'category' | 'currency'>> {
  from?: DateStr;
  to?: DateStr;
  query?: string;
}

export const filterDailyExpenseEntries = (entries: DailyExpenseEntry[], filter: DailyExpenseFilter): DailyExpenseEntry[] => {
  const q = filter.query?.trim().toLowerCase();
  return entries.filter((entry) => {
    if (filter.sheetId && entry.sheetId !== filter.sheetId) return false;
    if (filter.date && entry.date !== filter.date) return false;
    if (filter.category && entry.category !== filter.category) return false;
    if (filter.currency && entry.currency !== filter.currency) return false;
    if (filter.from && entry.date < filter.from) return false;
    if (filter.to && entry.date > filter.to) return false;
    if (q) {
      const matchCat = entry.category.toLowerCase().includes(q);
      const matchNote = entry.note ? entry.note.toLowerCase().includes(q) : false;
      const matchCustom = Object.values(entry.customValues).some((v) => typeof v === 'string' && v.toLowerCase().includes(q));
      if (!matchCat && !matchNote && !matchCustom) return false;
    }
    return true;
  });
};

export type ExpenseDay = { date: string; entries: DailyExpenseEntry[]; totals: [string, number][] | null };

export function newestDayFirst(entries: readonly DailyExpenseEntry[]): DailyExpenseEntry[] {
  return [...entries].sort((a, b) => compareStr(b.date, a.date));
}

/** Days of the first `count` entries. A day cut off by the page has no total, because it would not match the rows shown. */
export function expenseDays(sorted: readonly DailyExpenseEntry[], count: number): ExpenseDay[] {
  const days: ExpenseDay[] = [];
  for (const entry of sorted.slice(0, count)) {
    const day = days[days.length - 1];
    if (day?.date === entry.date) day.entries.push(entry);
    else days.push({ date: entry.date, entries: [entry], totals: null });
  }
  for (const day of days) {
    if (sorted[count]?.date === day.date) continue;
    const totals = new Map<string, number>();
    for (const entry of day.entries) totals.set(entry.currency, (totals.get(entry.currency) ?? 0) + entry.amountMinor);
    day.totals = [...totals.entries()];
  }
  return days;
}

/** The days of the rows on the screen. A total stands under the last entry of its day only. */
export function dayRows(days: readonly ExpenseDay[], rows: readonly DailyExpenseEntry[]): ExpenseDay[] {
  const whole = new Map(days.map((day) => [day.date, day]));
  const drawn: ExpenseDay[] = [];
  for (const entry of rows) {
    const day = drawn[drawn.length - 1];
    if (day?.date === entry.date) day.entries.push(entry);
    else drawn.push({ date: entry.date, entries: [entry], totals: null });
  }
  for (const day of drawn) {
    const all = whole.get(day.date);
    if (all && all.entries[all.entries.length - 1].id === day.entries[day.entries.length - 1].id) day.totals = all.totals;
  }
  return drawn;
}

export function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** Oldest first, the one order every export uses. */
export function sortEntriesForExport(entries: DailyExpenseEntry[]): DailyExpenseEntry[] {
  const { compare } = new Intl.Collator();
  return [...entries].sort((a, b) => compareStr(a.date, b.date) || compare(a.id, b.id));
}

export type DailyExpenseReportRow =
  | { kind: 'entry'; entry: DailyExpenseEntry }
  | { kind: 'day_total'; date: DateStr; currency: string; amountMinor: number }
  | { kind: 'grand_total'; currency: string; amountMinor: number };

// One total line per currency, so different currencies are never added together.
function totalRows<T>(entries: DailyExpenseEntry[], make: (currency: string, amountMinor: number) => T): T[] {
  return Object.entries(totalsByCurrency(entries))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, amountMinor]) => make(currency, amountMinor));
}

/** Entries oldest first, each day with more than one entry followed by its totals, then the grand totals. */
export function dailyExpenseReportRows(entries: DailyExpenseEntry[]): DailyExpenseReportRow[] {
  const sorted = sortEntriesForExport(entries);
  const rows: DailyExpenseReportRow[] = [];
  let dayStart = 0;
  sorted.forEach((entry, index) => {
    rows.push({ kind: 'entry', entry });
    if (sorted[index + 1]?.date !== entry.date) {
      const day = sorted.slice(dayStart, index + 1);
      dayStart = index + 1;
      // A total under a single entry only repeats its amount.
      if (day.length > 1) rows.push(...totalRows(day, (currency, amountMinor) => ({ kind: 'day_total' as const, date: entry.date, currency, amountMinor })));
    }
  });
  rows.push(...totalRows(sorted, (currency, amountMinor) => ({ kind: 'grand_total' as const, currency, amountMinor })));
  return rows;
}

export interface ReceiptRow {
  date: DateStr | '';
  place: string;
  /** Amount of the entry the receipt is attached to. */
  amount?: { minor: number; currency: string };
  receipt: ReceiptAttachment;
}

/** Receipts with the date, place and amount of the entry they belong to, oldest first. */
export function dailyReceiptRows(receipts: ReceiptAttachment[], entries: DailyExpenseEntry[]): ReceiptRow[] {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  return receipts
    .map((receipt) => {
      const entry = byId.get(receipt.recordId);
      return { date: entry?.date ?? '' as const, place: entry?.category ?? '', amount: entry && { minor: entry.amountMinor, currency: entry.currency }, receipt };
    })
    .sort((a, b) => compareStr(a.date, b.date) || compareStr(a.receipt.createdAt, b.receipt.createdAt));
}

export const RECEIPT_FILES_COLUMN = 'Receipt files';

/**
 * Same column order as the XLSX export. Import reads headers case-insensitively and accepts Place or
 * category. With receipts, their file names go in one last column, so a single file holds everything.
 */
export function dailyExpenseEntriesToCsv(entries: DailyExpenseEntry[], fields: DailyExpenseField[] = [], receipts: ReceiptAttachment[] = []): string {
  const receiptNames = new Map<string, string[]>();
  for (const row of dailyReceiptRows(receipts, entries)) {
    receiptNames.set(row.receipt.recordId, [...(receiptNames.get(row.receipt.recordId) ?? []), row.receipt.fileName]);
  }
  const withReceipts = receiptNames.size > 0;
  const header = ['Date', 'Place', 'Amount', 'Currency', 'Note', ...fields.map((field) => field.name), ...(withReceipts ? [RECEIPT_FILES_COLUMN] : [])];
  const rows = sortEntriesForExport(entries).map((e) => [
    e.date,
    e.category,
    toDecimalString(e.amountMinor, e.currency),
    e.currency,
    e.note ?? '',
    ...fields.map((field) => e.customValues[field.id] ?? ''),
    ...(withReceipts ? [(receiptNames.get(e.id) ?? []).join('; ')] : []),
  ].map(csvCell).join(','));
  return [header.map(csvCell).join(','), ...rows].join('\n') + '\n';
}

export function receiptRowsToCsv(receiptRows: ReceiptRow[]): string {
  const rows = receiptRows.map(({ date, place, receipt }) =>
    [date, place, receipt.fileName, receipt.mimeType, String(Math.ceil(receipt.sizeBytes / 1024))].map(csvCell).join(','));
  return [['Date', 'Place', 'File name', 'Type', 'Size (KB)'].join(','), ...rows].join('\n') + '\n';
}

export function dailyReceiptsToCsv(receipts: ReceiptAttachment[], entries: DailyExpenseEntry[]): string {
  return receiptRowsToCsv(dailyReceiptRows(receipts, entries));
}
export const exportDailyExpenseCsv = dailyExpenseEntriesToCsv;

function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = []; let cell = ''; let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c; }
    else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); if (row.some(Boolean)) rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); if (row.some(Boolean)) rows.push(row); }
  return rows;
}

export interface DailyExpenseImportPreview { line: number; entry?: Omit<DailyExpenseEntry, 'id'>; duplicate: boolean; error?: string }
export function previewDailyExpenseCsv(text: string, defaultCurrency = 'BDT', existing: DailyExpenseEntry[] = [], fields: DailyExpenseField[] = [], customCurrencies: readonly string[] = []): DailyExpenseImportPreview[] {
  const rows = parseCsv(text.replace(/^\uFEFF/, ''));
  if (!rows.length) return [];
  const headers = rows[0].map((x) => x.trim().toLowerCase());
  const index = (name: string) => headers.indexOf(name.trim().toLowerCase());
  if (index('date') < 0 || index('amount') < 0) return [{ line: 1, duplicate: false, error: 'Header must include "date" and "amount" columns' }];
  const key = (e: Omit<DailyExpenseEntry, 'id'>) => [e.date, e.amountMinor, e.currency, e.category, e.note].join('\u001f');
  const seen = new Set(existing.map(key));
  return rows.slice(1).map((row, i): DailyExpenseImportPreview | null => {
    const get = (name: string) => (index(name) >= 0 ? (row[index(name)] ?? '').trim() : '');
    const rawDate = get('date');
    const rawCategory = get('category') || get('place');
    if (!rawDate && (/^total for\b/i.test(rawCategory) || /^grand total$/i.test(rawCategory))) return null;
    const date = parseExpenseSheetDate(get('date'));
    const currency = (get('currency') || defaultCurrency).toUpperCase();
    const amountMinor = parseMoney(get('amount'), currency);
    if (!date) return { line: i + 2, duplicate: false, error: `Invalid date "${get('date')}"` };
    if (!isKnownCurrency(currency, customCurrencies)) return { line: i + 2, duplicate: false, error: unknownCurrencyMessage(currency) };
    if (amountMinor === null || amountMinor <= 0) return { line: i + 2, duplicate: false, error: `Invalid amount "${get('amount')}" (max ${decimalsFor(currency)} decimals)` };
    const customValues: Record<string, string> = {};
    for (const field of fields) {
      const value = get(field.name);
      if (!value) continue;
      if (field.type === 'choice' && !field.options.includes(value)) return { line: i + 2, duplicate: false, error: `"${value}" is not an option of ${field.name}` };
      customValues[field.id] = value;
    }
    const entry: Omit<DailyExpenseEntry, 'id'> = { sheetId: get('sheetId'), date, amountMinor, currency, category: rawCategory || 'Other', note: get('note'), customValues };
    if (entry.category.length > 80 || entry.note.length > 500) return { line: i + 2, duplicate: false, error: 'Category or note is too long' };
    const duplicate = seen.has(key(entry)); seen.add(key(entry));
    return { line: i + 2, entry, duplicate };
  }).filter((row): row is DailyExpenseImportPreview => row !== null);
}

export const parseDailyExpenseCsv = previewDailyExpenseCsv;
export const importDailyExpenseCsvPreview = previewDailyExpenseCsv;
