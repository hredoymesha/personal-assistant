import { computeGroupedMonthSheet } from '../domain/cycle';
import { toDateStr, type DateStr } from '../domain/dates';
import { csvCell as csvText, receiptRowsToCsv, type ReceiptRow } from '../domain/expenseSheet';
import { toDecimalString, totalsByCurrency } from '../domain/money';
import type { AppData } from '../domain/types';
import { exportBinaryFile, exportTextFile } from './files';
import { loadFontkit } from './fontkit';
import { loadReportFont } from './expenseSheetFiles';
import { loadPdfLib } from './pdfLib';
import { buildReportWorkbook, renderReportPdf, XLSX_MIME, type ReportCell, type ReportRow, type ReportTable } from './reportFiles';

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

export interface CycleMonthReport { tables: ReportTable[]; receipts: ReceiptRow[] }

/** Bills, payments and income for one month, as shown on the Cycle tab. */
export function cycleMonthReport(data: AppData, monthKey: string, today: DateStr): CycleMonthReport {
  const sheet = computeGroupedMonthSheet(monthKey, USER_ID, data.cycleBills ?? [], data.cycleGroups ?? [], data.cyclePayments ?? [], data.cycleMonths ?? [], today, data.cycleBillOverrides ?? []);
  const states = sheet.groups.flatMap((group) => group.billStates.map((state) => ({ group: group.groupName, state })))
    .filter(({ state }) => !(state.bill.createdAt && monthKey < state.bill.createdAt.slice(0, 7)));
  const billNames = new Map((data.cycleBills ?? []).map((bill) => [bill.id, bill.name]));
  const payments = (data.cyclePayments ?? [])
    .filter((payment) => payment.userId === USER_ID && payment.monthKey === monthKey)
    .sort((a, b) => a.paidAt.localeCompare(b.paidAt));
  const incomes = (data.cycleIncomes ?? [])
    .filter((income) => income.userId === USER_ID && income.monthKey === monthKey)
    .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt) || a.createdAt.localeCompare(b.createdAt));

  const bills: ReportTable = {
    title: `Bills ${monthKey}`,
    sheetName: `Bills ${monthKey}`,
    columns: [
      { label: 'Bill', width: 24 }, { label: 'Group', width: 18 }, { label: 'Due date', width: 12 }, { label: 'Status', width: 11 },
      { label: 'Expected', width: 12 }, { label: 'Carried in', width: 12 }, { label: 'Paid', width: 12 }, { label: 'Remaining', width: 12 }, { label: 'Currency', width: 9 },
    ],
    rows: [
      ...states.map(({ group, state }) => {
        const money = (minor: number): ReportCell => ({ minor, currency: state.bill.currency });
        return {
          cells: [state.bill.name, group, { date: state.computedDueDate }, state.status, money(state.expectedAmountMinor), money(state.carryInMinor), money(state.totalPaidMinor), money(state.remainingMinor), state.bill.currency],
        };
      }),
      ...totals('Remaining', states.map(({ state }) => ({ amountMinor: state.remainingMinor, currency: state.bill.currency })), 9, 7),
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

  const receiptDates = new Map<string, { date: DateStr; place: string }>();
  for (const { state } of states) receiptDates.set(`cycle_bill:${state.bill.id}`, { date: state.computedDueDate, place: state.bill.name });
  for (const payment of payments) receiptDates.set(`cycle_payment:${payment.id}`, { date: paidOn(payment.paidAt), place: billNames.get(payment.billId) ?? '' });
  for (const income of incomes) receiptDates.set(`cycle_income:${income.id}`, { date: income.receivedAt, place: income.source });
  const receipts = data.receiptAttachments
    .flatMap((receipt) => {
      const owner = receiptDates.get(`${receipt.recordType}:${receipt.recordId}`);
      return owner ? [{ ...owner, receipt }] : [];
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.receipt.createdAt.localeCompare(b.receipt.createdAt));

  return { tables: [bills, paymentTable, incomeTable], receipts };
}

function csvCell(cell: ReportCell): string {
  return csvText(typeof cell === 'string' ? cell : 'date' in cell ? cell.date : toDecimalString(cell.minor, cell.currency));
}

export function cycleMonthCsv(report: CycleMonthReport): string {
  const lines: string[] = [];
  for (const table of report.tables) {
    if (lines.length) lines.push('');
    lines.push(csvCell(table.title));
    lines.push(table.columns.map((column) => csvCell(column.label)).join(','));
    for (const row of table.rows) lines.push(row.cells.map(csvCell).join(','));
  }
  return `${lines.join('\n')}\n`;
}

export async function exportCycleMonth(kind: 'csv' | 'excel' | 'pdf', data: AppData, monthKey: string, today: DateStr): Promise<void> {
  const report = cycleMonthReport(data, monthKey, today);
  const base = `personal-assistant-cycle-${monthKey}`;
  if (kind === 'excel') {
    await exportBinaryFile(`${base}.xlsx`, buildReportWorkbook(report.tables, report.receipts), XLSX_MIME);
  } else if (kind === 'pdf') {
    const [pdfLib, fontkit, font] = await Promise.all([loadPdfLib(), loadFontkit(), loadReportFont()]);
    await exportBinaryFile(`${base}.pdf`, await renderReportPdf(pdfLib, fontkit, font, `Money Cycle ${monthKey}`, report.tables, report.receipts), 'application/pdf');
  } else {
    await exportTextFile(`${base}.csv`, `\uFEFF${cycleMonthCsv(report)}`, 'text/csv', { moveBeforeShare: true });
    if (report.receipts.length > 0) {
      await exportTextFile(`${base}-receipts.csv`, `\uFEFF${receiptRowsToCsv(report.receipts)}`, 'text/csv', { moveBeforeShare: true });
    }
  }
}
