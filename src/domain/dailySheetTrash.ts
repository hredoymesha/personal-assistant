import { countOf } from './plural';
import type { AppData, DailyExpenseEntry, DailyExpenseSheet, TrashRecord } from './types';

// A deleted sheet and its entries share one deletedAt. Trash made before that stamped each
// record on its own, a few milliseconds apart, so a short window still pairs them.
const SAME_DELETE_MS = 1000;

export function nextFreeSheetName(sheets: DailyExpenseSheet[], name: string): string {
  const taken = new Set(sheets.map((s) => s.name.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  const base = name.trim().replace(/\s+/g, ' ');
  for (let n = 2; ; n++) {
    const suffix = ` (${n})`;
    const candidate = `${base.slice(0, 100 - suffix.length).trimEnd()}${suffix}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

function deletedWithSheet(sheetItem: TrashRecord, item: TrashRecord): boolean {
  if (item.itemType !== 'daily_expense') return false;
  const entry = item.data as Partial<DailyExpenseEntry> | null;
  if (entry?.sheetId !== sheetItem.originalId) return false;
  const gap = Math.abs(Date.parse(item.deletedAt) - Date.parse(sheetItem.deletedAt));
  return gap <= SAME_DELETE_MS;
}

export interface DailySheetRestore {
  data: AppData;
  name: string;
  renamed: boolean;
  entryCount: number;
}

// Entries the user deleted one by one before the sheet stay in Trash.
export function restoreDailySheet(d: AppData, item: TrashRecord): DailySheetRestore {
  const sheet = item.data as DailyExpenseSheet;
  if (d.dailyExpenseSheets.some((s) => s.id === item.originalId)) {
    return { data: d, name: sheet.name, renamed: false, entryCount: 0 };
  }
  const name = nextFreeSheetName(d.dailyExpenseSheets, sheet.name);
  const liveEntryIds = new Set(d.dailyExpenseEntries.map((e) => e.id));
  const entryItems = d.trash.filter((t) => deletedWithSheet(item, t));
  const entries = entryItems
    .map((t) => t.data as DailyExpenseEntry)
    .filter((e) => !liveEntryIds.has(e.id));
  const restoredTrashIds = new Set([item.id, ...entryItems.map((t) => t.id)]);
  return {
    data: {
      ...d,
      dailyExpenseSheets: [...d.dailyExpenseSheets, { ...sheet, name }],
      dailyExpenseEntries: [...d.dailyExpenseEntries, ...entries],
      trash: d.trash.filter((t) => !restoredTrashIds.has(t.id)),
    },
    name,
    renamed: name !== sheet.name,
    entryCount: entries.length,
  };
}

export function dailySheetRestoreMessage(r: Pick<DailySheetRestore, 'name' | 'renamed' | 'entryCount'>): string {
  const what = r.entryCount ? `Sheet and ${countOf(r.entryCount, 'entry', 'entries')} restored` : 'Sheet restored';
  return r.renamed ? `${what} as "${r.name}" because that name was taken` : what;
}
