import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { computeMonthSummary } from '../src/domain/cycle';
import { sampleData } from '../src/domain/sample';
import { goalsOldestFirst, monthTotals, newestFirst, recentExpenses, trackedExpensesForTotals } from '../src/domain/summaries';

const homeSource = readFileSync(join(process.cwd(), 'src/app/index.tsx'), 'utf8');

describe('Home money numbers match the other screens', () => {
  const today = '2026-12-04';
  const data = sampleData(today);

  it('counts this month\'s bill changes, as Cycle does', () => {
    const args = [today.slice(0, 7), 'default_user', data.cycleBills ?? [], data.cyclePayments ?? [], data.cycleIncomes ?? [], data.cycleMonths ?? [], null, today] as const;
    const withChange = computeMonthSummary(...args, data.cycleBillOverrides ?? []);
    const without = computeMonthSummary(...args);
    expect(withChange.totalDueBillsMinor).not.toBe(without.totalDueBillsMinor);
    expect(homeSource).toMatch(/today as any,\s*data\.cycleBillOverrides \?\? \[\],/);
  });

  it('uses the same expenses as Money for "Spending this month"', () => {
    expect(homeSource).toContain('trackedExpensesForTotals(data).filter((e) => e.date.startsWith(today.slice(0, 7)))');
    expect(homeSource).not.toContain('recentExpenses(data.expenses)');
    const tracked = trackedExpensesForTotals(data);
    expect(tracked.length).toBeGreaterThanOrEqual(data.expenses.length);
    expect(monthTotals(tracked, today)).toEqual(monthTotals(tracked.filter((e) => e.date.startsWith('2026-12')), today));
  });

  it('shows the expense added last first when several share a day', () => {
    const base = data.expenses[0];
    const day = (id: string, date: string) => ({ ...base, id, date });
    const added = [day('a', today), day('b', '2026-12-03'), day('c', today), day('d', today)];
    expect(newestFirst(added).map((e) => e.id)).toEqual(['d', 'c', 'a', 'b']);
    expect(recentExpenses(added, 2).map((e) => e.id)).toEqual(['d', 'c']);
    expect(added.map((e) => e.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('keeps that order when an older expense comes back from Trash', () => {
    const base = data.expenses[0];
    const at = (ms: number) => ({ ...base, id: `exp_${ms.toString(36)}1abcde`, date: today });
    const first = at(Date.UTC(2026, 11, 4, 8)), second = at(Date.UTC(2026, 11, 4, 9)), third = at(Date.UTC(2026, 11, 4, 10));
    const mess = { ...at(Date.UTC(2026, 11, 4, 9, 30)), id: `mess_expense_${Date.UTC(2026, 11, 4, 9, 30).toString(36)}2abcde` };
    expect(newestFirst([second, third, mess, first]).map((e) => e.id)).toEqual([third.id, mess.id, second.id, first.id]);
  });
  it('puts a savings goal back in its place after a Trash restore', () => {
    const goal = (id: string) => ({ id, name: id, targetMinor: 100, savedMinor: 0, currency: 'BDT', sample: false });
    const older = goal(`goal_${Date.UTC(2026, 11, 1).toString(36)}1abcde`), newer = goal(`goal_${Date.UTC(2026, 11, 2).toString(36)}1abcde`);
    expect(goalsOldestFirst([goal('sample_g2'), newer, goal('sample_g1'), older]).map((g) => g.id)).toEqual(['sample_g2', 'sample_g1', older.id, newer.id]);
  });

  it('ignores a second tap on Add goal or Add savings while the first one is saving', () => {
    const source = readFileSync(join(process.cwd(), 'src/app/money.tsx'), 'utf8');
    expect(source).toMatch(/async function create\(\) \{\s*if \(creating\.current\) return;[\s\S]*?creating\.current = true;[\s\S]*?await addGoal\(/);
    expect(source).toMatch(/async function contribute\([^)]*\) \{\s*if \(contributing\.current\.has\(id\)\) return;[\s\S]*?contributing\.current\.add\(id\);[\s\S]*?await contributeToGoal\(/);
  });
});
