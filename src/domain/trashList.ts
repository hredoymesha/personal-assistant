import { deletedWithSheet } from './dailySheetTrash';
import type { DailyExpenseEntry, TrashRecord } from './types';

export type TrashRow = { item: TrashRecord; entryCount: number };

/** Last deleted first. Entries that a Restore of their sheet brings back are counted on the sheet's row, not listed. */
export function trashRows(trash: readonly TrashRecord[]): TrashRow[] {
  const rows: TrashRow[] = trash.map((item) => ({ item, entryCount: 0 }));
  const sheets = new Map<string, TrashRow[]>();
  for (const row of rows) {
    const { itemType, originalId } = row.item;
    if (itemType === 'daily_expense_sheet') sheets.set(originalId, [...(sheets.get(originalId) ?? []), row]);
  }
  return rows.filter(({ item }) => {
    if (item.itemType !== 'daily_expense') return true;
    const sheet = sheets.get((item.data as DailyExpenseEntry).sheetId)?.find((row) => deletedWithSheet(row.item, item));
    if (sheet) sheet.entryCount++;
    return !sheet;
  }).sort((a, b) => (a.item.deletedAt < b.item.deletedAt ? 1 : a.item.deletedAt > b.item.deletedAt ? -1 : 0));
}

/** An entry can't come back without its sheet, so the entries deleted with a sheet go with it. */
export function withoutTrashItem(trash: readonly TrashRecord[], id: string): TrashRecord[] {
  const gone = trash.find((item) => item.id === id);
  const sheet = gone?.itemType === 'daily_expense_sheet' ? gone : null;
  return trash.filter((item) => item.id !== id && !(sheet && deletedWithSheet(sheet, item)));
}
