import { act, createElement, useEffect } from 'react';
import { computeGroupedMonthSheet, getNextMonthKey, type CycleBill, type CycleBillOverride, type CycleIncome, type CyclePayment } from '../src/domain/cycle';
import { toDateStr } from '../src/domain/dates';
import { createTrashRecord } from '../src/domain/trash';
import { emptyData, type AppData } from '../src/domain/types';
import { AppProvider, useApp } from '../src/state/AppProvider';

const { JSDOM } = jest.requireActual<{ JSDOM: new () => { window: { document: Document } } }>('jsdom');
globalThis.document = new JSDOM().window.document;
const { createRoot } = jest.requireActual<{ createRoot: (el: Element) => { render: (page: React.ReactElement) => void; unmount: () => void } }>('react-dom/client');
jest.mock('@react-native-async-storage/async-storage', () => {
  const kept = new Map<string, string>();
  return {
    getItem: async (key: string) => kept.get(key) ?? null,
    setItem: async (key: string, value: string) => { kept.set(key, value); },
    removeItem: async (key: string) => { kept.delete(key); },
    getAllKeys: async () => [...kept.keys()],
  };
});

type App = ReturnType<typeof useApp>;
let app: App;
function Live() {
  const current = useApp();
  useEffect(() => { app = current; });
  return null;
}

const userId = 'default_user';
const OCT = '2026-10', NOV = '2026-11', DEC = '2026-12', JAN = '2027-01';
const at = (monthKey: string) => `${monthKey}-05T06:00:00.000Z`;
const group = (id: string, name: string, sortOrder: number) => ({ id, userId, name, sortOrder, createdAt: at(NOV) });
const gym = (more: Partial<CycleBill> = {}): CycleBill => ({
  id: 'gym', userId, name: 'Gym', groupId: 'fitness', group: 'Fitness', expectedAmountMinor: 100000, currency: 'BDT', dueDay: 10, payee: '',
  isVariable: false, isPaused: false, autopay: false, installmentCount: null, completedInstallments: 0, paidBy: 'self', createdAt: at(NOV), ...more,
});
const paid = (monthKey: string, amountMinor = 100000): CyclePayment => ({
  id: `pay-${monthKey}`, userId, billId: 'gym', monthKey, amountMinor, currency: 'BDT', paidAt: at(monthKey), createdAt: at(monthKey),
});
const own = (monthKey: string, expectedAmountMinor: number): CycleBillOverride => ({ id: `own-${monthKey}`, userId, billId: 'gym', monthKey, expectedAmountMinor, createdAt: at(monthKey) });
const closed = (...months: string[]) => months.map((monthKey) => ({ id: monthKey, userId, monthKey, isClosed: true }));
const reopened = (monthKey: string) => ({ ...closed(monthKey)[0], isClosed: false });
const karim = { id: 'karim', person: 'Karim', direction: 'i_owe' as const, amountMinor: 100000, paidMinor: 0, currency: 'BDT', dueDate: null, createdAt: at(NOV), sample: false };
const byKarim = { paidBy: 'person' as const, payerName: 'Karim', linkedDebtId: 'karim', repayStatus: 'unpaid' as const };
const salary: CycleIncome = { id: 'salary', userId, source: 'Salary', amountMinor: 900000, currency: 'BDT', monthKey: DEC, receivedAt: `${DEC}-05`, isReceived: true, createdAt: at(DEC) };

/** Unpaid since November, with December closed. */
const data = (more: Partial<AppData> = {}): AppData => ({
  ...emptyData(), cycleGroups: [group('fitness', 'Fitness', 0), group('home', 'Home', 1)], cycleBills: [gym()], cycleMonths: closed(DEC), ...more,
});
const sheet = (d: AppData, monthKey: string) => computeGroupedMonthSheet(monthKey, userId, d.cycleBills!, d.cycleGroups!, d.cyclePayments!, d.cycleMonths!, '2027-01-08', d.cycleBillOverrides);
const sums = (d: AppData, monthKey: string) => ({
  groups: sheet(d, monthKey).groups.map((g) => [g.groupName, g.totalDueMinor, g.totalPaidMinor]), total: sheet(d, monthKey).monthTotal, income: d.cycleIncomes!.filter((i) => i.monthKey === monthKey).length,
});

let root: ReturnType<typeof createRoot>;
beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  root = createRoot(document.createElement('div'));
  await act(async () => { root.render(createElement(AppProvider, null, createElement(Live))); });
});
afterEach(async () => { await act(async () => { root.unmount(); }); });

async function press(d: AppData, change: () => Promise<string | null>) {
  await act(async () => { await app.replaceAll(d); });
  const before = app.data;
  let said: string | null = null;
  await act(async () => { said = await change(); });
  return { said, before, after: app.data };
}
const edit = (patch: Partial<CycleBill>, from = JAN) => () => app.updateCycleBill('gym', patch, from);
const pay = (monthKey: string) => () => app.addCyclePayment({ userId, billId: 'gym', monthKey, amountMinor: 100000, currency: 'BDT', paidAt: at(JAN) });

const EDIT = 'This would change 2026-12, which is closed. Reopen it, or pause this bill and add a new one.';
const OTHER = 'This would change 2026-12, which is closed. Reopen it first.';

describe('a change that would reach a closed month', () => {
  it.each<[string, Partial<AppData>, () => Promise<string | null>, string]>([
    ['fewer installments', { cycleBills: [gym({ installmentCount: 12 })] }, edit({ installmentCount: 1 }), EDIT],
    ['an end for a bill that had none', {}, edit({ installmentCount: 1 }), EDIT],
    ['more installments after the last one', { cycleBills: [gym({ installmentCount: 1 })] }, edit({ installmentCount: 12 }), EDIT],
    ['a new amount from an older open month', {}, edit({ expectedAmountMinor: 150000 }, NOV), EDIT],
    ['a payment in an older open month', {}, pay(NOV), OTHER],
    ['the undo of such a payment', { cyclePayments: [paid(NOV)] }, () => app.undoCyclePayment('pay-2026-11'), OTHER],
    ['an older open month with its own amount', {}, () => app.setCycleBillOverride('gym', NOV, { expectedAmountMinor: 40000 }), OTHER],
    ['the recurring amount in that month again', { cycleBillOverrides: [own(NOV, 40000)] }, () => app.deleteCycleBillOverride('gym', NOV), OTHER],
    ['an older open month skipped', {}, () => app.skipCycleBillMonth('gym', NOV), OTHER],
    ['a skipped one charged again', { cycleBills: [gym({ skippedMonths: [NOV] })] }, () => app.unskipCycleBillMonth('gym', NOV), OTHER],
    ['a payment back from Trash', { trash: [createTrashRecord('cycle_payment', paid(NOV), 'pay-2026-11', 'Gym')] }, () => app.restoreTrash(app.data.trash[0].id), OTHER],
    ['an income back from Trash', { trash: [createTrashRecord('cycle_income', salary, 'salary', 'Salary')] }, () => app.restoreTrash(app.data.trash[0].id), '2026-12 is closed. Reopen it first to restore this income.'],
  ])('is refused: %s', async (_name, more, change, reason) => {
    const { said, before, after } = await press(data(more), change);
    expect(sums(after, DEC)).toEqual(sums(before, DEC));
    expect(said).toBe(reason);
    expect(after).toBe(before);
  });

  it('is refused for a new bill when a later month is closed already', async () => {
    const thisMonth = toDateStr(new Date()).slice(0, 7), next = getNextMonthKey(thisMonth);
    const { id: _id, createdAt: _at, completedInstallments: _n, ...fresh } = gym();
    const { said, after } = await press(data({ cycleBills: [], cycleMonths: closed(next) }), () => app.addCycleBill(fresh));
    expect(said).toBe(`This would change ${next}, which is closed. Reopen it first.`);
    expect(after.cycleBills).toEqual([]);
  });

  it('says so on the screen when nothing else shows the reason', async () => {
    await press(data({ cyclePayments: [paid(NOV)] }), () => app.undoCyclePayment('pay-2026-11'));
    expect(app.toast).toEqual({ message: OTHER });
    await press(data(), () => app.skipCycleBillMonth('gym', NOV));
    expect(app.toast).toEqual({ message: OTHER });
  });

  it('names every month it would reach, and only those', async () => {
    const two = await press(data({ cycleBills: [gym({ createdAt: at(OCT) })], cycleMonths: closed('2026-09', NOV, DEC) }), edit({ installmentCount: 1 }));
    expect(two.said).toBe('This would change 2026-11 and 2026-12, which are closed. Reopen them, or pause this bill and add a new one.');
    const one = await press(data({ cycleMonths: closed(NOV, DEC) }), edit({ installmentCount: 1 }));
    expect(one.said).toBe(EDIT);
  });

  it('goes through once the month is open again', async () => {
    await press(data(), edit({ installmentCount: 1 }));
    await act(async () => { await app.reopenCycleMonth(DEC); });
    await act(async () => { await app.updateCycleBill('gym', { installmentCount: 1 }, JAN); });
    expect(app.data.cycleBills![0].installmentCount).toBe(1);
  });
});

describe('a change that leaves the closed month as it was', () => {
  const allPaid = { cyclePayments: [paid(NOV), paid(DEC)] };
  it.each<[string, Partial<AppData>, () => Promise<string | null>]>([
    ['a new amount', {}, edit({ expectedAmountMinor: 150000 })],
    ['another name, due day and payee', {}, edit({ name: 'Club', dueDay: 20, payee: 'City' })],
    ['more installments before the last one', { cycleBills: [gym({ installmentCount: 6 })] }, edit({ installmentCount: 12 })],
    ['fewer installments of a bill paid so far', { ...allPaid, cycleBills: [gym({ installmentCount: 12, completedInstallments: 2 })] }, edit({ installmentCount: 2 })],
    ['another payer', {}, edit({ paidBy: 'person', payerName: 'Karim' })],
    ['me as the payer again', { debts: [karim], cycleBills: [gym(byKarim)] }, edit({ paidBy: 'self', payerName: null })],
    ['another payer of a bill paid so far', allPaid, edit({ paidBy: 'person', payerName: 'Karim' })],
    ['a payment in January', {}, pay(JAN)],
    ['its undo', { cyclePayments: [paid(JAN)] }, () => app.undoCyclePayment('pay-2027-01')],
    ['January with its own amount', {}, () => app.setCycleBillOverride('gym', JAN, { expectedAmountMinor: 40000 })],
    ['January skipped', {}, () => app.skipCycleBillMonth('gym', JAN)],
    ['a pause from January', {}, () => app.pauseCycleBill('gym', JAN)],
  ])('is saved: %s', async (_name, more, change) => {
    const { said, before, after } = await press(data(more), change);
    expect(said).toBeNull();
    expect(after).not.toBe(before);
    expect(sums(after, DEC)).toEqual(sums(before, DEC));
  });

  it('is saved when that month was opened again earlier', async () => {
    const { said } = await press(data({ cycleMonths: [reopened(DEC)] }), edit({ installmentCount: 1 }));
    expect(said).toBeNull();
  });

  it('is saved for a bill of a month closed by another user', async () => {
    const { said } = await press(data({ cycleMonths: closed(DEC).map((m) => ({ ...m, userId: 'someone' })) }), edit({ installmentCount: 1 }));
    expect(said).toBeNull();
  });
});

describe('a bill moved to another group', () => {
  const move = edit({ groupId: 'home', group: 'Home' });
  const names = (d: AppData, monthKey: string) => sheet(d, monthKey).groups.filter((g) => g.totalDueMinor).map((g) => g.groupName);

  it('stays in the old one in closed months', async () => {
    const { said, before, after } = await press(data({ cycleMonths: [reopened(NOV), ...closed(DEC)] }), move);
    expect(said).toBeNull();
    expect(sums(after, DEC)).toEqual(sums(before, DEC));
    expect([NOV, DEC, JAN].map((m) => names(after, m))).toEqual([['Home'], ['Fitness'], ['Home']]);
  });

  it('keeps a month that has its own amount, and stays when it moves again', async () => {
    const { after } = await press(data({ cycleBillOverrides: [own(DEC, 70000)] }), move);
    expect(after.cycleBillOverrides).toEqual([{ ...own(DEC, 70000), groupId: 'fitness', group: 'Fitness' }]);
    await act(async () => { await app.updateCycleBill('gym', { groupId: undefined, group: undefined }, JAN); });
    expect(names(app.data, DEC)).toEqual(['Fitness']);
    expect(names(app.data, JAN)).toEqual(['No group']);
  });

  it('keeps the old amount as well when both change', async () => {
    const { before, after } = await press(data(), edit({ groupId: 'home', group: 'Home', expectedAmountMinor: 150000 }));
    expect(sums(after, DEC)).toEqual(sums(before, DEC));
    expect(sheet(after, JAN).monthTotal.totalExpectedMinor).toBe(150000);
  });

  it('keeps nothing when the group stays', async () => {
    const { after } = await press(data(), edit({ name: 'Club', groupId: 'fitness', group: 'Fitness' }));
    expect(after.cycleBillOverrides).toEqual([]);
  });

  it('keeps no group as it was too', async () => {
    const { after } = await press(data({ cycleBills: [gym({ groupId: null, group: null })] }), move);
    expect(names(after, DEC)).toEqual(['No group']);
    expect(names(after, JAN)).toEqual(['Home']);
  });

  it('can still be deleted when the closed month does not count it', async () => {
    const { after } = await press(data({ cycleBills: [gym({ skippedMonths: [NOV, DEC] })] }), move);
    expect(after.cycleBillOverrides).toEqual([]);
    let said: string | null = '';
    await act(async () => { said = await app.deleteCycleBill('gym'); });
    expect(said).toBeNull();
  });
});
