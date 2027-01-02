import { act, createElement, useEffect } from 'react';
import { computeGroupedMonthSheet, computeMonthSummary, type CycleBill, type CycleBillOverride, type CyclePayment } from '../src/domain/cycle';
import { emptyData, type AppData, type Debt } from '../src/domain/types';
import { validateAppData } from '../src/domain/validation';
import { cycleMonthReport } from '../src/services/cycleExport';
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
const NOV = '2026-11', DEC = '2026-12', JAN = '2027-01', FEB = '2027-02', TODAY = '2027-01-08';
const at = (monthKey: string) => `${monthKey}-05T06:00:00.000Z`;
const gym = (more: Partial<CycleBill> = {}): CycleBill => ({
  id: 'gym', userId, name: 'Gym', groupId: null, group: null, expectedAmountMinor: 100000, currency: 'BDT', dueDay: 10, payee: '',
  isVariable: false, isPaused: false, autopay: false, installmentCount: null, completedInstallments: 0, paidBy: 'self', createdAt: at(NOV), ...more,
});
const paid = (monthKey: string, amountMinor = 100000): CyclePayment => ({
  id: `pay-${monthKey}`, userId, billId: 'gym', monthKey, amountMinor, currency: 'BDT', paidAt: at(monthKey), createdAt: at(monthKey),
});
const own = (monthKey: string, more: Partial<CycleBillOverride>): CycleBillOverride => ({ id: `own-${monthKey}`, userId, billId: 'gym', monthKey, createdAt: at(monthKey), ...more });
const closed = (...months: string[]) => months.map((monthKey) => ({ id: monthKey, userId, monthKey, isClosed: true }));
const debt = (more: Partial<Debt> = {}): Debt => ({ id: 'karim', person: 'Karim', direction: 'i_owe', amountMinor: 100000, paidMinor: 0, currency: 'BDT', dueDate: null, createdAt: at(NOV), sample: false, ...more });
const byKarim = { paidBy: 'person' as const, payerName: 'Karim', linkedDebtId: 'karim', repayStatus: 'unpaid' as const };
const data = (more: Partial<AppData> = {}): AppData => ({ ...emptyData(), cycleBills: [gym()], ...more });
const karimsBill = (more: Partial<AppData> = {}) => data({ debts: [debt()], cycleBills: [gym(byKarim)], ...more });

let root: ReturnType<typeof createRoot>;
beforeEach(async () => {
  jest.useFakeTimers({ now: new Date(`${TODAY}T06:00:00Z`), doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout', 'queueMicrotask'] });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  root = createRoot(document.createElement('div'));
  await act(async () => { root.render(createElement(AppProvider, null, createElement(Live))); });
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  jest.useRealTimers();
});

const load = (d: AppData) => act(async () => { expect(await app.replaceAll(d)).toBeNull(); });
async function press(change: () => Promise<string | null>) {
  let said: string | null = null;
  await act(async () => { said = await change(); });
  return said;
}
const toKarim = (from = JAN) => press(() => app.updateCycleBill('gym', { paidBy: 'person', payerName: 'Karim', repayDueDate: null }, from));
const toMe = (from = JAN) => press(() => app.updateCycleBill('gym', { paidBy: 'self', payerName: null, repayDueDate: null }, from));
const amount = (expectedAmountMinor: number, from = JAN) => press(() => app.updateCycleBill('gym', { expectedAmountMinor }, from));

const state = (monthKey: string) => computeGroupedMonthSheet(monthKey, userId, app.data.cycleBills!, app.data.cycleGroups!, app.data.cyclePayments!, app.data.cycleMonths!, TODAY, app.data.cycleBillOverrides)
  .groups.flatMap((g) => g.billStates)[0];
/** Paid by me, paid by someone else and still unpaid, in taka. */
const month = (monthKey: string) => { const s = state(monthKey); return [s.paidSelfMinor / 100, s.paidExternalMinor / 100, s.remainingMinor / 100]; };
const payer = (monthKey: string) => state(monthKey).bill.payerName ?? 'me';
const owed = () => app.data.debts.map((d) => [d.person, d.amountMinor / 100]);

describe('someone else pays from now on', () => {
  it('leaves what was unpaid before with me', async () => {
    await load(data());
    expect(await toKarim()).toBeNull();
    expect([NOV, DEC, JAN].map(month)).toEqual([[0, 0, 1000], [0, 0, 2000], [0, 1000, 2000]]);
    expect([NOV, DEC, JAN].map(payer)).toEqual(['me', 'me', 'Karim']);
    expect(state(JAN).status).toBe('due');
    expect(owed()).toEqual([['Karim', 1000]]);
  });

  it('lets me pay the older rest, and only that', async () => {
    await load(data());
    await toKarim();
    const pay = (amountMinor: number) => press(() => app.addCyclePayment({ userId, billId: 'gym', monthKey: JAN, amountMinor, currency: 'BDT', paidAt: at(JAN) }));
    expect(await pay(200000)).toBeNull();
    expect(month(JAN)).toEqual([2000, 1000, 0]);
    expect(state(JAN).status).toBe('paid');
    expect(month(FEB)).toEqual([0, 1000, 0]);
  });

  it('keeps the months I paid as mine', async () => {
    await load(data({ cyclePayments: [paid(NOV), paid(DEC)] }));
    await toKarim();
    expect([NOV, DEC, JAN].map(payer)).toEqual(['me', 'me', 'Karim']);
    expect([NOV, DEC, JAN].map(month)).toEqual([[1000, 0, 0], [1000, 0, 0], [0, 1000, 0]]);
  });

  it('owes only what I have not paid this month', async () => {
    await load(data({ cyclePayments: [paid(NOV), paid(DEC), paid(JAN, 40000)] }));
    await toKarim();
    expect(month(JAN)).toEqual([400, 600, 0]);
    expect(owed()).toEqual([['Karim', 600]]);
  });

  it('owes every month when it is edited on the page of the first one', async () => {
    await load(data());
    await toKarim(NOV);
    expect([NOV, DEC, JAN].map(month)).toEqual([[0, 1000, 0], [0, 1000, 0], [0, 1000, 0]]);
    expect(owed()).toEqual([['Karim', 3000]]);
  });

  it('owes one month when it starts later', async () => {
    await load(data({ cycleBillOverrides: [own(FEB, { expectedAmountMinor: 70000 })] }));
    await toKarim(FEB);
    expect([JAN, FEB].map(month)).toEqual([[0, 0, 3000], [0, 700, 3000]]);
    expect(owed()).toEqual([['Karim', 700]]);
  });

  it('owes the next month when I paid this one', async () => {
    await load(data({ cyclePayments: [paid(NOV), paid(DEC), paid(JAN)] }));
    await toKarim();
    expect([JAN, FEB].map(month)).toEqual([[1000, 0, 0], [0, 1000, 0]]);
    expect(owed()).toEqual([['Karim', 1000]]);
  });

  it('takes the unpaid installments when none is left to come', async () => {
    await load(data({ cycleBills: [gym({ installmentCount: 2 })], cyclePayments: [paid(NOV, 30000)] }));
    await toKarim();
    expect([NOV, DEC].map(month)).toEqual([[300, 700, 0], [0, 1000, 0]]);
    expect(state(JAN).status).toBe('completed');
    expect(owed()).toEqual([['Karim', 1700]]);
  });

  it('owes only the rest when I paid some after the last one', async () => {
    await load(data({ cycleBills: [gym({ installmentCount: 1 })], cyclePayments: [paid(DEC, 40000)] }));
    await toKarim();
    expect(owed()).toEqual([['Karim', 600]]);
  });

  it('takes no older month when the same edit adds installments', async () => {
    await load(data({ cycleBills: [gym({ installmentCount: 2 })] }));
    await press(() => app.updateCycleBill('gym', { paidBy: 'person', payerName: 'Karim', installmentCount: 5 }, JAN));
    expect([DEC, JAN].map(month)).toEqual([[0, 0, 2000], [0, 1000, 2000]]);
    expect(owed()).toEqual([['Karim', 1000]]);
  });

  it('shows who paid each month in the report', async () => {
    await load(data({ cyclePayments: [paid(NOV), paid(DEC)] }));
    await toKarim();
    const paidBy = (monthKey: string) => cycleMonthReport(app.data, monthKey, TODAY).tables[0].rows[0].cells[9];
    expect([DEC, JAN].map(paidBy)).toEqual(['You', 'Karim']);
  });
});

describe('I pay from now on', () => {
  it('keeps the months someone else paid as paid', async () => {
    await load(karimsBill());
    expect(await toMe()).toBeNull();
    expect([NOV, DEC, JAN].map(month)).toEqual([[0, 1000, 0], [0, 1000, 0], [0, 0, 1000]]);
    expect([NOV, DEC, JAN].map(payer)).toEqual(['Karim', 'Karim', 'me']);
    expect(owed()).toEqual([['Karim', 1000]]);
    expect(state(DEC).bill.linkedDebtId).toBe('karim');
    expect(app.data.cycleBills![0].linkedDebtId).toBeNull();
  });

  it('lets the debt go to Trash afterwards', async () => {
    await load(karimsBill());
    await toMe();
    await act(async () => { app.deleteDebt('karim'); });
    expect(app.data.debts).toEqual([]);
    expect(month(DEC)).toEqual([0, 1000, 0]);
    expect(validateAppData(JSON.parse(JSON.stringify(app.data))).ok).toBe(true);
  });
});

describe('the payer changed more than once', () => {
  it('is as before when it goes there and back', async () => {
    await load(data());
    await toKarim();
    await toMe();
    expect([NOV, DEC, JAN].map(month)).toEqual([[0, 0, 1000], [0, 0, 2000], [0, 0, 3000]]);
  });

  it('can reach back to older months with a second edit', async () => {
    await load(data({ cycleBillOverrides: [own(DEC, { expectedAmountMinor: 70000 })] }));
    await toKarim();
    await toMe();
    await toKarim(NOV);
    expect([NOV, DEC, JAN].map(month)).toEqual([[0, 1000, 0], [0, 700, 0], [0, 1000, 0]]);
    expect(app.data.cycleBillOverrides).toEqual([own(DEC, { expectedAmountMinor: 70000 })]);
    expect(owed()[1]).toEqual(['Karim', 2700]);
  });

  it('gives each of two people their own months and debt', async () => {
    await load(karimsBill());
    await toMe(DEC);
    await press(() => app.updateCycleBill('gym', { paidBy: 'person', payerName: 'Rahim' }, JAN));
    expect([NOV, DEC, JAN].map(payer)).toEqual(['Karim', 'me', 'Rahim']);
    expect(owed()).toEqual([['Karim', 1000], ['Rahim', 1000]]);
  });

  it('does not count a month twice that someone else paid already', async () => {
    await load(karimsBill());
    await toMe();
    await press(() => app.updateCycleBill('gym', { paidBy: 'person', payerName: 'Rahim' }, NOV));
    expect([NOV, DEC, JAN].map(payer)).toEqual(['Karim', 'Karim', 'Rahim']);
    expect(owed()).toEqual([['Karim', 1000], ['Rahim', 1000]]);
  });

  it('can be mine from the start after all', async () => {
    await load(karimsBill());
    await toMe();
    await toKarim();
    await toMe(NOV);
    expect([NOV, DEC, JAN].map(month)).toEqual([[0, 0, 1000], [0, 0, 2000], [0, 0, 3000]]);
    expect(app.data.cycleBillOverrides).toEqual([]);
  });

  it('keeps no record when only the name of the payer changes', async () => {
    await load(karimsBill());
    await press(() => app.updateCycleBill('gym', { paidBy: 'person', payerName: 'Karim Uddin' }, JAN));
    expect(app.data.cycleBillOverrides).toEqual([]);
    expect(owed()).toEqual([['Karim Uddin', 1000]]);
  });
});

describe('from Karim to Rahim', () => {
  const toRahim = (anotherPayer: boolean, from = JAN, more: Partial<CycleBill> = {}) => press(() => (
    app.updateCycleBill('gym', { paidBy: 'person', payerName: 'Rahim', repayDueDate: null, ...more }, from, anotherPayer)
  ));
  const debts = () => app.data.debts.map((d) => [d.person, d.paidMinor / 100, d.amountMinor / 100]);

  it('leaves Karim his months and his debt', async () => {
    const before = karimsBill({ debts: [debt({ paidMinor: 40000, dueDate: '2027-01-20' })] });
    await load(before);
    expect(await toRahim(true)).toBeNull();
    expect([NOV, DEC, JAN, FEB].map(payer)).toEqual(['Karim', 'Karim', 'Rahim', 'Rahim']);
    expect([NOV, DEC, JAN].map(month)).toEqual([[0, 1000, 0], [0, 1000, 0], [0, 1000, 0]]);
    expect(app.data.debts[0]).toEqual(before.debts[0]);
    expect(debts()[1]).toEqual(['Rahim', 0, 1000]);
    expect(app.data.cycleBills![0]).toMatchObject({ linkedDebtId: app.data.debts[1].id, repayStatus: 'unpaid' });
    expect(app.toast?.message).toBe('Bill updated. Debt to Rahim added; the one to Karim stays in Debts.');
  });

  it('owes Rahim his own month when Karim was repaid', async () => {
    await load(karimsBill({ debts: [debt({ paidMinor: 100000 })], cycleBills: [gym({ ...byKarim, repayStatus: 'repaid' })] }));
    await toRahim(true);
    expect(debts()).toEqual([['Karim', 1000, 1000], ['Rahim', 0, 1000]]);
  });

  it('only corrects the name when that was wrong', async () => {
    await load(karimsBill({ debts: [debt({ paidMinor: 40000 })] }));
    await toRahim(false);
    expect([NOV, DEC, JAN].map(payer)).toEqual(['Rahim', 'Rahim', 'Rahim']);
    expect(debts()).toEqual([['Rahim', 400, 1000]]);
    expect(app.data.cycleBillOverrides).toEqual([]);
  });

  it('counts from the page it was changed on', async () => {
    await load(karimsBill());
    await toRahim(true, DEC);
    expect([NOV, DEC, JAN].map(payer)).toEqual(['Karim', 'Rahim', 'Rahim']);
    expect(debts()[1]).toEqual(['Rahim', 0, 2000]);
  });

  it('keeps Karim in a closed month', async () => {
    await load(karimsBill({ cycleMonths: closed(DEC) }));
    expect(await toRahim(true, NOV)).toBeNull();
    expect([NOV, DEC, JAN].map(payer)).toEqual(['Rahim', 'Karim', 'Rahim']);
    expect(debts()).toEqual([['Karim', 0, 1000], ['Rahim', 0, 2000]]);
  });

  it('takes a new amount for Rahim only', async () => {
    await load(karimsBill());
    await toRahim(true, JAN, { expectedAmountMinor: 150000 });
    expect([NOV, DEC, JAN].map(month)).toEqual([[0, 1000, 0], [0, 1000, 0], [0, 1500, 0]]);
    expect(debts()).toEqual([['Karim', 0, 1000], ['Rahim', 0, 1500]]);
  });

  it('owes Rahim only what I did not pay myself', async () => {
    await load(karimsBill({ cyclePayments: [paid(JAN, 40000)] }));
    await toRahim(true);
    expect(month(JAN)).toEqual([400, 600, 0]);
    expect(debts()[1]).toEqual(['Rahim', 0, 600]);
  });

  it('makes no debt for a plan that is over', async () => {
    await load(karimsBill({ cycleBills: [gym({ ...byKarim, installmentCount: 2 })] }));
    await toRahim(true);
    expect(debts()).toEqual([['Rahim', 0, 1000]]);
    await load(karimsBill({ cycleBills: [gym({ ...byKarim, installmentCount: 2 })] }));
    await toRahim(true, JAN, { installmentCount: 3 });
    expect(debts()).toEqual([['Karim', 0, 1000], ['Rahim', 0, 1000]]);
  });

  it('can still change the last installment on its own page', async () => {
    await load(karimsBill({ cycleBills: [gym({ ...byKarim, installmentCount: 2 })] }));
    await toRahim(true, DEC);
    expect([NOV, DEC].map(payer)).toEqual(['Karim', 'Rahim']);
    expect(debts()).toEqual([['Karim', 0, 1000], ['Rahim', 0, 1000]]);
  });

  it('is undone as one step', async () => {
    await load(karimsBill());
    const before = app.data;
    await toRahim(true);
    await act(async () => { app.toast!.undo!(); });
    expect(app.data).toEqual(before);
  });
});

describe('a new amount after that', () => {
  it('changes the debt by the months it reaches', async () => {
    await load(data());
    await toKarim(NOV);
    await amount(150000);
    expect(owed()).toEqual([['Karim', 3500]]);
    expect([NOV, DEC, JAN].map(month)).toEqual([[0, 1000, 0], [0, 1000, 0], [0, 1500, 0]]);
  });

  it('reaches every month from an older page', async () => {
    await load(data());
    await toKarim(NOV);
    await amount(150000, NOV);
    expect(owed()).toEqual([['Karim', 4500]]);
  });

  it('can be lower than what is repaid of several months, but the debt cannot', async () => {
    await load(data());
    await toKarim(NOV);
    await press(() => app.payDebt(app.data.debts[0].id, 250000));
    expect(await amount(90000)).toBeNull();
    expect(owed()).toEqual([['Karim', 2900]]);
    expect(await amount(10000)).toBe('৳2,500.00 of this debt is already repaid, so the amount cannot be lower than that.');
    expect(owed()).toEqual([['Karim', 2900]]);
  });

  it('leaves the debt alone when this month is settled at the old amount', async () => {
    await load(data());
    await toKarim();
    await press(() => app.addCyclePayment({ userId, billId: 'gym', monthKey: JAN, amountMinor: 200000, currency: 'BDT', paidAt: at(JAN) }));
    await amount(150000);
    expect([JAN, FEB].map(month)).toEqual([[2000, 1000, 0], [0, 1500, 0]]);
    expect(owed()).toEqual([['Karim', 1000]]);
  });

  it('adds a missing debt for one month, as before', async () => {
    await load(karimsBill({ debts: [], cycleBills: [gym({ ...byKarim, linkedDebtId: null })] }));
    await toKarim();
    expect(owed()).toEqual([['Karim', 1000]]);
  });

  it('keeps a debt that was changed by hand above zero', async () => {
    await load(karimsBill({ debts: [debt({ amountMinor: 30000 })] }));
    await amount(60000);
    expect(owed()).toEqual([['Karim', 600]]);
  });
});

describe('the month record', () => {
  it('keeps the payer when the recurring amount comes back', async () => {
    await load(data({ cyclePayments: [paid(NOV), paid(DEC)], cycleBillOverrides: [own(NOV, { expectedAmountMinor: 100000, groupId: null, group: null })] }));
    await toKarim();
    await press(() => app.deleteCycleBillOverride('gym', NOV));
    expect(app.data.cycleBillOverrides!.find((o) => o.monthKey === NOV)).toEqual(own(NOV, { paidBy: 'self', payerName: null, linkedDebtId: null }));
    expect(payer(NOV)).toBe('me');
  });

  it('goes away with the recurring amount when nobody else paid', async () => {
    await load(data({ cycleBillOverrides: [own(JAN, { expectedAmountMinor: 70000 })] }));
    await press(() => app.deleteCycleBillOverride('gym', JAN));
    expect(app.data.cycleBillOverrides).toEqual([]);
  });

  it('keeps the payer when the month gets its own amount', async () => {
    await load(karimsBill());
    await toMe();
    await press(() => app.setCycleBillOverride('gym', DEC, { expectedAmountMinor: 120000 }));
    expect(month(DEC)).toEqual([0, 1200, 0]);
  });

  it('comes back from Trash with the bill', async () => {
    await load(karimsBill());
    await toMe();
    const before = [NOV, DEC, JAN].map(month);
    await press(() => app.deleteCycleBill('gym'));
    await press(() => app.restoreTrash(app.data.trash[0].id));
    expect([NOV, DEC, JAN].map(month)).toEqual(before);
  });

  it('is checked when a backup is read', () => {
    const read = (o: object) => validateAppData({ ...data(), cycleBillOverrides: [{ ...own(DEC, {}), ...o }] });
    expect(read({ paidBy: 'person', payerName: 'Karim', linkedDebtId: 'gone' }).ok).toBe(true);
    expect(read({}).ok).toBe(true);
    expect(read({ paidBy: 'nobody' })).toMatchObject({ ok: false, error: expect.stringContaining('Invalid paidBy option') });
    expect(read({ payerName: 5 })).toMatchObject({ ok: false, error: expect.stringContaining('payerName must be') });
    expect(read({ linkedDebtId: 5 })).toMatchObject({ ok: false, error: expect.stringContaining('linkedDebtId must be') });
  });
});

describe('with a closed month', () => {
  it('can be changed in January, and December stays', async () => {
    await load(data({ cycleMonths: closed(DEC) }));
    const before = month(DEC);
    expect(await toKarim()).toBeNull();
    expect(month(DEC)).toEqual(before);
    expect(month(JAN)).toEqual([0, 1000, 2000]);
  });

  it('is refused on an older page when it would reach December', async () => {
    await load(data({ cycleMonths: closed(DEC) }));
    expect(await toKarim(NOV)).toBe('This would change 2026-12, which is closed. Reopen it, or pause this bill and add a new one.');
    expect(app.data.debts).toEqual([]);
  });

  it('can still be deleted and restored when no closed month counts it', async () => {
    await load(data({ cycleBills: [gym({ skippedMonths: [NOV, DEC] })], cycleMonths: closed(DEC) }));
    await toKarim();
    await press(() => app.closeCycleMonth(NOV));
    expect(await press(() => app.deleteCycleBill('gym'))).toBeNull();
    expect(await press(() => app.restoreTrash(app.data.trash[0].id))).toBeNull();
    expect(app.data.cycleBills).toHaveLength(1);
  });

  it('cannot be deleted while a closed month counts it', async () => {
    await load(data({ cycleMonths: closed(DEC) }));
    await toKarim();
    expect(await press(() => app.deleteCycleBill('gym'))).toMatch('This bill counts in 2026-12, which is closed.');
  });
});

it('undoes the payer, the months and the debt together', async () => {
  await load(data());
  const before = app.data;
  await toKarim();
  await act(async () => { app.toast!.undo!(); });
  expect(app.data.cycleBills).toEqual(before.cycleBills);
  expect(app.data.cycleBillOverrides).toEqual(before.cycleBillOverrides);
  expect(app.data.debts).toEqual([]);
});

it('counts the older rest in the month overview', async () => {
  await load(data());
  await toKarim();
  const s = computeMonthSummary(JAN, userId, app.data.cycleBills!, app.data.cyclePayments!, [], [], null, TODAY, app.data.cycleBillOverrides);
  expect([s.totalDueBillsMinor, s.totalPaidExternalMinor, s.totalRemainingBillsMinor, s.paidBillsCount]).toEqual([300000, 100000, 200000, 0]);
});
