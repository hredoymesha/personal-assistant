import { messRange } from '../src/domain/mess';
import { expenseYears, monthTotals, newestFirst, noteWithMess, searchExpenses, trackedExpensesForTotals } from '../src/domain/summaries';
import { emptyData, type AppData, type Expense, type MessExpense } from '../src/domain/types';
import { expensesReport } from '../src/services/moneyExport';

const expense = (id: string, date: string, amountMinor: number, note: string): Expense =>
  ({ id, date, amountMinor, category: 'Food', note, currency: 'BDT', walletId: null, originalText: null, sample: false });
const messExpense = (id: string, date: string, amountMinor: number, note: string, walletId: string | null, groupId = 'home'): MessExpense =>
  ({ id, groupId, date, amountMinor, category: 'Food', note, walletId, payerMemberId: walletId ? 'me' : 'rafi' } as MessExpense);

function data(): AppData {
  const d = emptyData();
  d.wallets = [{ id: 'cash', name: 'Cash', currency: 'BDT', openingBalanceMinor: 0 }, { id: 'usd', name: 'Card', currency: 'USD', openingBalanceMinor: 0 }] as AppData['wallets'];
  d.messGroups = [{ id: 'home', name: 'Mirpur mess', currency: 'BDT' }, { id: 'trip', name: 'Trip', currency: 'USD' }] as AppData['messGroups'];
  d.expenses = [expense('exp_1', '2026-12-03', 12000, 'Lunch'), expense('exp_2', '2026-11-20', 5000, 'Tea')];
  d.messExpenses = [
    messExpense('mess_expense_1', '2026-12-02', 30000, 'Rice', 'cash'),
    messExpense('mess_expense_2', '2026-12-04', 70000, 'Fish', null),
    messExpense('mess_expense_3', '2026-12-05', 900, ' ', 'usd', 'trip'),
    messExpense('mess_expense_4', '2025-11-21', 8000, 'Oil', 'cash'),
  ];
  return d;
}
const list = (d = data()) => newestFirst(trackedExpensesForTotals(d));

describe('mess expenses in the expense list', () => {
  it('have the same month total as the card and the export', () => {
    const months = expenseYears(list()).flatMap((year) => year.months);
    expect(months.map((m) => [m.key, m.items.length])).toEqual([['2026-12', 3], ['2026-11', 1], ['2025-11', 1]]);
    for (const month of months) {
      expect(Object.fromEntries(month.totals)).toEqual(monthTotals(trackedExpensesForTotals(data()), `${month.key}-15`));
      const exported = expensesReport(data(), month.key).tables[0].rows.filter((row) => !row.kind);
      expect(exported).toHaveLength(month.items.length);
    }
  });

  it('show their mess, other expenses only their note', () => {
    expect(list().map(noteWithMess)).toEqual(['Trip', 'Lunch', 'Rice (Mirpur mess)', 'Tea', 'Oil (Mirpur mess)']);
    expect(list().map((e) => e.messName)).toEqual(['Trip', undefined, 'Mirpur mess', undefined, 'Mirpur mess']);
  });

  it('are found by note, mess and amount, those paid by others are not', () => {
    const found = (query: string) => searchExpenses(list(), query).map((e) => e.id);
    expect(found('rice')).toEqual(['mess_expense_1']);
    expect(found('mirpur')).toEqual(['mess_expense_1', 'mess_expense_4']);
    expect(found('trip')).toEqual(['mess_expense_3']);
    expect(found('300')).toEqual(['mess_expense_1']);
    expect(found('fish')).toEqual([]);
  });

  it('are listed without any other expense', () => {
    expect(list({ ...data(), expenses: [] })).toHaveLength(3);
  });
});

describe('the dates Mess opens with', () => {
  it.each([
    ['2026-12-05', '2026-12-30', '2026-12-01', '2026-12-30'],
    ['2026-12-31', '2026-12-31', '2026-12-01', '2026-12-31'],
    ['2026-11-21', '2026-12-30', '2026-11-01', '2026-11-30'],
    ['2024-02-29', '2026-12-30', '2024-02-01', '2024-02-29'],
    ['2025-12-31', '2026-01-01', '2025-12-01', '2025-12-31'],
    ['2026-12-31', '2026-12-30', '2026-12-01', '2026-12-31'],
  ])('for an expense of %s, seen on %s', (date, today, start, end) => {
    expect(messRange(date, today)).toEqual({ start, end });
  });
});
