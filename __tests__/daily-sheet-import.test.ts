import { readFileSync } from 'fs';
import { join } from 'path';
import { previewDailyExpenseCsv, validateDailyExpenseEntry } from '../src/domain/expenseSheet';
import type { DailyExpenseField } from '../src/domain/types';

const payBy: DailyExpenseField = { id: 'f1', name: 'Pay by', type: 'choice', options: ['Cash', 'bKash'], required: false };
const preview = (rows: string) => previewDailyExpenseCsv(`Date,Place,Amount,Pay by\n${rows}\n`, 'BDT', [], [payBy]);

describe('importing a daily sheet with a choice column', () => {
  it('takes a row that leaves the choice empty', () => {
    const [row] = preview('2026-12-16,Tea,20,');
    expect(row.entry?.customValues).toEqual({});
    expect(validateDailyExpenseEntry({ ...row.entry, id: 'e1', sheetId: 's1' }, { fields: [payBy] }).ok).toBe(true);
  });

  it('marks an unknown choice in the preview, so the import does not stop halfway', () => {
    const rows = preview('2026-12-16,Tea,20,Cash\n2026-12-16,Bus,30,Visa');
    expect(rows[0].entry?.customValues).toEqual({ f1: 'Cash' });
    expect(rows[1]).toMatchObject({ line: 3, error: '"Visa" is not an option of Pay by' });
    expect(rows[1].entry).toBeUndefined();
  });

  it('looks for duplicates in the whole sheet, not only in the entries on screen', () => {
    const screen = readFileSync(join(__dirname, '../src/ui/DailyExpenseSheet.tsx'), 'utf8');
    expect(screen).toContain('previewDailyExpenseCsv(text, sheet.currency, sheetEntries,');
  });
});

it('says a long place is too long', () => {
  const entry = { id: 'e1', sheetId: 's1', date: '2026-12-16', amountMinor: 100, currency: 'BDT', category: 'x'.repeat(81), note: '', customValues: {} };
  expect(validateDailyExpenseEntry(entry)).toEqual({ ok: false, error: 'Place / category is too long' });
});
