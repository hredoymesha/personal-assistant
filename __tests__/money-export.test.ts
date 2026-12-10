import { emptyData, type AppData, type Expense, type ReceiptAttachment } from '../src/domain/types';
import { reportCsv } from '../src/services/cycleExport';
import { expensesReport } from '../src/services/moneyExport';
import { buildReportWorkbook } from '../src/services/reportFiles';

const expense = (id: string, date: string, amountMinor: number, category: string, note = '', currency = 'BDT', walletId: string | null = null): Expense =>
  ({ id, date, amountMinor, category, note, currency, walletId, originalText: null, sample: false });
const receipt = (id: string, recordId: string): ReceiptAttachment =>
  ({ id, recordType: 'expense', recordId, fileName: `${id}.jpg`, mimeType: 'image/jpeg', sizeBytes: 3, dataBase64: '/9j/', createdAt: '2026-12-05T10:00:00Z' });

function data(): AppData {
  const d = emptyData();
  d.wallets = [{ id: 'w1', name: 'bKash', currency: 'BDT', openingBalanceMinor: 0 } as AppData['wallets'][number]];
  d.expenses = [
    expense('e1', '2026-12-05', 45000, 'Food', 'Swrna', 'BDT', 'w1'),
    expense('e2', '2026-12-01', 12000, 'Transport'),
    expense('e3', '2026-11-30', 9900, 'Food', 'Old month'),
    expense('e4', '2026-12-07', 2500, 'Food', '', 'USD'),
  ];
  d.receiptAttachments = [receipt('r1', 'e1'), receipt('r3', 'e3')];
  return d;
}

describe('Money tab expense export', () => {
  it('lists one month by date, with totals per currency and the month\'s receipts only', () => {
    const report = expensesReport(data(), '2026-12');
    const [expenses, byCategory] = report.tables;
    expect(expenses.rows.filter((r) => !r.kind).map((r) => r.cells[0])).toEqual([{ date: '2026-12-01' }, { date: '2026-12-05' }, { date: '2026-12-07' }]);
    expect(expenses.rows[1].cells[3]).toBe('bKash');
    expect(expenses.rows.filter((r) => r.kind === 'grand_total').map((r) => r.cells[4])).toEqual([{ minor: 57000, currency: 'BDT' }, { minor: 2500, currency: 'USD' }]);
    expect(byCategory.rows.filter((r) => !r.kind).map((r) => [r.cells[0], r.cells[1]])).toEqual([['Food', '1'], ['Transport', '1'], ['Food', '1']]);
    expect(report.receipts.map((r) => [r.receipt.id, r.place, r.amount])).toEqual([['r1', 'Swrna', { minor: 45000, currency: 'BDT' }]]);
  });

  it('exports everything for "all", and writes CSV and a workbook with the photos', () => {
    const report = expensesReport(data(), 'all');
    expect(report.receipts.map((r) => r.receipt.id)).toEqual(['r3', 'r1']);
    const csv = reportCsv(report);
    expect(csv).toContain('All expenses');
    expect(csv).toContain('2026-11-30,Food,Old month,,99.00,BDT');
    expect(csv).toContain('Receipts');
    expect(buildReportWorkbook(report.tables, report.receipts).byteLength).toBeGreaterThan(0);
  });

  it('still gives the tables, with no rows, for a month without expenses', () => {
    const report = expensesReport(data(), '2026-01');
    expect(report.tables[0].rows).toEqual([]);
    expect(report.receipts).toEqual([]);
  });
});
