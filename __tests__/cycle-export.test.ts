import * as XLSX from 'xlsx';
import { sampleData } from '../src/domain/sample';
import { cycleMonthCsv, cycleMonthReport } from '../src/services/cycleExport';
import { buildReportWorkbook } from '../src/services/reportFiles';
import type { AppData } from '../src/domain/types';

const today = '2026-11-26';
const month = '2026-11';

function data(): AppData {
  const d = sampleData(today);
  d.receiptAttachments = [
    { id: 'r1', recordType: 'cycle_payment', recordId: 'sample_cpay1', fileName: 'power.jpg', mimeType: 'image/jpeg', sizeBytes: 3000, dataBase64: 'AA==', createdAt: '2026-11-26T10:00:00Z' },
    { id: 'r2', recordType: 'cycle_income', recordId: 'sample_cinc2', fileName: 'invoice.pdf', mimeType: 'application/pdf', sizeBytes: 9000, dataBase64: 'AA==', createdAt: '2026-11-22T10:00:00Z' },
    { id: 'r3', recordType: 'daily_expense', recordId: 'x', fileName: 'other.jpg', mimeType: 'image/jpeg', sizeBytes: 10, dataBase64: 'AA==', createdAt: '2026-11-01T00:00:00Z' },
  ];
  return d;
}

describe('Cycle month export', () => {
  it('has bills, payments and income for the month with totals per currency', () => {
    const { tables } = cycleMonthReport(data(), month, today);
    expect(tables.map((table) => table.title)).toEqual(['Bills 2026-11', 'Payments 2026-11', 'Income 2026-11']);
    const [bills, payments, income] = tables;
    expect(bills.rows.filter((row) => !row.kind)).toHaveLength(4);
    expect(payments.rows.filter((row) => !row.kind).map((row) => row.cells[2])).toEqual([{ minor: 50000, currency: 'BDT' }, { minor: 1200000, currency: 'BDT' }]);
    expect(payments.rows.at(-1)!.cells.slice(1, 4)).toEqual(['Total', { minor: 1250000, currency: 'BDT' }, 'BDT']);
    expect(income.rows.filter((row) => !row.kind).map((row) => row.cells[1])).toEqual(['Sample: Freelance work', 'Sample: Monthly Salary']);
  });

  it('uses the month override for the expected amount', () => {
    const { tables } = cycleMonthReport(data(), month, today);
    const electricity = tables[0].rows.find((row) => row.cells[0] === 'Sample: Electricity Bill')!;
    expect(electricity.cells[4]).toEqual({ minor: 160000, currency: 'BDT' });
  });

  it('lists only this month\'s receipts, by date', () => {
    const { receipts } = cycleMonthReport(data(), month, today);
    expect(receipts.map((row) => [row.date, row.receipt.fileName])).toEqual([['2026-11-22', 'invoice.pdf'], ['2026-11-26', 'power.jpg']]);
  });

  it('is empty but valid for a month with nothing in it', () => {
    const report = cycleMonthReport(data(), '2020-01', today);
    expect(report.tables.every((table) => table.rows.length === 0)).toBe(true);
    const book = XLSX.read(buildReportWorkbook(report.tables), { type: 'array' });
    expect(book.SheetNames).toEqual(['Bills 2020-01', 'Payments 2020-01', 'Income 2020-01']);
  });

  it('never adds different currencies together', () => {
    const d = data();
    d.cycleIncomes!.push({ ...d.cycleIncomes![0], id: 'usd', currency: 'USD', amountMinor: 1000 });
    const income = cycleMonthReport(d, month, today).tables[2];
    expect(income.rows.filter((row) => row.kind).map((row) => row.cells[3])).toEqual(['BDT', 'USD']);
  });

  it('writes a readable CSV with one section per table', () => {
    const csv = cycleMonthCsv(cycleMonthReport(data(), month, today));
    expect(csv).toContain('Payments 2026-11\nPaid on,Bill,Amount,Currency,Note\n');
    expect(csv).toContain(',Total,12500.00,BDT,');
  });
});
