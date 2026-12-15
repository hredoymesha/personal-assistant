import { readFileSync } from 'fs';
import { join } from 'path';
import { computeBillMonthState, computeBillStateWithCarry, computeMonthSummary, isPastLastInstallment, type CycleBill, type CyclePayment } from '../src/domain/cycle';
import { moveCyclePaymentToTrash, otherPaymentInMonth, restoreCyclePayment } from '../src/domain/cycleBillTrash';
import type { AppData } from '../src/domain/types';

const loan: CycleBill = {
  id: 'bill_phone', userId: 'default_user', name: 'Phone loan', expectedAmountMinor: 100000, currency: 'BDT', dueDay: 28,
  payee: '', isVariable: false, isPaused: false, autopay: false, installmentCount: 3, completedInstallments: 0,
  paidBy: 'self', createdAt: '2026-12-01T00:00:00.000Z',
};

let seq = 0;
const pay = (monthKey: string, amountMinor: number): CyclePayment => ({
  id: `cpay_${++seq}`, userId: 'default_user', billId: 'bill_phone', monthKey, amountMinor, currency: 'BDT', paidAt: `${monthKey}-10T00:00:00.000Z`, createdAt: `${monthKey}-10T00:00:00.000Z`,
});

describe('installments are counted per month', () => {
  const payments = [pay('2026-12', 50000), pay('2026-12', 50000), pay('2027-01', 100000)];
  const bill = { ...loan, completedInstallments: 3 }; // what the old per-payment count stored

  test('a month paid in two parts is one installment, so the third month is still due', () => {
    const feb = computeBillMonthState(bill, '2027-02', payments, null, '2027-02-10');
    expect(feb.status).not.toBe('completed');
    expect(feb.expectedAmountMinor).toBe(100000);
    expect(feb.remainingMinor).toBe(100000);
  });

  test('paid months keep their real figures', () => {
    const jan = computeBillMonthState(bill, '2027-01', payments, null, '2027-02-10');
    expect(jan.status).toBe('paid');
    expect(jan.totalPaidMinor).toBe(100000);
    const dec = computeBillMonthState(bill, '2026-12', payments, null, '2027-02-10');
    expect(dec.totalPaidMinor).toBe(100000);
  });

  test('the bill is completed after the third paid month', () => {
    const all = [...payments, pay('2027-02', 100000)];
    expect(computeBillMonthState(bill, '2027-02', all, null, '2027-03-10').status).toBe('paid');
    const mar = computeBillMonthState(bill, '2027-03', all, null, '2027-03-10');
    expect(mar.status).toBe('completed');
    expect(mar.totalDueMinor).toBe(0);
  });

  test('a short last installment still carries into the next month', () => {
    const all = [...payments, pay('2027-02', 60000)];
    const feb = computeBillMonthState(bill, '2027-02', all, null, '2027-03-10');
    const mar = computeBillMonthState(bill, '2027-03', all, feb, '2027-03-10');
    expect(mar.status).not.toBe('completed');
    expect(mar.expectedAmountMinor).toBe(0);
    expect(mar.carryInMinor).toBe(40000);
    expect(mar.remainingMinor).toBe(40000);
  });
});

describe('the stored count changes once per month', () => {
  const data = (payments: CyclePayment[], completed: number) => ({
    cycleBills: [{ ...loan, completedInstallments: completed }], cyclePayments: payments, trash: [],
  }) as unknown as AppData;

  test('otherPaymentInMonth', () => {
    const [a, b, c] = [pay('2026-12', 1), pay('2026-12', 1), pay('2027-01', 1)];
    const d = data([a, b, c], 2);
    expect(otherPaymentInMonth(d, a)).toBe(true);
    expect(otherPaymentInMonth(d, c)).toBe(false);
  });

  test('undo of one of two payments in a month keeps the installment; the last one takes it off', () => {
    const [a, b] = [pay('2026-12', 50000), pay('2026-12', 50000)];
    const once = moveCyclePaymentToTrash(data([a, b], 1), a.id);
    expect(once.cycleBills![0].completedInstallments).toBe(1);
    const twice = moveCyclePaymentToTrash(once, b.id);
    expect(twice.cycleBills![0].completedInstallments).toBe(0);
    const back = restoreCyclePayment(twice, twice.trash[0]);
    expect(back.cycleBills![0].completedInstallments).toBe(1);
    expect(restoreCyclePayment(back, twice.trash[1]).cycleBills![0].completedInstallments).toBe(1);
  });

  test('recording a payment counts the month only once', () => {
    const source = readFileSync(join(__dirname, '../src/state/AppProvider.tsx'), 'utf8');
    expect(source).toContain('b.installmentCount && !otherPaymentInMonth(curr, rec)');
  });
});

describe('the total asked never goes past the agreed installments', () => {
  const state = (monthKey: string, payments: CyclePayment[], bill: CycleBill = loan) => computeBillStateWithCarry(bill, monthKey, payments, `${monthKey}-15`);
  const asked = (months: string[], payments: CyclePayment[], bill: CycleBill = loan) => months.map((m) => state(m, payments, bill).totalDueMinor);
  const months = ['2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05'];

  test('all three paid together in the last month', () => {
    const payments = [pay('2027-02', 300000)];
    expect(asked(months, payments)).toEqual([100000, 200000, 300000, 0, 0, 0]);
    expect(state('2027-02', payments).status).toBe('paid');
    expect(state('2027-03', payments).status).toBe('completed');
  });

  test('nothing paid: the debt stops growing after the last installment', () => {
    expect(asked(months, [])).toEqual([100000, 200000, 300000, 300000, 300000, 300000]);
    expect(state('2027-05', []).status).toBe('upcoming');
    expect(state('2027-05', []).expectedAmountMinor).toBe(0);
  });

  test('one month missed and paid late after the last installment', () => {
    const payments = [pay('2027-01', 100000), pay('2027-02', 100000), pay('2027-03', 40000), pay('2027-04', 60000)];
    expect(asked(months, payments)).toEqual([100000, 200000, 200000, 100000, 60000, 0]);
    expect(state('2027-03', payments).remainingMinor).toBe(60000);
    expect(state('2027-04', payments).status).toBe('paid');
    expect(state('2027-05', payments).status).toBe('completed');
  });

  test('undoing a payment brings the balance back', () => {
    const [jan, feb] = [pay('2027-01', 200000), pay('2027-02', 100000)];
    expect(state('2027-04', [jan, feb]).status).toBe('completed');
    expect(state('2027-04', [jan]).remainingMinor).toBe(100000);
  });

  test('a payment recorded past the last installment keeps its figures', () => {
    const payments = [pay('2027-02', 300000), pay('2027-03', 100000)];
    const mar = state('2027-03', payments);
    expect([mar.expectedAmountMinor, mar.paidSelfMinor, mar.remainingMinor, mar.status]).toEqual([100000, 100000, 0, 'paid']);
    expect(state('2027-04', payments).status).toBe('completed');
  });

  test('a paused bill with money owed can be resumed after the last installment', () => {
    expect(state('2027-04', [], { ...loan, isPaused: true }).status).toBe('paused');
    expect(state('2027-04', []).remainingMinor).toBe(300000);
  });

  test('a bill someone else pays ends with the last installment', () => {
    const bill: CycleBill = { ...loan, paidBy: 'person', payerName: 'Rahim' };
    expect(state('2027-02', [], bill).paidExternalMinor).toBe(100000);
    expect(state('2027-03', [], bill).status).toBe('completed');
  });

  test('a changed month counts at its own amount', () => {
    const override = { id: 'o1', userId: 'default_user', billId: loan.id, monthKey: '2027-01', expectedAmountMinor: 50000, createdAt: '2026-12-01T00:00:00.000Z' };
    expect(computeBillStateWithCarry(loan, '2027-04', [], '2027-04-15', [override]).remainingMinor).toBe(250000);
  });

  test('one installment, a long plan and a plan across years', () => {
    expect(asked(months.slice(0, 3), [], { ...loan, installmentCount: 1 })).toEqual([100000, 100000, 100000]);
    expect(state('2028-11', [], { ...loan, installmentCount: 24 }).remainingMinor).toBe(2400000);
    expect(state('2029-03', [], { ...loan, installmentCount: 24 }).remainingMinor).toBe(2400000);
    expect(state('2027-01', [], { ...loan, installmentCount: 200000 }).expectedAmountMinor).toBe(100000);
  });

  test('a bill without an installment count still runs every month', () => {
    expect(asked(months, [], { ...loan, installmentCount: null })).toEqual([100000, 200000, 300000, 400000, 500000, 600000]);
  });

  test('the last installment month is not past the plan, the next one is', () => {
    expect(months.map((m) => isPastLastInstallment(loan, m))).toEqual([false, false, false, true, true, true]);
    expect(isPastLastInstallment({ ...loan, installmentCount: null }, '2030-01')).toBe(false);
  });

  test('the month summary uses the same figures', () => {
    const summary = computeMonthSummary('2027-04', 'default_user', [loan], [pay('2027-02', 300000)], [], [], null, '2027-04-15');
    expect([summary.totalDueBillsMinor, summary.activeBillsCount]).toEqual([0, 0]);
  });
});
