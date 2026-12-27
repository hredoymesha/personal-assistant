import { expensesToCsv, parseExpenseCsv } from '../src/domain/csv';
import { partitionDuplicates } from '../src/domain/duplicates';
import { dailyExpenseEntriesToCsv, previewDailyExpenseCsv } from '../src/domain/expenseSheet';
import type { DailyExpenseEntry, DailyExpenseField, Expense } from '../src/domain/types';

const notes = ['-10% coupon', '+8 eggs', '=SUM(A1)', '@shop', "'-quoted", "''=x", '-২০ টাকা ছাড়', '-tea, "good"', '-line one\nline two', "it's fine", "'hello'", ''];

describe('notes that look like a formula', () => {
  const expenses = notes.map((note, i): Expense => ({
    id: `e${i}`, amountMinor: 500 + i, currency: 'BDT', category: i ? 'Food' : '-Misc', note, date: '2026-12-27', walletId: null, originalText: null, sample: false,
  }));

  it('come back from an expense export as they were', () => {
    const rows = parseExpenseCsv(expensesToCsv(expenses), 'BDT').map((row) => row.expense!);
    expect(rows.map((row) => row.note)).toEqual(notes);
    expect(rows[0].category).toBe('-Misc');
    expect(partitionDuplicates(rows, expenses).fresh).toEqual([]);
  });

  it('may use all 500 characters', () => {
    const note = `-${'x'.repeat(499)}`;
    expect(parseExpenseCsv(expensesToCsv([{ ...expenses[1], note }]), 'BDT')[0].expense?.note).toBe(note);
  });

  it('come back from a daily sheet, with its own columns and choices', () => {
    const fields: DailyExpenseField[] = [
      { id: 'f1', name: '-Tip', type: 'text', options: [], required: false },
      { id: 'f2', name: 'Pay by', type: 'choice', options: ['+Cash', 'bKash'], required: false },
    ];
    const entries = notes.map((note, i): DailyExpenseEntry => ({
      id: `d${String(i).padStart(2, '0')}`, sheetId: 's1', date: '2026-12-27', amountMinor: 500 + i, currency: 'BDT', category: '@Bazar', note, customValues: { f1: '=1+1', f2: '+Cash' }, sample: false,
    }));
    const rows = previewDailyExpenseCsv(dailyExpenseEntriesToCsv(entries, fields), 'BDT', entries, fields);
    expect(rows.map((row) => row.entry?.note)).toEqual(notes);
    expect(rows.every((row) => row.duplicate && row.entry?.category === '@Bazar')).toBe(true);
    expect(rows[0].entry?.customValues).toEqual({ f1: '=1+1', f2: '+Cash' });
  });

  it('are still guarded in the file', () => {
    for (const line of expensesToCsv(expenses.slice(0, 6)).trim().split('\n').slice(1)) expect(line).toMatch(/,'+[=+\-@][^,]*$/);
  });
});

describe('expenses paid from a wallet', () => {
  const lunch: Expense = { id: 'e1', amountMinor: 12000, currency: 'BDT', category: 'Food', note: 'Lunch', date: '2026-12-27', walletId: 'cash', originalText: null, sample: false };
  const imported = (expense: Expense) => parseExpenseCsv(expensesToCsv([expense]), 'BDT').map((row) => row.expense!);

  it('are known when the own export comes back', () => {
    expect(partitionDuplicates(imported(lunch), [lunch])).toEqual({ fresh: [], duplicates: imported(lunch) });
  });

  it.each([{ date: '2026-12-26' }, { amountMinor: 12001 }, { currency: 'USD' }, { category: 'Bills' }, { note: 'Dinner' }])('are new with another %j', (other) => {
    expect(partitionDuplicates(imported({ ...lunch, ...other }), [lunch]).fresh).toHaveLength(1);
  });
});

describe('line numbers of an import', () => {
  it.each([['\n'], ['\r\n'], ['\r']])('are those of the file (%j)', (end) => {
    const file = ['', 'date,amount,note', '', '2026-12-01,5,"two', 'lines"', ' ', 'bad,6,x', ',,', '2026-12-02,0,y'].join(end);
    expect(parseExpenseCsv(file, 'BDT').map((row) => [row.line, Boolean(row.error)])).toEqual([[4, false], [7, true], [9, true]]);
    expect(previewDailyExpenseCsv(`\uFEFF${file}`).map((row) => [row.line, Boolean(row.error)])).toEqual([[4, false], [7, true], [9, true]]);
  });
});
