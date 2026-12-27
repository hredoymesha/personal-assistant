import { isValidDateStr } from './dates';
import { decimalsFor, isKnownCurrency, parseMoney, toDecimalString, unknownCurrencyMessage } from './money';
import type { Expense } from './types';

const HEADER = ['date', 'amount', 'currency', 'category', 'note'];

/** Neutralise spreadsheet formula injection when opened in Excel/Sheets. Import takes the added ' off again. */
export function csvCell(value: string): string {
  const safe = /^'*[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** The text of an imported cell, without the ' that csvCell put before it. */
export function importedText(cell = ''): string {
  return cell.trim().replace(/^'(?='*[=+\-@\t\r])/, '');
}

export function expensesToCsv(expenses: Expense[]): string {
  const rows = expenses.map((e) =>
    [e.date, toDecimalString(e.amountMinor, e.currency), e.currency, e.category, e.note].map(csvCell).join(','),
  );
  return [HEADER.join(','), ...rows].join('\n') + '\n';
}

export interface CsvRow { line: number; cells: string[] }

/** Rows with the line of the file they start on; empty rows are left out. */
export function parseCsv(text: string): CsvRow[] {
  const rows: CsvRow[] = [];
  let row: string[] = [], cur = '', q = false, line = 1, start = 1;
  const endRow = () => {
    row.push(cur); cur = '';
    if (row.some((x) => x.trim() !== '')) rows.push({ line: start, cells: row });
    row = []; start = line;
  };
  for (let i = text.startsWith('\uFEFF') ? 1 : 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\n' || (c === '\r' && text[i + 1] !== '\n')) line++;
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') { i++; line++; }
      endRow();
    } else cur += c;
  }
  endRow();
  return rows;
}

export interface CsvImportRow { line: number; expense?: Omit<Expense, 'id' | 'sample' | 'originalText'>; error?: string }

/** Parses expense CSV into reviewable rows; nothing is saved here. */
export function parseExpenseCsv(text: string, defaultCurrency: string, customCurrencies: readonly string[] = []): CsvImportRow[] {
  const rows = parseCsv(text);
  if (!rows.length) return [];
  const head = rows[0].cells.map((h) => h.trim().toLowerCase());
  const idx = (n: string) => head.indexOf(n);
  if (idx('date') < 0 || idx('amount') < 0) {
    return [{ line: rows[0].line, error: 'Header must include "date" and "amount" columns' }];
  }
  return rows.slice(1).map(({ line, cells }) => {
    const get = (n: string) => (idx(n) >= 0 ? importedText(cells[idx(n)]) : '');
    const currency = (get('currency') || defaultCurrency).toUpperCase();
    const date = get('date');
    if (!isValidDateStr(date)) return { line, error: `Invalid date "${date}" (use YYYY-MM-DD)` };
    if (!isKnownCurrency(currency, customCurrencies)) return { line, error: unknownCurrencyMessage(currency) };
    const amountMinor = parseMoney(get('amount'), currency);
    if (amountMinor === null || amountMinor === 0) {
      return { line, error: `Invalid amount "${get('amount')}" (max ${decimalsFor(currency)} decimals)` };
    }
    const category = get('category') || 'Other';
    if (category.length > 40) return { line, error: 'Category is longer than 40 characters' };
    if (get('note').length > 500) return { line, error: 'Note is longer than 500 characters' };
    return { line, expense: { date, amountMinor, currency, category, note: get('note'), walletId: null } };
  });
}
