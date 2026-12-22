import { computeGroupedMonthSheet, getPreviousMonthKey } from '../src/domain/cycle';
import { addDays } from '../src/domain/dates';
import { sampleData, withSampleData, withoutSampleData } from '../src/domain/sample';
import { daysRemainingInTrash } from '../src/domain/trash';
import { EXPENSE_CATEGORIES, TASK_CATEGORIES, emptyData, type AppData } from '../src/domain/types';
import { validateAppData } from '../src/domain/validation';

const billStates = (d: AppData, monthKey: string, today: string) => computeGroupedMonthSheet(
  monthKey, 'default_user', d.cycleBills!, d.cycleGroups!, d.cyclePayments!, d.cycleMonths ?? [], today, d.cycleBillOverrides!,
).groups.flatMap((group) => group.billStates);

// Every day of a leap year, and the turn of the year.
const loadDays: string[] = [];
for (let day = '2027-12-28'; day <= '2029-01-03'; day = addDays(day, 1)) loadDays.push(day);

describe('sample data on any load day', () => {
  it('dates spending up to the load day and open due dates from it on', () => {
    for (const today of loadDays) {
      const d = sampleData(today);
      const spent = [
        ...d.expenses.map((x) => x.date), ...d.walletEntries.map((x) => x.date), ...d.walletTransfers.map((x) => x.date),
        ...d.messMeals.map((x) => x.date), ...d.messExpenses.map((x) => x.date), ...d.dailyExpenseEntries.map((x) => x.date),
        ...d.cyclePayments!.map((x) => x.paidAt.slice(0, 10)), ...d.cycleIncomes!.map((x) => x.receivedAt),
      ];
      const due = [...d.tasks.map((x) => x.dueDate), ...d.debts.map((x) => x.dueDate)].filter((x): x is string => x !== null);
      expect({ today, late: spent.filter((x) => x > today), early: due.filter((x) => x < today) }).toEqual({ today, late: [], early: [] });
    }
  });

  it('has no overdue bill this month, and last month is fully paid', () => {
    for (const today of loadDays) {
      const d = sampleData(today);
      const month = today.slice(0, 7);
      const now = billStates(d, month, today);
      expect({ today, overdue: now.filter((x) => x.status === 'overdue' || x.computedDueDate < today).map((x) => x.bill.name) }).toEqual({ today, overdue: [] });
      expect(now.every((x) => x.carryInMinor === 0)).toBe(true);
      const last = billStates(d, getPreviousMonthKey(month), today);
      expect(last).toHaveLength(7);
      expect({ today, open: last.filter((x) => x.status !== 'paid' || x.remainingMinor !== 0).map((x) => x.bill.name) }).toEqual({ today, open: [] });
      expect(d.cycleMonths ?? []).toEqual([]);
    }
  });

  it('is valid, and leaves nothing behind when removed', () => {
    for (const today of ['2026-12-31', '2027-01-01', '2027-02-28', '2028-02-29', '2027-03-01', '2027-04-30', '2027-07-31']) {
      const loaded = withSampleData(emptyData(), sampleData(today));
      expect(validateAppData(loaded)).toMatchObject({ ok: true });
      const left = Object.entries(withoutSampleData(loaded)).filter(([, v]) => Array.isArray(v) && v.length > 0).map(([k]) => k);
      expect(left).toEqual([]);
    }
  });
});

describe('sample items in Trash', () => {
  const today = '2026-12-21';
  const load = (own: AppData) => withSampleData(own, sampleData(today));

  it('come in with the sample, next to what the user deleted', () => {
    const own = { ...emptyData(), trash: [{ ...sampleData(today).trash[0], id: 'trash_1', originalId: 'task_1' }] };
    expect(load(own).trash.map((x) => x.originalId)).toEqual(['task_1', 'sample_t_deleted', 'sample_e_deleted']);
  });

  it('were deleted before the load day began anywhere, so Trash never shows more than 30 days', () => {
    const dayStart = new Date(`${today}T00:00:00+14:00`);
    for (const item of sampleData(today).trash) {
      expect(new Date(item.deletedAt) < dayStart).toBe(true);
      expect([29, 30]).toContain(daysRemainingInTrash(item.deletedAt, dayStart));
    }
  });

  it('are not added again when already in Trash or restored and kept', () => {
    expect(load(load(emptyData())).trash).toHaveLength(2);
    const kept = { ...sampleData(today).tasks[0], id: 'sample_t_deleted', sample: false };
    expect(load({ ...emptyData(), tasks: [kept] }).trash.map((x) => x.originalId)).toEqual(['sample_e_deleted']);
  });
});

describe('sample data shows every feature', () => {
  const today = '2026-12-21';
  const d = sampleData(today);

  it('holds nothing the screens cannot make or show', () => {
    expect(d.dailyExpenseFields.some((x) => x.required)).toBe(false);
    expect(d.cycleIncomes!.every((x) => x.isReceived)).toBe(true);
    expect(d.cyclePayments!.some((x) => x.walletId)).toBe(false);
  });

  it('has every category, and records from Quick command', () => {
    expect(new Set(d.tasks.map((x) => x.category))).toEqual(new Set(TASK_CATEGORIES));
    expect(new Set(d.expenses.map((x) => x.category))).toEqual(new Set(EXPENSE_CATEGORIES));
    expect(d.tasks.some((x) => x.originalText)).toBe(true);
    expect(d.expenses.some((x) => x.originalText)).toBe(true);
  });

  it('has tasks with a time, notes, no date and each repeat', () => {
    expect(new Set(d.tasks.map((x) => x.recurrence))).toEqual(new Set(['none', 'daily', 'weekly', 'monthly']));
    expect(d.tasks.some((x) => x.dueTime)).toBe(true);
    expect(d.tasks.some((x) => x.notes)).toBe(true);
    expect(d.tasks.some((x) => x.dueDate === null)).toBe(true);
  });

  it('has a paused, a skipped, a variable, an installment and a part paid bill', () => {
    const states = billStates(d, '2026-12', today);
    const status = (id: string) => states.find((x) => x.bill.id === id)!.status;
    expect(status('sample_cbill7')).toBe('paused');
    expect(status('sample_cbill8')).toBe('skipped');
    expect(states.some((x) => x.bill.isVariable)).toBe(true);
    expect(states.some((x) => x.bill.installmentCount)).toBe(true);
    expect(states.find((x) => x.bill.id === 'sample_cbill1')).toMatchObject({ totalPaidMinor: 50000, remainingMinor: 110000 });
  });

  it('has a full goal, a settled debt, a meal split and two things in Trash', () => {
    expect(d.goals.some((x) => x.savedMinor === x.targetMinor)).toBe(true);
    expect(d.debts.some((x) => x.paidMinor === x.amountMinor)).toBe(true);
    const byMeals = d.messExpenses.find((x) => x.allocationMode === 'meals')!;
    expect(byMeals.allocations.reduce((sum, x) => sum + x.amountMinor, 0)).toBe(byMeals.amountMinor);
    expect(d.trash.map((x) => x.itemType).sort()).toEqual(['expense', 'task']);
  });
});
