import { monthTotals, trackedExpensesForTotals } from '../src/domain/summaries';
import { emptyData, type AppData, type Expense, type MessExpense, type ReceiptAttachment } from '../src/domain/types';
import { expensesReport } from '../src/services/moneyExport';

const expense = (id: string, date: string, amountMinor: number, note: string): Expense =>
  ({ id, date, amountMinor, category: 'Food', note, currency: 'BDT', walletId: null, originalText: null, sample: false });
const messExpense = (id: string, date: string, amountMinor: number, note: string, walletId: string | null, groupId = 'home'): MessExpense =>
  ({ id, groupId, date, amountMinor, category: 'Food', note, walletId, payerMemberId: walletId ? 'me' : 'rafi' } as MessExpense);
const receipt = (recordType: ReceiptAttachment['recordType'], recordId: string): ReceiptAttachment =>
  ({ id: `photo-${recordId}`, recordType, recordId, fileName: `${recordId}.jpg`, mimeType: 'image/jpeg', sizeBytes: 3, dataBase64: '/9j/', createdAt: '2026-12-05T10:00:00Z' });

function data(): AppData {
  const d = emptyData();
  d.wallets = [{ id: 'cash', name: 'Cash', currency: 'BDT', openingBalanceMinor: 0 }, { id: 'usd', name: 'Card', currency: 'USD', openingBalanceMinor: 0 }] as AppData['wallets'];
  d.messGroups = [{ id: 'home', name: 'Mirpur mess', currency: 'BDT' }, { id: 'trip', name: 'Trip', currency: 'USD' }] as AppData['messGroups'];
  d.expenses = [expense('exp_1', '2026-12-03', 12000, 'Lunch'), expense('exp_2', '2026-11-20', 5000, 'Tea')];
  d.messExpenses = [
    messExpense('mess_expense_1', '2026-12-02', 30000, 'Rice', 'cash'),
    messExpense('mess_expense_2', '2026-12-04', 70000, 'Fish', null),
    messExpense('mess_expense_3', '2026-12-05', 900, ' ', 'usd', 'trip'),
    messExpense('mess_expense_4', '2026-11-21', 8000, 'Oil', 'cash'),
  ];
  return d;
}
const rows = (d: AppData, period: string, table = 0) => expensesReport(d, period).tables[table].rows.filter((r) => !r.kind).map((r) => r.cells);
const totals = (d: AppData, period: string, table = 0) => Object.fromEntries(expensesReport(d, period).tables[table].rows
  .filter((r) => r.kind)
  .flatMap((r) => r.cells)
  .flatMap((c) => (typeof c === 'object' && 'minor' in c ? [[c.currency, c.minor]] : [])));

describe('mess expenses in the Money export', () => {
  it('are listed by date with their mess and wallet, those paid by others are not', () => {
    expect(rows(data(), '2026-12').map((cells) => [cells[0], cells[2], cells[3]])).toEqual([
      [{ date: '2026-12-02' }, 'Rice (Mirpur mess)', 'Cash'],
      [{ date: '2026-12-03' }, 'Lunch', ''],
      [{ date: '2026-12-05' }, 'Trip', 'Card'],
    ]);
  });

  it.each(['2026-12', '2026-11'])('give the total that the Money page shows for %s', (month) => {
    const onScreen = monthTotals(trackedExpensesForTotals(data()), `${month}-15`);
    expect(totals(data(), month)).toEqual(onScreen);
    expect(totals(data(), month, 1)).toEqual(onScreen);
  });

  it('are in "all" and in their category', () => {
    expect(totals(data(), 'all')).toEqual({ BDT: 55000, USD: 900 });
    expect(rows(data(), 'all', 1).map((cells) => [cells[0], cells[1], cells[3]])).toEqual([['Food', '4', 'BDT'], ['Food', '1', 'USD']]);
  });

  it('bring their receipts, but not those of a mess expense left out', () => {
    const d = { ...data(), receiptAttachments: [receipt('mess_expense', 'mess_expense_1'), receipt('mess_expense', 'mess_expense_2'), receipt('expense', 'exp_1')] };
    expect(expensesReport(d, '2026-12').receipts.map((r) => [r.receipt.id, r.place])).toEqual([['photo-mess_expense_1', 'Rice (Mirpur mess)'], ['photo-exp_1', 'Lunch']]);
  });

  it('are exported without any other expense', () => {
    expect(rows({ ...data(), expenses: [] }, '2026-12')).toHaveLength(2);
  });

  it('keep their own note in the data', () => {
    const d = data();
    expensesReport(d, 'all');
    expect(d).toEqual(data());
  });
});
