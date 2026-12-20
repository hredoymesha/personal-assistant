import {
  computeBillStateWithCarry, computeGroupedMonthSheet, computeMonthSummary, filterBillStates, groupOfBill,
  type CycleBill, type CycleBillOverride, type CycleGroup, type CyclePayment,
} from '../src/domain/cycle';
import { keepMonthAmounts } from '../src/domain/cycleBillAmount';
import { emptyData, type AppData } from '../src/domain/types';
import { guardedUpdate, hasSafeTotals } from '../src/state/guard';

const USER = 'default_user';
const TODAY = '2026-12-21';

const bill = (over: Partial<CycleBill> = {}): CycleBill => ({
  id: 'rent', userId: USER, name: 'Rent', expectedAmountMinor: 500000, currency: 'BDT', dueDay: 5, payee: '',
  isVariable: false, isPaused: false, autopay: false, completedInstallments: 0, paidBy: 'self',
  createdAt: '2026-10-10T06:00:00.000Z', ...over,
});
const pay = (monthKey: string, amountMinor: number): CyclePayment => ({
  id: `pay-${monthKey}`, userId: USER, billId: 'rent', monthKey, amountMinor, currency: 'BDT',
  paidAt: `${monthKey}-04T06:00:00.000Z`, createdAt: `${monthKey}-04T06:00:00.000Z`,
});
const group = (id: string, name: string, sortOrder = 0): CycleGroup => ({ id, userId: USER, name, sortOrder, createdAt: '2026-10-01T06:00:00.000Z' });
const data = (over: Partial<AppData>): AppData => ({ ...emptyData(), ...over });

function raise(d: AppData, from: string, amount: number): AppData {
  const before = d.cycleBills![0];
  return { ...d, cycleBills: [{ ...before, expectedAmountMinor: amount }], cycleBillOverrides: keepMonthAmounts(d, before, from) };
}
const state = (d: AppData, monthKey: string) => computeBillStateWithCarry(d.cycleBills![0], monthKey, d.cyclePayments ?? [], TODAY, d.cycleBillOverrides);

describe('a new bill amount', () => {
  const paidUp = data({ cycleBills: [bill()], cyclePayments: [pay('2026-10', 500000), pay('2026-11', 500000)] });

  it('leaves paid months paid and starts in the month it was edited in', () => {
    const d = raise(paidUp, '2026-12', 600000);
    expect(state(d, '2026-10')).toMatchObject({ status: 'paid', totalDueMinor: 500000 });
    expect(state(d, '2026-11')).toMatchObject({ status: 'paid', remainingMinor: 0 });
    expect(state(d, '2026-12')).toMatchObject({ expectedAmountMinor: 600000, carryInMinor: 0, totalDueMinor: 600000 });
    expect(state(d, '2027-01').expectedAmountMinor).toBe(600000);
  });

  it('keeps what an unpaid earlier month owed', () => {
    const d = raise(data({ cycleBills: [bill()], cyclePayments: [pay('2026-10', 200000)] }), '2026-12', 400000);
    expect(state(d, '2026-10').remainingMinor).toBe(300000);
    expect(state(d, '2026-12')).toMatchObject({ carryInMinor: 800000, totalDueMinor: 1200000 });
  });

  it('does not reopen the current month when it is already paid, or a month paid ahead', () => {
    const d = raise({ ...paidUp, cyclePayments: [...paidUp.cyclePayments!, pay('2026-12', 500000), pay('2027-02', 1000000)] }, '2026-12', 600000);
    expect(state(d, '2026-12')).toMatchObject({ status: 'paid', totalDueMinor: 500000 });
    expect(state(d, '2027-01').expectedAmountMinor).toBe(600000);
    expect(state(d, '2027-02').expectedAmountMinor).toBe(500000);
  });

  it('changes a month that is only partly paid', () => {
    const d = raise({ ...paidUp, cyclePayments: [...paidUp.cyclePayments!, pay('2026-12', 100000)] }, '2026-12', 600000);
    expect(state(d, '2026-12')).toMatchObject({ expectedAmountMinor: 600000, remainingMinor: 500000 });
  });

  it('cannot reach a closed month, before or after the edited one', () => {
    const closed = (monthKey: string) => ({ id: monthKey, userId: USER, monthKey, isClosed: true });
    const d = raise({ ...paidUp, cycleMonths: [closed('2026-11'), closed('2027-01')] }, '2026-12', 600000);
    expect(state(d, '2026-11').totalDueMinor).toBe(500000);
    expect(state(d, '2027-01').expectedAmountMinor).toBe(500000);
    expect(state(d, '2027-02').expectedAmountMinor).toBe(600000);
  });

  it('keeps a month the user already changed, with its group', () => {
    const own: CycleBillOverride[] = [
      { id: 'o1', userId: USER, billId: 'rent', monthKey: '2026-10', expectedAmountMinor: 450000, createdAt: '' },
      { id: 'o2', userId: USER, billId: 'rent', monthKey: '2026-11', groupId: 'g2', group: 'Office', createdAt: '' },
    ];
    const result = keepMonthAmounts({ ...paidUp, cycleBillOverrides: own }, bill(), '2026-12');
    expect(result.find((o) => o.id === 'o1')!.expectedAmountMinor).toBe(450000);
    expect(result.find((o) => o.id === 'o2')).toMatchObject({ groupId: 'g2', expectedAmountMinor: 500000 });
    expect(result).toHaveLength(2);
  });

  it('keeps each price through a second rise', () => {
    const once = raise(paidUp, '2026-12', 600000);
    const twice = raise(once, '2027-02', 700000);
    expect(['2026-11', '2026-12', '2027-01', '2027-02'].map((key) => state(twice, key).expectedAmountMinor)).toEqual([500000, 600000, 600000, 700000]);
  });

  it('adds nothing for a bill made this month', () => {
    const fresh = data({ cycleBills: [bill({ createdAt: '2026-12-10T06:00:00.000Z' })] });
    expect(keepMonthAmounts(fresh, fresh.cycleBills![0], '2026-12')).toEqual([]);
  });

  it('marks what it keeps for a sample bill as sample, so Remove sample data still works', () => {
    const d = data({ cycleBills: [bill({ sample: true })], cyclePayments: [pay('2026-12', 500000)] });
    const kept = keepMonthAmounts(d, d.cycleBills![0], '2026-12');
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.every((o) => o.sample)).toBe(true);
    expect(keepMonthAmounts(data({ cycleBills: [bill()] }), bill(), '2026-12').some((o) => 'sample' in o)).toBe(false);
  });
});

describe('the group a bill is listed under', () => {
  const groups = [group('g1', 'Home'), group('g2', 'Office', 1)];
  const sheet = (bills: CycleBill[], list = groups, overrides: CycleBillOverride[] = [], month = '2026-12') =>
    computeGroupedMonthSheet(month, USER, bills, list, [], [], TODAY, overrides);
  const listed = (s: ReturnType<typeof sheet>) => s.groups.filter((g) => g.billStates.length).map((g) => [g.groupId, g.billStates.map((x) => x.bill.id)]);

  it('moves for one month with "Category for this month"', () => {
    const own: CycleBillOverride[] = [{ id: 'o', userId: USER, billId: 'rent', monthKey: '2026-12', groupId: 'g2', group: 'Office', createdAt: '' }];
    const bills = [bill({ groupId: 'g1', group: 'Home' })];
    expect(listed(sheet(bills, groups, own))).toEqual([['g2', ['rent']]]);
    expect(listed(sheet(bills, groups, own, '2027-01'))).toEqual([['g1', ['rent']]]);
    expect(listed(sheet(bills, groups, [{ ...own[0], groupId: null, group: null }]))).toEqual([[null, ['rent']]]);
  });

  // A bill restored from Trash after its group was deleted and made again was on no list at all.
  it('finds a group of the same name when the old one is gone', () => {
    const bills = [bill({ groupId: 'deleted', group: 'Home' }), bill({ id: 'gas', groupId: 'deleted', group: 'Gone' })];
    expect(listed(sheet(bills))).toEqual([['g1', ['rent']], [null, ['gas']]]);
    const summary = computeMonthSummary('2026-12', USER, bills, [], [], [], null, TODAY);
    expect(sheet(bills).monthTotal.totalDueMinor).toBe(summary.totalDueBillsMinor);
  });

  it('follows the id, not a name two groups share', () => {
    expect(groupOfBill(bill({ groupId: 'g2', group: 'Home' }), groups)?.id).toBe('g2');
    expect(groupOfBill(bill(), groups)).toBeNull();
  });
});

it('leaves skipped and paused bills out of the Paid filter', () => {
  const states = [bill({ skippedMonths: ['2026-12'], createdAt: '2026-12-01T06:00:00.000Z' }), bill({ isPaused: true, pausedFrom: '2026-12', createdAt: '2026-12-01T06:00:00.000Z' })]
    .map((b) => computeBillStateWithCarry(b, '2026-12', [], TODAY));
  expect(states.map((s) => s.status)).toEqual(['skipped', 'paused']);
  expect(filterBillStates(states, 'Paid')).toEqual([]);
});

describe('amounts the totals could not add up', () => {
  const huge = Number.MAX_SAFE_INTEGER;
  const expense = (id: string, amountMinor: number) => ({ id, amountMinor, currency: 'BDT', category: 'Food', date: TODAY, note: '', walletId: null, originalText: null, sample: false });

  it('refuses the change and keeps the old data', () => {
    const d = data({});
    expect(guardedUpdate(d, (x) => ({ ...x, cycleBills: [bill({ expectedAmountMinor: huge })] }))).toEqual({ ok: false, error: 'That amount is too large.' });
    const one = guardedUpdate(d, (x) => ({ ...x, expenses: [expense('a', huge)] } as AppData));
    expect(one.ok).toBe(true);
    expect(guardedUpdate(one.ok ? one.data : d, (x) => ({ ...x, expenses: [...x.expenses, expense('b', huge)] } as AppData)).ok).toBe(false);
  });

  it('takes large real amounts and lets a too large one be deleted', () => {
    expect(guardedUpdate(data({}), (x) => ({ ...x, cycleBills: [bill({ expectedAmountMinor: 100_000_000_000 })] })).ok).toBe(true);
    const stuck = data({ cycleBills: [bill({ expectedAmountMinor: huge }), bill({ id: 'b2', expectedAmountMinor: huge })] });
    expect(hasSafeTotals(stuck)).toBe(false);
    expect(guardedUpdate(stuck, (x) => ({ ...x, cycleBills: x.cycleBills!.slice(1) })).ok).toBe(true);
  });
});
