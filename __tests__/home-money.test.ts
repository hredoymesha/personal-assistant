import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { computeMonthSummary } from '../src/domain/cycle';
import { sampleData } from '../src/domain/sample';
import { monthTotals, trackedExpensesForTotals } from '../src/domain/summaries';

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
});
