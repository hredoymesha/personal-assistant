import { monthTitle } from '../src/domain/dates';
import { expenseYears, newestFirst, searchExpenses } from '../src/domain/summaries';
import type { Expense } from '../src/domain/types';

let n = 0;
const expense = (date: string, amountMinor: number, patch: Partial<Expense> = {}): Expense => ({
  id: `expense_${n++}`, amountMinor, currency: 'BDT', category: 'Food', note: '', date, walletId: null, originalText: null, sample: false, ...patch,
});

describe('Expenses by year and month', () => {
  const list = newestFirst([
    expense('2025-12-31', 100), expense('2026-01-01', 200), expense('2026-12-05', 300),
    expense('2026-12-22', 400, { currency: 'USD' }), expense('2024-02-29', 500), expense('2026-12-05', 50),
  ]);
  const years = expenseYears(list);

  it('lists the newest year and month first and leaves out empty months', () => {
    expect(years.map((y) => [y.key, y.items.length, y.months.map((m) => [m.key, m.items.length])])).toEqual([
      ['2026', 4, [['2026-12', 3], ['2026-01', 1]]],
      ['2025', 1, [['2025-12', 1]]],
      ['2024', 1, [['2024-02', 1]]],
    ]);
  });

  it('keeps one total per currency and never adds them together', () => {
    expect(years[0].months[0].totals).toEqual([['USD', 400], ['BDT', 350]]);
    expect(years[0].totals).toEqual([['USD', 400], ['BDT', 550]]);
  });

  it('holds every expense once, in the order of the list', () => {
    expect(years.flatMap((y) => y.months.flatMap((m) => m.items))).toEqual(list);
    expect(expenseYears([])).toEqual([]);
  });

  it('names months in full', () => {
    expect(monthTitle('2026-12')).toBe('December 2026');
    expect(monthTitle('2024-01-15')).toBe('January 2024');
  });
});

describe('Searching expenses', () => {
  const bazar = expense('2024-03-28', 45000, { note: 'বাজার থেকে সবজি' });
  const bus = expense('2025-03-11', 500050, { category: 'Transport', note: 'Bus to Sylhet' });
  const all = [bus, bazar];

  it.each([
    ['transport', [bus]],
    ['SYLHET bus', [bus]],
    ['বাজার', [bazar]],
    ['2024-03', [bazar]],
    ['২০২৪-০৩', [bazar]],
    ['march 2025', [bus]],
    ['5,000.50', [bus]],
    ['450', [bazar]],
    ['bus 2024', []],
    ['  ', all],
  ])('%s', (query, found) => {
    expect(searchExpenses(all, query)).toEqual(found);
  });

  it('finds an edited expense by its new note', () => {
    const edited = { ...bus, note: 'Train' };
    expect(searchExpenses([edited], 'sylhet')).toEqual([]);
    expect(searchExpenses([edited], 'train')).toEqual([edited]);
  });
});
