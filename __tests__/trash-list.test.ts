import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { restoreDailySheet } from '../src/domain/dailySheetTrash';
import { withoutOrphanReceipts } from '../src/domain/receiptOwners';
import { trashRows, withoutTrashItem } from '../src/domain/trashList';
import { createTrashRecord } from '../src/domain/trash';
import { emptyData, type TrashRecord } from '../src/domain/types';

const T = '2026-12-14T08:00:00.000Z';
const later = (ms: number) => new Date(Date.parse(T) + ms).toISOString();
const task = (id: string, at: string) => createTrashRecord('task', { id }, id, id, undefined, at);
const sheet = (id: string, at: string) => createTrashRecord('daily_expense_sheet', { id, name: id, currency: 'BDT', fieldIds: [], createdAt: T }, id, id, undefined, at);
const entry = (id: string, sheetId: string, at: string) => createTrashRecord('daily_expense', { id, sheetId }, id, 'Medicine', '2026-12-10', at);
const shown = (trash: TrashRecord[]) => trashRows(trash).map((row) => [row.item.originalId, row.entryCount]);

describe('Trash in Settings', () => {
  it('lists what was deleted last first', () => {
    expect(shown([task('a', T), task('b', later(5000)), task('c', later(2000))])).toEqual([['b', 0], ['c', 0], ['a', 0]]);
  });

  it('keeps the saved order for items deleted together', () => {
    expect(shown([task('old', T), task('group', later(5000)), task('member', later(5000))])).toEqual([['group', 0], ['member', 0], ['old', 0]]);
  });

  it('shows a deleted sheet as one row with the number of its entries', () => {
    const trash = [sheet('s1', T), entry('e1', 's1', T), entry('e2', 's1', later(3)), sheet('s2', T), entry('x1', 's2', T)];
    expect(shown(trash)).toEqual([['s1', 2], ['s2', 1]]);
  });

  it('still lists an entry deleted on its own before the sheet, or whose sheet is gone', () => {
    const trash = [entry('alone', 's1', later(-60_000)), sheet('s1', T), entry('e1', 's1', T), entry('lost', 'gone', T)];
    expect(shown(trash)).toEqual([['s1', 1], ['lost', 0], ['alone', 0]]);
  });

  it('hides exactly the entries that a Restore of the sheet brings back', () => {
    const trash = [entry('alone', 's1', later(-1001)), entry('close', 's1', later(-1000)), sheet('s1', T), entry('e1', 's1', later(1000)), entry('after', 's1', later(1001))];
    const back = restoreDailySheet({ ...emptyData(), trash }, trash[2]).data.dailyExpenseEntries.map((e) => e.id);
    const listed = trashRows(trash).map((row) => row.item.originalId);
    expect(back).toEqual(['close', 'e1']);
    expect(trash.map((item) => item.originalId).filter((id) => !listed.includes(id))).toEqual(back);
  });

  it('handles 7,000 entries of one sheet without comparing each with each', () => {
    const trash = [sheet('s1', T), ...Array.from({ length: 7000 }, (_, i) => entry(`e${i}`, 's1', T))];
    expect(shown(trash)).toEqual([['s1', 7000]]);
  });

  it('deletes a sheet for good together with the entries deleted with it', () => {
    const trash = [entry('alone', 's1', later(-60_000)), sheet('s1', T), entry('e1', 's1', T), sheet('s2', T), entry('x1', 's2', T), task('a', T)];
    const left = withoutTrashItem(trash, trash[1].id);
    expect(left.map((item) => item.originalId)).toEqual(['alone', 's2', 'x1', 'a']);
    expect(withoutTrashItem(trash, trash[2].id)).toHaveLength(5);
    expect(withoutTrashItem(trash, 'missing')).toEqual(trash);
  });

  it('drops the receipts of those entries and no others', () => {
    const receipt = (id: string, recordId: string) => ({ id, recordType: 'daily_expense' as const, recordId, fileName: 'a.png', mimeType: 'image/png', sizeBytes: 4, dataBase64: 'iVBORw==', createdAt: T });
    const trash = [sheet('s1', T), entry('e1', 's1', T), entry('lost', 'gone', T)];
    const d = { ...emptyData(), trash, receiptAttachments: [receipt('r1', 'e1'), receipt('r2', 'lost')] };
    expect(withoutOrphanReceipts({ ...d, trash: withoutTrashItem(trash, trash[0].id) }).receiptAttachments.map((r) => r.id)).toEqual(['r2']);
  });

  it('drops expired items when the data is opened, only when it could be read', () => {
    const provider = readFileSync(join(process.cwd(), 'src/state/AppProvider.tsx'), 'utf8');
    expect(provider).toContain("loaded.status === 'ok' ? { ...loaded, data: { ...loaded.data, trash: purgeExpiredTrash(loaded.data.trash) } } : loaded");
  });

  it('shows 50 at a time, with Empty Trash above them', () => {
    const settings = readFileSync(join(process.cwd(), 'src/app/settings.tsx'), 'utf8');
    expect(settings).toContain("pageOf(trashList, trashLimit, 'item')");
    expect(settings.indexOf('`Empty Trash (')).toBeLessThan(settings.indexOf('trashPage.visible.map'));
    expect(settings).toContain("countOf(daysRemainingInTrash(item.deletedAt), 'day')");
  });
});
