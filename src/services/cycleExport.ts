import { computeGroupedMonthSheet, type BillStatus, type CycleBill } from '../domain/cycle';
import { compareStr, toDateStr, type DateStr } from '../domain/dates';
import { csvCell as csvText } from '../domain/csv';
import type { ReceiptRow } from '../domain/expenseSheet';
import { sumMinor, toDecimalString, totalsByCurrency } from '../domain/money';
import type { AppData } from '../domain/types';
import { exportBinaryFile, exportTextFile } from './files';
import { loadFontkit } from './fontkit';
import { loadReportFonts } from './expenseSheetFiles';
import { loadPdfLib } from './pdfLib';
import { withPictures } from './receiptImage';
import { buildReportWorkbook, renderReportPdf, reportReceiptTable, XLSX_MIME, type ReportCell, type ReportRow, type ReportTable } from './reportFiles';

const USER_ID = 'default_user';

function paidOn(iso: string): DateStr {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso.slice(0, 10) : toDateStr(date);
}

function totals<T extends { amountMinor: number; currency: string }>(label: string, items: T[], width: number, amountIndex: number): ReportRow[] {
  return Object.entries(totalsByCurrency(items))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, amountMinor]) => {
      const cells: ReportCell[] = Array.from({ length: width }, () => '');
      cells[amountIndex - 1] = label;
      cells[amountIndex] = { minor: amountMinor, currency };
      cells[amountIndex + 1] = currency;
      return { kind: 'grand_total' as const, cells };
    });
}

const STATUS_LABELS: Record<BillStatus, string> = {
  upcoming: 'Upcoming', due: 'Due soon', paid: 'Paid', overdue: 'Overdue', paused: 'Paused', skipped: 'Skipped', completed: 'Completed',
};

function paidByLabel(bill: CycleBill): string {
  const name = bill.payerName?.trim();
  switch (bill.paidBy ?? 'self') {
    case 'self': return 'You';
    case 'person': return name || 'Someone else';
    case 'lender': return name ? `${name} (loan)` : 'Lender';
    case 'credit': return name ? `${name} (credit card)` : 'Credit card';
  }
}

export interface CycleMonthReport { tables: ReportTable[]; receipts: ReceiptRow[] }

/** Bills, payments and income for one month, as shown on the Cycle tab. */
export function cycleMonthReport(data: AppData, monthKey: string, today: DateStr): CycleMonthReport {
  const sheet = computeGroupedMonthSheet(monthKey, USER_ID, data.cycleBills ?? [], data.cycleGroups ?? [], data.cyclePayments ?? [], data.cycleMonths ?? [], today, data.cycleBillOverrides ?? []);
  const { compare } = new Intl.Collator();
  const states = sheet.groups.flatMap((group) => group.billStates.map((state) => ({ group: group.groupName, state })))
    .sort((a, b) => compareStr(a.state.computedDueDate, b.state.computedDueDate) || compare(a.state.bill.name, b.state.bill.name));
  const billNames = new Map((data.cycleBills ?? []).map((bill) => [bill.id, bill.name]));
  const payments = (data.cyclePayments ?? [])
    .filter((payment) => payment.userId === USER_ID && payment.monthKey === monthKey)
    .sort((a, b) => compareStr(a.paidAt, b.paidAt));
  const incomes = (data.cycleIncomes ?? [])
    .filter((income) => income.userId === USER_ID && income.monthKey === monthKey)
    .sort((a, b) => compareStr(a.receivedAt, b.receivedAt) || compareStr(a.createdAt, b.createdAt));

  const bills: ReportTable = {
    title: `Bills ${monthKey}`,
    sheetName: `Bills ${monthKey}`,
    columns: [
      { label: 'Bill', width: 24 }, { label: 'Group', width: 18 }, { label: 'Due date', width: 12 }, { label: 'Status', width: 11 },
      { label: 'Expected', width: 12 }, { label: 'Carried in', width: 12 }, { label: 'Paid', width: 12 }, { label: 'Remaining', width: 12 }, { label: 'Currency', width: 9 },
      { label: 'Paid by', width: 16 },
    ],
    rows: [
      ...states.map(({ group, state }) => {
        const money = (minor: number): ReportCell => ({ minor, currency: state.bill.currency });
        return {
          cells: [state.bill.name, group, { date: state.computedDueDate }, STATUS_LABELS[state.status], money(state.expectedAmountMinor), money(state.carryInMinor), money(state.totalPaidMinor), money(state.remainingMinor), state.bill.currency, paidByLabel(state.bill)],
        };
      }),
      ...[...new Set(states.map(({ state }) => state.bill.currency))].sort().map((currency): ReportRow => {
        const mine = states.filter(({ state }) => state.bill.currency === currency).map(({ state }) => state);
        const sum = (pick: (state: (typeof mine)[number]) => number): ReportCell => ({ minor: sumMinor(mine.map(pick)), currency });
        return {
          kind: 'grand_total',
          cells: ['Total', '', '', '', sum((s) => s.expectedAmountMinor), sum((s) => s.carryInMinor), sum((s) => s.totalPaidMinor), sum((s) => s.remainingMinor), currency, ''],
        };
      }),
    ],
  };
  const paymentTable: ReportTable = {
    title: `Payments ${monthKey}`,
    sheetName: `Payments ${monthKey}`,
    columns: [{ label: 'Paid on', width: 12 }, { label: 'Bill', width: 26 }, { label: 'Amount', width: 12 }, { label: 'Currency', width: 9 }, { label: 'Note', width: 32 }],
    rows: [
      ...payments.map((payment) => ({
        cells: [{ date: paidOn(payment.paidAt) }, billNames.get(payment.billId) ?? '', { minor: payment.amountMinor, currency: payment.currency }, payment.currency, payment.note ?? ''] as ReportCell[],
      })),
      ...totals('Total', payments, 5, 2),
    ],
  };
  const incomeTable: ReportTable = {
    title: `Income ${monthKey}`,
    sheetName: `Income ${monthKey}`,
    columns: [{ label: 'Date', width: 12 }, { label: 'Source', width: 26 }, { label: 'Amount', width: 12 }, { label: 'Currency', width: 9 }, { label: 'Received', width: 10 }],
    rows: [
      ...incomes.map((income) => ({
        cells: [{ date: income.receivedAt }, income.source, { minor: income.amountMinor, currency: income.currency }, income.currency, income.isReceived ? 'Yes' : 'No'] as ReportCell[],
      })),
      ...totals('Total', incomes, 5, 2),
    ],
  };

  const receiptDates = new Map<string, Omit<ReceiptRow, 'receipt'>>();
  for (const { state } of states) receiptDates.set(`cycle_bill:${state.bill.id}`, { date: state.computedDueDate, place: state.bill.name, amount: { minor: state.expectedAmountMinor, currency: state.bill.currency } });
  for (const payment of payments) receiptDates.set(`cycle_payment:${payment.id}`, { date: paidOn(payment.paidAt), place: billNames.get(payment.billId) ?? '', amount: { minor: payment.amountMinor, currency: payment.currency } });
  for (const income of incomes) receiptDates.set(`cycle_income:${income.id}`, { date: income.receivedAt, place: income.source, amount: { minor: income.amountMinor, currency: income.currency } });
  const receipts = data.receiptAttachments
    .flatMap((receipt) => {
      const owner = receiptDates.get(`${receipt.recordType}:${receipt.recordId}`);
      return owner ? [{ ...owner, receipt }] : [];
    })
    .sort((a, b) => compareStr(a.date, b.date) || compareStr(a.receipt.createdAt, b.receipt.createdAt));

  return { tables: [bills, paymentTable, incomeTable], receipts };
}

function csvCell(cell: ReportCell): string {
  return csvText(typeof cell === 'string' ? cell : 'date' in cell ? cell.date : toDecimalString(cell.minor, cell.currency));
}

/** One CSV file with every table and, when there are any, the list of receipts. */
export function reportCsv(report: { tables: ReportTable[]; receipts: ReceiptRow[] }): string {
  const lines: string[] = [];
  for (const table of report.receipts.length ? [...report.tables, reportReceiptTable(report.receipts)] : report.tables) {
    if (lines.length) lines.push('');
    lines.push(csvCell(table.title));
    lines.push(table.columns.map((column) => csvCell(column.label)).join(','));
    for (const row of table.rows) lines.push(row.cells.map(csvCell).join(','));
  }
  return `${lines.join('\n')}\n`;
}

/** Bills, payments, income and receipts for one Cycle month. */
export const cycleMonthCsv = (report: CycleMonthReport): string => reportCsv(report);

export async function exportCycleMonth(kind: 'csv' | 'excel' | 'pdf', data: AppData, monthKey: string, today: DateStr): Promise<void> {
  const report = cycleMonthReport(data, monthKey, today);
  const base = `personal-assistant-cycle-${monthKey}`;
  if (kind === 'excel') {
    await exportBinaryFile(`${base}.xlsx`, buildReportWorkbook(report.tables, await withPictures(report.receipts)), XLSX_MIME);
  } else if (kind === 'pdf') {
    const [pdfLib, fontkit, fonts] = await Promise.all([loadPdfLib(), loadFontkit(), loadReportFonts()]);
    const pdf = await renderReportPdf(pdfLib, fontkit, fonts, `Money Cycle ${monthKey}`, report.tables, await withPictures(report.receipts), { subtitle: `Month: ${monthKey} \u00B7 Exported ${today}` });
    await exportBinaryFile(`${base}.pdf`, pdf, 'application/pdf');
  } else {
    await exportTextFile(`${base}.csv`, `\uFEFF${cycleMonthCsv(report)}`, 'text/csv', { moveBeforeShare: true });
  }
}
