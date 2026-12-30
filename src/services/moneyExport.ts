import { compareStr, type DateStr } from '../domain/dates';
import type { ReceiptRow } from '../domain/expenseSheet';
import { sumMinor } from '../domain/money';
import { trackedExpensesForTotals } from '../domain/summaries';
import type { AppData, Expense } from '../domain/types';
import { reportCsv } from './cycleExport';
import { loadReportFonts } from './expenseSheetFiles';
import { exportBinaryFile, exportTextFile } from './files';
import { loadFontkit } from './fontkit';
import { loadPdfLib } from './pdfLib';
import { withPictures } from './receiptImage';
import { buildReportWorkbook, renderReportPdf, XLSX_MIME, type ReportCell, type ReportRow, type ReportTable } from './reportFiles';

/** A month as "YYYY-MM", or every expense. */
export type ExpensePeriod = string | 'all';

export const periodLabel = (period: ExpensePeriod) => (period === 'all' ? 'All expenses' : `Expenses ${period}`);

function inPeriod(expense: Expense, period: ExpensePeriod): boolean {
  return period === 'all' || expense.date.startsWith(`${period}-`);
}

/** The expenses counted in the Money total. A mess expense has the name of its mess in the note. */
function expensesIn(data: AppData, period: ExpensePeriod): Expense[] {
  const groups = new Map(data.messGroups.map((g) => [g.id, g.name]));
  const messOf = new Map(data.messExpenses.map((e) => [e.id, groups.get(e.groupId)]));
  return trackedExpensesForTotals(data).filter((e) => inPeriod(e, period)).map((e) => {
    const mess = messOf.get(e.id);
    return mess ? { ...e, note: e.note.trim() ? `${e.note} (${mess})` : mess } : e;
  });
}

function totalRows(items: Expense[], width: number, amountIndex: number, label = 'Total'): ReportRow[] {
  return [...new Set(items.map((e) => e.currency))].sort().map((currency) => {
    const cells: ReportCell[] = Array.from({ length: width }, () => '');
    cells[amountIndex - 1] = label;
    cells[amountIndex] = { minor: sumMinor(items.filter((e) => e.currency === currency).map((e) => e.amountMinor)), currency };
    cells[amountIndex + 1] = currency;
    return { kind: 'grand_total', cells };
  });
}

/** The expenses on the Money tab for a period, by date, with totals per currency and per category. */
export function expensesReport(data: AppData, period: ExpensePeriod): { tables: ReportTable[]; receipts: ReceiptRow[] } {
  const { compare } = new Intl.Collator();
  const items = expensesIn(data, period).sort((a, b) => compareStr(a.date, b.date) || compare(a.id, b.id));
  const wallets = new Map(data.wallets.map((w) => [w.id, w.name]));
  const label = periodLabel(period);

  const expenses: ReportTable = {
    title: label,
    sheetName: label,
    columns: [
      { label: 'Date', width: 12 }, { label: 'Category', width: 16 }, { label: 'Note', width: 34 }, { label: 'Wallet', width: 18 },
      { label: 'Amount', width: 12 }, { label: 'Currency', width: 9 },
    ],
    rows: [
      ...items.map((e) => ({
        cells: [{ date: e.date }, e.category, e.note, e.walletId ? wallets.get(e.walletId) ?? '' : '', { minor: e.amountMinor, currency: e.currency }, e.currency] as ReportCell[],
      })),
      ...totalRows(items, 6, 4),
    ],
  };

  const groups = new Map<string, Expense[]>();
  for (const e of items) {
    const key = `${e.category}\u0000${e.currency}`;
    const group = groups.get(key);
    if (group) group.push(e);
    else groups.set(key, [e]);
  }
  const byCategory: ReportTable = {
    title: 'By category',
    sheetName: 'By category',
    columns: [{ label: 'Category', width: 20 }, { label: 'Expenses', width: 10 }, { label: 'Amount', width: 12 }, { label: 'Currency', width: 9 }],
    rows: [
      ...[...groups.values()]
        .map((list) => ({ list, minor: sumMinor(list.map((e) => e.amountMinor)) }))
        .sort((a, b) => a.list[0].currency.localeCompare(b.list[0].currency) || b.minor - a.minor || a.list[0].category.localeCompare(b.list[0].category))
        .map(({ list, minor }) => ({ cells: [list[0].category, String(list.length), { minor, currency: list[0].currency }, list[0].currency] as ReportCell[] })),
      ...totalRows(items, 4, 2),
    ],
  };

  const owners = new Map(items.map((e) => [e.id, e]));
  const receipts = data.receiptAttachments
    .flatMap((receipt) => {
      const e = receipt.recordType === 'expense' || receipt.recordType === 'mess_expense' ? owners.get(receipt.recordId) : undefined;
      return e ? [{ date: e.date, place: e.note.trim() || e.category, amount: { minor: e.amountMinor, currency: e.currency }, receipt }] : [];
    })
    .sort((a, b) => compareStr(a.date, b.date) || compareStr(a.receipt.createdAt, b.receipt.createdAt));

  return { tables: [expenses, byCategory], receipts };
}

export async function exportExpenses(kind: 'csv' | 'excel' | 'pdf', data: AppData, period: ExpensePeriod, today: DateStr): Promise<void> {
  const report = expensesReport(data, period);
  const base = `personal-assistant-expenses-${period}`;
  if (kind === 'excel') {
    await exportBinaryFile(`${base}.xlsx`, buildReportWorkbook(report.tables, await withPictures(report.receipts)), XLSX_MIME);
  } else if (kind === 'pdf') {
    const [pdfLib, fontkit, fonts] = await Promise.all([loadPdfLib(), loadFontkit(), loadReportFonts()]);
    const pdf = await renderReportPdf(pdfLib, fontkit, fonts, periodLabel(period), report.tables, await withPictures(report.receipts), { subtitle: `Exported ${today}` });
    await exportBinaryFile(`${base}.pdf`, pdf, 'application/pdf');
  } else {
    await exportTextFile(`${base}.csv`, `﻿${reportCsv(report)}`, 'text/csv', { moveBeforeShare: true });
  }
}
