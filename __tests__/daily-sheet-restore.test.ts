import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { dailySheetRestoreMessage, nextFreeSheetName, restoreDailySheet } from '../src/domain/dailySheetTrash';
import { withoutOrphanReceipts } from '../src/domain/receiptOwners';
import { createTrashRecord } from '../src/domain/trash';
import { emptyData } from '../src/domain/types';
import type { AppData, DailyExpenseEntry, DailyExpenseSheet } from '../src/domain/types';
import { validateAppData } from '../src/domain/validation';

const sheet = (id: string, name: string): DailyExpenseSheet => ({ id, name, currency: 'BDT', fieldIds: [], createdAt: '2026-12-01T00:00:00.000Z' });
const entry = (id: string, sheetId: string): DailyExpenseEntry => ({
  id, sheetId, date: '2026-12-10', amountMinor: 15000, currency: 'BDT', category: 'Medicine', note: '', customValues: {},
});
const T = '2026-12-14T08:00:00.000Z';
const later = (ms: number) => new Date(Date.parse(T) + ms).toISOString();

function deletedSheet(extra: Partial<AppData> = {}): AppData {
  const s = sheet('s1', 'Office travel');
  return {
    ...emptyData(),
    trash: [
      createTrashRecord('daily_expense', entry('e0', 's1'), 'e0', 'Medicine', '2026-12-10', later(-60_000)),
      createTrashRecord('daily_expense_sheet', s, 's1', s.name, undefined, T),
      createTrashRecord('daily_expense', entry('e1', 's1'), 'e1', 'Medicine', '2026-12-10', T),
      createTrashRecord('daily_expense', entry('e2', 's1'), 'e2', 'Medicine', '2026-12-10', later(3)),
      createTrashRecord('daily_expense', entry('x1', 'other'), 'x1', 'Medicine', '2026-12-10', T),
    ],
    ...extra,
  };
}
const sheetItem = (d: AppData) => d.trash.find((t) => t.itemType === 'daily_expense_sheet')!;

describe('Restoring a daily sheet from Trash', () => {
  it('brings back the entries deleted with it, also from older Trash stamped a few ms apart', () => {
    const d = deletedSheet();
    const r = restoreDailySheet(d, sheetItem(d));
    expect(r.data.dailyExpenseSheets.map((s) => s.name)).toEqual(['Office travel']);
    expect(r.data.dailyExpenseEntries.map((e) => e.id)).toEqual(['e1', 'e2']);
    expect(r.entryCount).toBe(2);
    expect(r.renamed).toBe(false);
    expect(validateAppData(r.data).ok).toBe(true);
  });

  it('leaves entries deleted on their own earlier, and other sheets\' entries, in Trash', () => {
    const d = deletedSheet();
    const r = restoreDailySheet(d, sheetItem(d));
    expect(r.data.trash.map((t) => t.originalId).sort()).toEqual(['e0', 'x1']);
  });

  it('gives the sheet a free name when another sheet already uses its name', () => {
    const d = deletedSheet({ dailyExpenseSheets: [sheet('s2', 'OFFICE TRAVEL'), sheet('s3', 'Office travel (2)')] });
    const r = restoreDailySheet(d, sheetItem(d));
    expect(r.name).toBe('Office travel (3)');
    expect(r.renamed).toBe(true);
    expect(r.data.dailyExpenseSheets.find((s) => s.id === 's1')?.name).toBe('Office travel (3)');
    expect(dailySheetRestoreMessage(r)).toBe('Sheet and 2 entries restored as "Office travel (3)" because that name was taken');
  });

  it('keeps a free name exactly as it was, spaces included', () => {
    expect(nextFreeSheetName([sheet('a', 'Office travel')], 'Office  travel')).toBe('Office  travel');
  });

  it('keeps a long name within the saved-name limit', () => {
    const long = 'N'.repeat(100);
    const name = nextFreeSheetName([sheet('a', long)], long);
    expect(name.endsWith(' (2)')).toBe(true);
    expect(name.length).toBeLessThanOrEqual(100);
  });

  it('does nothing when the sheet is already back, and skips entries that are already live', () => {
    const d = deletedSheet();
    expect(restoreDailySheet({ ...d, dailyExpenseSheets: [sheet('s1', 'Office travel')] }, sheetItem(d)).data.trash).toHaveLength(5);
    const r = restoreDailySheet({ ...d, dailyExpenseEntries: [entry('e1', 's1')] }, sheetItem(d));
    expect(r.data.dailyExpenseEntries.map((e) => e.id)).toEqual(['e1', 'e2']);
    expect(r.entryCount).toBe(1);
  });

  it('keeps the receipts of the entries it brings back', () => {
    const d = deletedSheet({
      receiptAttachments: [{
        id: 'r1', recordType: 'daily_expense', recordId: 'e1', fileName: 'r.jpg', mimeType: 'image/jpeg', sizeBytes: 10, dataBase64: '', createdAt: T,
      }],
    });
    expect(withoutOrphanReceipts(d).receiptAttachments).toHaveLength(1);
    expect(withoutOrphanReceipts(restoreDailySheet(d, sheetItem(d)).data).receiptAttachments).toHaveLength(1);
  });

  it('words the message for a sheet with no entries', () => {
    expect(dailySheetRestoreMessage({ name: 'A', renamed: false, entryCount: 0 })).toBe('Sheet restored');
    expect(dailySheetRestoreMessage({ name: 'A', renamed: false, entryCount: 1 })).toBe('Sheet and 1 entry restored');
  });

  it('stamps a sheet and its entries with one delete time, and restores through the domain helper', () => {
    const provider = readFileSync(join(__dirname, '../src/state/AppProvider.tsx'), 'utf8');
    expect(provider).toContain('createTrashRecord(item.itemType, item.record, item.record.id, item.title, item.subtitle, deletedAt)');
    expect(provider).toContain("case 'daily_expense_sheet': return restoreDailySheet(d, item).data;");
    expect(provider).toContain('dailySheetRestoreMessage(restoreDailySheet(current, item))');
  });
});
