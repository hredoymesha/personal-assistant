import { readFileSync } from 'fs';
import { join } from 'path';
import { firstPage, limitFor, PAGE_SIZE, pageOf, showMore, withKey } from '../src/domain/paging';
import { countOf } from '../src/domain/plural';
import { expenseDays, newestDayFirst } from '../src/domain/expenseSheet';
import type { DailyExpenseEntry } from '../src/domain/types';

const items = (n: number) => Array.from({ length: n }, (_, i) => i);

describe('list paging', () => {
  it('handles an empty list', () => {
    expect(pageOf([], PAGE_SIZE, 'task')).toEqual({ visible: [], total: 0, hidden: 0, nextCount: 0, caption: null });
  });

  it('shows exactly 50 without a Show more or a caption', () => {
    const page = pageOf(items(50), PAGE_SIZE, 'expense');
    expect(page.visible).toHaveLength(50);
    expect(page.hidden).toBe(0);
    expect(page.caption).toBeNull();
  });

  it('keeps the 51st item behind Show more, in order', () => {
    const page = pageOf(items(51), PAGE_SIZE, 'expense');
    expect(page.visible).toEqual(items(50));
    expect(page.hidden).toBe(1);
    expect(page.nextCount).toBe(1);
    expect(page.caption).toBe('Showing 50 of 51 expenses');

    const more = pageOf(items(51), limitFor(showMore(firstPage(''), ''), ''), 'expense');
    expect(more.visible).toEqual(items(51));
    expect(more.hidden).toBe(0);
    expect(more.caption).toBe('Showing all 51 expenses');
  });

  it('opens 50 more at a time', () => {
    let paging = firstPage('');
    paging = showMore(paging, '');
    const page = pageOf(items(312), limitFor(paging, ''), 'task');
    expect(page.visible).toHaveLength(100);
    expect(page.nextCount).toBe(50);
    expect(page.caption).toBe('Showing 100 of 312 tasks');
  });

  it('goes back to the first page when the filter changes, and keeps its place otherwise', () => {
    const opened = showMore(showMore(firstPage(''), ''), '');
    expect(limitFor(opened, '')).toBe(150);
    expect(limitFor(opened, 'rent')).toBe(PAGE_SIZE);
    expect(limitFor(showMore(opened, 'rent'), 'rent')).toBe(100);
  });

  it('does not reopen an earlier page when the search is cleared again', () => {
    const opened = showMore(firstPage(''), '');
    expect(withKey(opened, '')).toBe(opened);
    const searched = withKey(opened, 'rent');
    expect(limitFor(withKey(searched, ''), '')).toBe(PAGE_SIZE);
  });

  it('stays on the same page after a delete, and the next item moves up', () => {
    const limit = limitFor(showMore(firstPage(''), ''), '');
    const before = items(120);
    const after = before.filter((n) => n !== 75);
    const page = pageOf(after, limit, 'task');
    expect(page.visible).toHaveLength(100);
    expect(page.visible[99]).toBe(100);
    expect(page.caption).toBe('Showing 100 of 119 tasks');
  });

  it('uses the plural it is given', () => {
    expect(pageOf(items(51), PAGE_SIZE, 'entry', 'entries').caption).toBe('Showing 50 of 51 entries');
    expect(pageOf(items(51), 100, 'task').caption).toBe('Showing all 51 tasks');
  });
});

describe('Daily sheet days on a page', () => {
  const entry = (id: string, date: string, amountMinor: number, currency = 'BDT') => ({ id, date, amountMinor, currency }) as DailyExpenseEntry;
  const sorted = newestDayFirst([
    entry('a', '2026-12-01', 100), entry('b', '2026-12-03', 200), entry('c', '2026-12-01', 300, 'USD'), entry('d', '2026-12-03', 400), entry('e', '2026-12-01', 500),
  ]);

  it('puts the newest day first and keeps the order inside a day', () => {
    expect(sorted.map((x) => x.id)).toEqual(['b', 'd', 'a', 'c', 'e']);
    expect(expenseDays(sorted, 5).map((day) => [day.date, day.entries.map((x) => x.id), day.totals])).toEqual([
      ['2026-12-03', ['b', 'd'], [['BDT', 600]]],
      ['2026-12-01', ['a', 'c', 'e'], [['BDT', 600], ['USD', 300]]],
    ]);
  });

  it('leaves out the total of a day that goes on after the page', () => {
    expect(expenseDays(sorted, 4).map((day) => day.totals)).toEqual([[['BDT', 600]], null]);
    expect(expenseDays(sorted, 2).map((day) => day.totals)).toEqual([[['BDT', 600]]]);
    expect(expenseDays(sorted, 1).map((day) => day.totals)).toEqual([null]);
  });

  it('handles no entries', () => {
    expect(expenseDays([], 0)).toEqual([]);
  });

  it('opens the sheet 50 entries at a time but totals and exports all of them', () => {
    const screen = readFileSync(join(__dirname, '../src/ui/DailyExpenseSheet.tsx'), 'utf8');
    expect(screen).toContain('expenseDays(sorted, page.visible.length)');
    expect(screen).toContain('for (const entry of entries) totals.set(');
    expect(screen).toContain('dailyExpenseEntriesToCsv(entries, fields, receipts)');
    expect(screen).toContain('exportDailyExpenseXlsx(name, sheet, entries,');
    expect(screen).toContain('exportDailyExpensePdf(name, sheet, entries,');
    expect(screen).toContain("countOf(page.nextCount, 'more entry', 'more entries')");
  });
});

describe('Show more button names for screen readers', () => {
  it('says "1 more expense" and "2 more tasks", not "1 more expenses"', () => {
    expect(readFileSync(join(__dirname, '../src/app/money.tsx'), 'utf8')).toContain("countOf(page.nextCount, 'more expense')");
    expect(readFileSync(join(__dirname, '../src/app/tasks.tsx'), 'utf8')).toContain("countOf(page.nextCount, 'more task')");
    expect(countOf(1, 'more expense')).toBe('1 more expense');
    expect(countOf(2, 'more task')).toBe('2 more tasks');
  });
});
