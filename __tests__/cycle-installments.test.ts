import { readFileSync } from 'fs';
import { join } from 'path';
import { computeBillMonthState, type CycleBill, type CyclePayment } from '../src/domain/cycle';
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
