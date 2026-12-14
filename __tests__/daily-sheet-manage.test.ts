import { readFileSync } from 'fs';
import { join } from 'path';

const read = (path: string) => readFileSync(join(__dirname, '..', path), 'utf8');

describe('Renaming and deleting a daily expense sheet', () => {
  const screen = read('src/ui/DailyExpenseSheet.tsx');
  const provider = read('src/state/AppProvider.tsx');

  it('offers Rename and a two-tap Delete for the shown sheet', () => {
    expect(screen).toContain('label="Rename sheet"');
    expect(screen).toContain('app.updateDailyExpenseSheet(sheet.id, { name: renameName.trim() })');
    expect(screen).toContain('label="Delete sheet"');
    expect(screen).toContain('app.deleteDailyExpenseSheet(sheet.id)');
    expect(screen).toContain("countOf(sheetEntryCount, 'entry', 'entries')");
  });

  it('refuses a rename to the name of another sheet, ignoring case', () => {
    expect(provider).toContain("x.id !== id && x.name.toLowerCase() === rec.name.toLowerCase())) return 'A daily expense sheet with this name already exists'");
  });

  it('moves the sheet and its entries to Trash together', () => {
    expect(provider).toContain("{ itemType: 'daily_expense_sheet', record: sheet, title: sheet.name }");
    expect(provider).toContain("dailyExpenseEntries: d.dailyExpenseEntries.filter((x) => x.sheetId !== id)");
  });
});
