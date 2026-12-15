import { computeBillStateWithCarry, isPastLastInstallment, validateCycleBill, type CycleBill, type CyclePayment } from '../src/domain/cycle';
import { closedMonthFrom, fillPauseStart, pauseBill, resumeBill, skipBlocker, skipMonth, unskipMonth } from '../src/domain/cycleBillPause';
import { moveCyclePaymentToTrash, restoreCyclePayment } from '../src/domain/cycleBillTrash';
import { allReminders } from '../src/domain/reminders';
import { emptyData, type AppData } from '../src/domain/types';
import { validateAppData } from '../src/domain/validation';

const gym: CycleBill = {
  id: 'bill_gym', userId: 'default_user', name: 'Gym', expectedAmountMinor: 100000, currency: 'BDT', dueDay: 28,
  payee: '', isVariable: false, isPaused: false, autopay: false, installmentCount: null, completedInstallments: 0,
  paidBy: 'self', createdAt: '2026-12-01T05:00:00.000Z',
};
const pay = (monthKey: string, amountMinor = 100000): CyclePayment => ({
  id: `cpay_${monthKey}_${amountMinor}`, userId: 'default_user', billId: gym.id, monthKey, amountMinor, currency: 'BDT',
  paidAt: `${monthKey}-10T05:00:00.000Z`, createdAt: `${monthKey}-10T05:00:00.000Z`,
});
const state = (bill: CycleBill, monthKey: string, payments: CyclePayment[] = []) => computeBillStateWithCarry(bill, monthKey, payments, `${monthKey}-10`);
const row = (bill: CycleBill, monthKey: string, payments: CyclePayment[] = []) => {
  const s = state(bill, monthKey, payments);
  return [s.status, s.totalPaidMinor, s.remainingMinor];
};
const dec = [pay('2026-12')];

describe('pausing a bill', () => {
  const paused = pauseBill(gym, dec, '2027-01');

  test('a paid month before the pause keeps its figures', () => {
    expect(row(paused, '2026-12', dec)).toEqual(['paid', 100000, 0]);
    expect(row(paused, '2027-01', dec)).toEqual(['paused', 0, 0]);
    expect(row(paused, '2027-06', dec)).toEqual(['paused', 0, 0]);
  });

  test('after resuming, the paused months are not asked for', () => {
    const resumed = resumeBill(paused, '2027-03');
    expect(row(resumed, '2027-01', dec)).toEqual(['skipped', 0, 0]);
    expect(row(resumed, '2027-02', dec)).toEqual(['skipped', 0, 0]);
    expect(row(resumed, '2027-03', dec)).toEqual(['upcoming', 0, 100000]);
    expect(row(resumed, '2027-04', dec)).toEqual(['upcoming', 0, 200000]);
  });

  test('resuming in the month it was paused changes nothing', () => {
    expect(resumeBill(paused, '2027-01').skippedMonths).toEqual([]);
  });

  test('pausing on a paid month starts the month after the last payment', () => {
    expect(pauseBill(gym, dec, '2026-12').pausedFrom).toBe('2027-01');
    expect(pauseBill(gym, [pay('2027-02')], '2026-12').pausedFrom).toBe('2027-03');
  });

  test('money owed from before the pause stays owed and can be paid', () => {
    const bill = pauseBill(gym, [], '2027-01');
    expect(row(bill, '2027-02')).toEqual(['paused', 0, 100000]);
    expect(row(bill, '2027-02', [pay('2027-02', 40000)])).toEqual(['paused', 40000, 60000]);
    expect(row(bill, '2027-02', [pay('2027-02')])).toEqual(['paid', 100000, 0]);
    expect(row(bill, '2027-03', [pay('2027-02')])).toEqual(['paused', 0, 0]);
  });
});

describe('skipping one month', () => {
  test('only that month is free', () => {
    const bill = skipMonth(gym, '2027-01');
    expect(row(bill, '2027-01', dec)).toEqual(['skipped', 0, 0]);
    expect(row(bill, '2027-02', dec)).toEqual(['upcoming', 0, 100000]);
    expect(row(unskipMonth(bill, '2027-01'), '2027-02', dec)).toEqual(['upcoming', 0, 200000]);
  });

  test('an older unpaid month is still due in the skipped one', () => {
    expect(row(skipMonth(gym, '2027-01'), '2027-01')).toEqual(['upcoming', 0, 100000]);
  });

  test('a month with a payment in it or after it is refused', () => {
    const d = { ...emptyData(), cycleBills: [gym], cyclePayments: [pay('2027-01')] };
    expect(skipBlocker(d, gym, '2026-12')).toContain('2027-01');
    expect(skipBlocker(d, gym, '2027-01')).toContain('2027-01');
    expect(skipBlocker(d, gym, '2027-02')).toBeNull();
  });

  test('unskipping a paused month leaves the other paused months free', () => {
    const bill = unskipMonth(pauseBill(gym, dec, '2027-01'), '2027-03');
    expect(bill).toMatchObject({ isPaused: true, pausedFrom: '2027-04', skippedMonths: ['2027-01', '2027-02'] });
    expect(row(bill, '2027-05', dec)).toEqual(['paused', 0, 100000]);
  });

  test('a skipped month runs an installment plan one month longer', () => {
    const loan = skipMonth({ ...gym, installmentCount: 3 }, '2027-01');
    expect(['2027-01', '2027-02', '2027-03', '2027-04'].map((m) => state(loan, m).remainingMinor)).toEqual([100000, 200000, 300000, 300000]);
    expect(isPastLastInstallment(loan, '2027-03')).toBe(false);
    expect(isPastLastInstallment(loan, '2027-04')).toBe(true);
  });
});

describe('stored data', () => {
  const withBill = (bill: CycleBill, payments: CyclePayment[] = []): AppData => ({ ...emptyData(), cycleBills: [bill], cyclePayments: payments });

  test('an older paused bill is paused from the month after its last payment', () => {
    const old = { ...gym, isPaused: true };
    expect(fillPauseStart([old], [pay('2027-01'), pay('2026-12')])[0].pausedFrom).toBe('2027-02');
    expect(fillPauseStart([old], [])[0].pausedFrom).toBe('2026-12');
    const loaded = validateAppData(withBill(old, dec));
    expect(loaded.ok && loaded.value.cycleBills![0].pausedFrom).toBe('2027-01');
    expect(fillPauseStart([gym], dec)[0]).toBe(gym);
  });

  test('skip and pause survive a save and a backup', () => {
    const bill = pauseBill(skipMonth(gym, '2027-01'), dec, '2027-03');
    const loaded = validateAppData(JSON.parse(JSON.stringify(withBill(bill, dec))));
    expect(loaded.ok && loaded.value.cycleBills![0]).toEqual(bill);
  });

  test('broken month values are refused', () => {
    expect(validateCycleBill({ ...gym, pausedFrom: '2027-13' }).ok).toBe(false);
    expect(validateCycleBill({ ...gym, skippedMonths: ['Jan'] }).ok).toBe(false);
    expect(validateCycleBill({ ...gym, skippedMonths: '2027-01' }).ok).toBe(false);
    expect(validateCycleBill({ ...gym, skippedMonths: [], pausedFrom: null }).ok).toBe(true);
  });

  test('a closed month in reach is found', () => {
    const d = { ...withBill(gym), cycleMonths: [{ id: 'm', userId: 'default_user', monthKey: '2027-02', isClosed: true }] } as AppData;
    expect(closedMonthFrom(d, gym, '2027-01')).toBe('2027-02');
    expect(closedMonthFrom(d, gym, '2027-03')).toBeNull();
  });

  test('restoring a payment charges its month again if it was skipped meanwhile', () => {
    const d = withBill(gym, [...dec, pay('2027-01')]);
    const gone = moveCyclePaymentToTrash(d, pay('2027-01').id);
    const skipped = { ...gone, cycleBills: [skipMonth(gym, '2027-01')] };
    const back = restoreCyclePayment(skipped, skipped.trash[0]);
    expect(back.cycleBills![0].skippedMonths).toEqual([]);
    expect(row(back.cycleBills![0], '2027-02', back.cyclePayments)).toEqual(['upcoming', 0, 100000]);
  });

  test('a paused or skipped month has no reminder', () => {
    const due = (bill: CycleBill) => allReminders(withBill(bill, dec), '2027-01-20').map((r) => r.dueDate);
    expect(due(gym)).toEqual(['2027-01-28', '2027-02-28']);
    expect(due(skipMonth(gym, '2027-01'))).toEqual(['2027-02-28']);
    expect(due(pauseBill(gym, dec, '2027-01'))).toEqual([]);
  });
});
