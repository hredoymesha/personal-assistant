import { readFileSync } from 'fs';
import { join } from 'path';
import { debtsOldestFirst, openDebtsFirst, searchDebts } from '../src/domain/debts';
import { dayRows, expenseDays } from '../src/domain/expenseSheet';
import { MAX_ROWS, PAGE_SIZE, pageOf, partStart, rowsOf } from '../src/domain/paging';
import type { DailyExpenseEntry, Debt } from '../src/domain/types';

const source = (file: string) => readFileSync(join(__dirname, '../src', file), 'utf8');
const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${i + 1}` }));
const ids = (list: { id: string }[]) => list.map((x) => x.id);

describe('parts of a long list', () => {
  it('never draws more than one part, however often Show more is pressed', () => {
    const list = rows(7000);
    for (let opened = PAGE_SIZE; opened <= 7000; opened += PAGE_SIZE) {
      const drawn = rowsOf(list, opened);
      expect(drawn.length).toBeGreaterThan(0);
      expect(drawn.length).toBeLessThanOrEqual(MAX_ROWS);
      expect(drawn[drawn.length - 1].id).toBe(`r${opened}`);
    }
  });

  it('leaves no row out between two parts', () => {
    const list = rows(1000);
    const seen = new Set<string>();
    for (let opened = PAGE_SIZE; opened <= 1000; opened += PAGE_SIZE) ids(rowsOf(list, opened)).forEach((id) => seen.add(id));
    expect(seen.size).toBe(1000);
  });

  it('starts a new part after the last row of the one before', () => {
    expect(partStart(0)).toBe(0);
    expect(partStart(MAX_ROWS)).toBe(0);
    expect(partStart(MAX_ROWS + 1)).toBe(MAX_ROWS);
    expect(partStart(MAX_ROWS * 2)).toBe(MAX_ROWS);
    expect(partStart(MAX_ROWS * 2 + 50)).toBe(MAX_ROWS * 2);
  });

  it('says which rows are on the screen once the first ones are gone', () => {
    const list = rows(MAX_ROWS + 120);
    expect(pageOf(list, MAX_ROWS, 'task').caption).toBe(`Showing ${MAX_ROWS} of ${MAX_ROWS + 120} tasks`);
    expect(pageOf(list, MAX_ROWS + 50, 'task').caption).toBe(`Showing ${MAX_ROWS + 1} to ${MAX_ROWS + 50} of ${MAX_ROWS + 120} tasks`);
    expect(pageOf(list, MAX_ROWS + 150, 'task').caption).toBe(`Showing ${MAX_ROWS + 1} to ${MAX_ROWS + 120} of ${MAX_ROWS + 120} tasks`);
  });

  it('keeps the row being edited, before or after the part, and only once', () => {
    const list = rows(900);
    expect(ids(rowsOf(list, 50, ['r51']))).toEqual([...ids(list.slice(0, 50)), 'r51']);
    expect(ids(rowsOf(list, MAX_ROWS + 50, ['r3']))).toEqual(['r3', ...ids(list.slice(MAX_ROWS, MAX_ROWS + 50))]);
    expect(ids(rowsOf(list, 50, ['r7', null, 'gone']))).toEqual(ids(list.slice(0, 50)));
    expect(rowsOf(list, 50, ['r700'])).toHaveLength(51);
  });

  it('goes back a part when the last rows of a list are deleted', () => {
    const page = pageOf(rows(MAX_ROWS), MAX_ROWS + 50, 'task');
    expect(rowsOf(rows(MAX_ROWS), page.visible.length)).toHaveLength(MAX_ROWS);
  });
});

describe('order and search of debts', () => {
  const debt = (id: string, person: string, paidMinor: number, createdAt: string | null): Debt =>
    ({ id, person, direction: 'i_owe', amountMinor: 1000, paidMinor, currency: 'BDT', dueDate: null, createdAt, sample: false });
  const list = [
    debt('new', 'Karim Uddin', 0, '2026-03-01T00:00:00.000Z'), debt('settled', 'Rahim', 1000, '2026-01-01T00:00:00.000Z'),
    debt('old', 'রহিম মিয়া', 0, '2026-02-01T00:00:00.000Z'), debt('settled2', 'KARIM', 1000, '2026-02-02T00:00:00.000Z'), debt('undated', 'Shop 12', 400, null),
  ];

  it('puts the open ones first and the settled ones after them, oldest first in both', () => {
    expect(ids(openDebtsFirst(list))).toEqual(['undated', 'old', 'new', 'settled', 'settled2']);
    expect(ids(debtsOldestFirst(list))).toEqual(['undated', 'settled', 'old', 'settled2', 'new']);
    expect(ids(list)).toEqual(['new', 'settled', 'old', 'settled2', 'undated']);
  });

  it('finds a name in any case, in Bangla, by several words and with Bangla digits', () => {
    expect(ids(searchDebts(list, 'karim'))).toEqual(['new', 'settled2']);
    expect(ids(searchDebts(list, ' uddin  KARIM '))).toEqual(['new']);
    expect(ids(searchDebts(list, 'রহিম'))).toEqual(['old']);
    expect(ids(searchDebts(list, 'মিয়া'.normalize('NFD')))).toEqual(['old']);
    expect(ids(searchDebts(list, '১২'))).toEqual(['undated']);
    expect(searchDebts(list, 'nobody')).toEqual([]);
    expect(searchDebts(list, '  ')).toEqual(list);
  });
});

describe('Daily sheet days in a part', () => {
  const entry = (id: string, date: string, amountMinor: number) => ({ id, date, amountMinor, currency: 'BDT' }) as DailyExpenseEntry;
  const sorted = [entry('a', '2026-12-03', 100), entry('b', '2026-12-03', 200), entry('c', '2026-12-02', 300), entry('d', '2026-12-02', 400), entry('e', '2026-12-01', 500)];
  const view = (count: number, drawn: DailyExpenseEntry[]) => dayRows(expenseDays(sorted, count), drawn).map((day) => [day.date, ids(day.entries).join(), day.totals]);

  it('is the same as before while nothing was let go', () => {
    expect(dayRows(expenseDays(sorted, 5), sorted)).toEqual(expenseDays(sorted, 5));
    expect(dayRows(expenseDays(sorted, 3), sorted.slice(0, 3))).toEqual(expenseDays(sorted, 3));
  });

  it('gives the total of the whole day when the part starts in the middle of it', () => {
    expect(view(5, sorted.slice(3))).toEqual([['2026-12-02', 'd', [['BDT', 700]]], ['2026-12-01', 'e', [['BDT', 500]]]]);
  });

  it('shows no total under an entry that is kept only because it is being edited', () => {
    expect(view(5, [sorted[0], sorted[4]])).toEqual([['2026-12-03', 'a', null], ['2026-12-01', 'e', [['BDT', 500]]]]);
    expect(view(2, [sorted[0], sorted[1], sorted[4]])).toEqual([['2026-12-03', 'a,b', [['BDT', 300]]], ['2026-12-01', 'e', null]]);
  });
});

describe('every long list on the screens', () => {
  it('is drawn in parts', () => {
    const lists: [string, number][] = [['app/money.tsx', 3], ['app/tasks.tsx', 1], ['app/settings.tsx', 1], ['ui/Mess.tsx', 2], ['ui/DailyExpenseSheet.tsx', 1], ['ui/ContactsSync.tsx', 1]];
    for (const [file, count] of lists) {
      expect([file, source(file).split('<ListPart').length - 1]).toEqual([file, count]);
    }
    expect(source('app/money.tsx')).not.toMatch(/(debtsOldestFirst|goalsOldestFirst)\(data\.\w+\)\.map/);
  });

  it('takes no tap on the new rows until a double tap on Show more is over', () => {
    const components = source('ui/components.tsx');
    expect(components).toContain('const justOpened = opened > settled || start !== partStart(settled);');
    expect(components).toContain('justOpened && s.noTaps');
    expect(components).toContain('justOpened ? DOUBLE_TAP_MS : 0');
  });

  it('shows five goals on Home and counts the rest', () => {
    expect(source('app/index.tsx')).toContain('data.goals.slice(0, GOALS_SHOWN)');
    expect(source('app/index.tsx')).toContain('more in Money');
  });
});
