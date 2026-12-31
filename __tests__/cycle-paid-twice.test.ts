import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { computeBillStateWithCarry, type CycleBill, type CyclePayment } from '../src/domain/cycle';
import { pauseBill, skipMonth } from '../src/domain/cycleBillPause';
import { cyclePaymentRestoreBlocker, moveCyclePaymentToTrash, paidTwiceBlocker, restoreCyclePayment } from '../src/domain/cycleBillTrash';
import type { AppData } from '../src/domain/types';

const NOV = '2026-11', DEC = '2026-12', JAN = '2027-01';

const rent: CycleBill = {
  id: 'b_rent', userId: 'default_user', name: 'Rent', expectedAmountMinor: 1000000, currency: 'BDT', dueDay: 10,
  payee: '', isVariable: false, isPaused: false, autopay: false, completedInstallments: 0, paidBy: 'self', createdAt: '2026-11-02T04:00:00.000Z',
};

let seq = 0;
const pay = (monthKey: string, taka: number): CyclePayment => ({
  id: `p${++seq}`, userId: 'default_user', billId: 'b_rent', monthKey, amountMinor: taka * 100, currency: 'BDT', paidAt: `${monthKey}-05T04:00:00.000Z`, createdAt: `${monthKey}-05T04:00:00.000Z`,
});
const data = (payments: CyclePayment[], bill: Partial<CycleBill> = {}, more: Partial<AppData> = {}) =>
  ({ cycleBills: [{ ...rent, ...bill }], cyclePayments: payments, cycleBillOverrides: [], cycleMonths: [], trash: [], ...more }) as unknown as AppData;
const changed = (d: AppData, bill: CycleBill): AppData => ({ ...d, cycleBills: [bill] });
const paidAgain = (d: AppData, ...payments: CyclePayment[]): AppData => ({ ...d, cyclePayments: [...d.cyclePayments!, ...payments] });
const blocker = (d: AppData) => cyclePaymentRestoreBlocker(d, d.trash[0]);
const row = (d: AppData, monthKey: string) => {
  const s = computeBillStateWithCarry(d.cycleBills![0], monthKey, d.cyclePayments!, undefined, d.cycleBillOverrides);
  return [s.totalDueMinor / 100, s.totalPaidMinor / 100, s.remainingMinor / 100];
};

describe('restoring an undone payment', () => {
  const paid = pay(DEC, 10000);
  const undone = (first = paid, bill: Partial<CycleBill> = { createdAt: '2026-12-02T04:00:00.000Z' }) => moveCyclePaymentToTrash(data([first], bill), first.id);

  test('is refused when the month was paid again', () => {
    expect(blocker(paidAgain(undone(), pay(DEC, 10000)))).toBe('Rent is already paid for 2026-12. Undo that payment first.');
  });

  test('comes back once the second payment is undone too', () => {
    const second = pay(DEC, 10000);
    const d = moveCyclePaymentToTrash(paidAgain(undone(), second), second.id);
    const first = d.trash.find((t) => t.originalId === paid.id)!;
    expect(cyclePaymentRestoreBlocker(d, first)).toBeNull();
    expect(row(restoreCyclePayment(d, first), DEC)).toEqual([10000, 10000, 0]);
  });

  test('is refused with the amount still due when only a part fits', () => {
    expect(blocker(paidAgain(undone(pay(DEC, 6000)), pay(DEC, 6000)))).toBe('This payment is more than the ৳4,000.00 still due on Rent for 2026-12.');
  });

  test('still works after a mistaken undo, and for parts that fit', () => {
    expect(blocker(undone())).toBeNull();
    expect(blocker(paidAgain(undone(pay(DEC, 4000)), pay(DEC, 6000)))).toBeNull();
  });

  test('is refused when a later month paid the rest', () => {
    const d = paidAgain(undone(pay(NOV, 10000), {}), pay(DEC, 20000));
    expect(blocker(d)).toBe('Rent for 2026-11 was already paid in 2026-12. Undo that payment first.');
    expect(blocker(paidAgain(undone(pay(NOV, 10000), {}), pay(JAN, 30000)))).toBe('Rent for 2026-11 was already paid in 2027-01. Undo that payment first.');
  });

  test('works when later months paid only their own share', () => {
    const d = paidAgain(undone(pay(NOV, 10000), {}), pay(DEC, 10000), pay(JAN, 10000));
    expect(blocker(d)).toBeNull();
    expect(row(restoreCyclePayment(d, d.trash[0]), JAN)).toEqual([10000, 10000, 0]);
  });

  test('charges a month skipped meanwhile again', () => {
    const d = undone();
    expect(blocker(changed(d, skipMonth(d.cycleBills![0], DEC)))).toBeNull();
    const both = undone(pay(DEC, 20000), {});
    expect(blocker(changed(both, skipMonth(both.cycleBills![0], DEC)))).toBeNull();
  });

  test('looks only at the other payments of the same bill', () => {
    const d = paidAgain(undone(), { ...pay(DEC, 10000), billId: 'b_net' });
    expect(blocker(d)).toBeNull();
    expect(blocker(paidAgain(d, paid))).toBeNull();
  });

  test('works for a bill paused or paid by somebody else meanwhile', () => {
    const d = undone();
    expect(blocker(changed(d, pauseBill(d.cycleBills![0], d.cyclePayments!, DEC)))).toBeNull();
    expect(blocker(changed(d, { ...d.cycleBills![0], paidBy: 'person', payerName: 'Karim' }))).toBeNull();
  });

  test('is refused after the last installment when the rest was paid again', () => {
    const plan = { installmentCount: 1, completedInstallments: 1 };
    const d = undone(pay(DEC, 10000), plan);
    expect(row(d, DEC)).toEqual([10000, 0, 10000]);
    expect(blocker(d)).toBeNull();
    expect(blocker(paidAgain(d, pay(DEC, 10000)))).toBe('Rent is already paid for 2026-12. Undo that payment first.');
    const last = paidAgain(undone(pay(DEC, 6000), { installmentCount: 1 }), pay(NOV, 4000));
    expect(blocker(last)).toBeNull();
    expect(blocker(paidAgain(last, pay(DEC, 6000)))).toBe('Rent is already paid for 2026-12. Undo that payment first.');
  });

  test('names a closed month first', () => {
    const d = { ...paidAgain(undone(), pay(DEC, 10000)), cycleMonths: [{ id: 'm1', userId: 'default_user', monthKey: DEC, isClosed: true }] } as AppData;
    expect(blocker(d)).toBe('2026-12 is closed. Reopen it first to restore this payment.');
  });
});

describe('paying an older month', () => {
  const check = (d: AppData, payment: CyclePayment) => paidTwiceBlocker(d, d.cycleBills![0], payment);

  test('is refused when a later month already paid it', () => {
    expect(check(data([pay(DEC, 20000)]), pay(NOV, 10000))).toBe('Rent for 2026-11 was already paid in 2026-12. Undo that payment first.');
    expect(check(data([pay(DEC, 15000)]), pay(NOV, 10000))).toBe('This payment is more than the ৳5,000.00 still due on Rent for 2026-12.');
  });

  test('is taken when the later month left it unpaid', () => {
    expect(check(data([pay(DEC, 10000)]), pay(NOV, 10000))).toBeNull();
    expect(check(data([pay(DEC, 15000)]), pay(NOV, 5000))).toBeNull();
    expect(check(data([]), pay(NOV, 10000))).toBeNull();
  });

  test('sees a later month that is skipped but paid the rest', () => {
    const d = data([pay(DEC, 10000)], { skippedMonths: [DEC] });
    expect(check(d, pay(NOV, 10000))).toBe('Rent for 2026-11 was already paid in 2026-12. Undo that payment first.');
  });

  test('uses the amount changed for that month', () => {
    const cheaper = { cycleBillOverrides: [{ id: 'o1', userId: 'default_user', billId: 'b_rent', monthKey: NOV, expectedAmountMinor: 400000, createdAt: '' }] } as Partial<AppData>;
    expect(check(data([pay(DEC, 14000)], {}, cheaper), pay(NOV, 4000))).toBe('Rent for 2026-11 was already paid in 2026-12. Undo that payment first.');
    expect(check(data([pay(DEC, 10000)], {}, cheaper), pay(NOV, 4000))).toBeNull();
  });

  test('is asked before the payment is saved', () => {
    const source = readFileSync(join(__dirname, '../src/state/AppProvider.tsx'), 'utf8');
    expect(source).toContain('paidTwiceBlocker(d, bill, rec)');
  });
});

// Every order of paying, undoing and restoring keeps each month at or below what is due.
test('no order of pay, undo and restore pays more than is due', () => {
  const months = [NOV, DEC, JAN];
  let state = 7;
  const pick = (n: number) => { state = (state * 1103515245 + 12345) % 2147483648; return Math.floor(state / 65536) % n; };
  let refused = 0, restored = 0;
  for (let round = 0; round < 300; round++) {
    let d = data([]);
    for (let step = 0; step < 14; step++) {
      const action = pick(3);
      if (action === 0) {
        const monthKey = months[pick(3)];
        const left = row(d, monthKey)[2];
        const p = pay(monthKey, pick(2) ? left : Math.ceil(left / 2));
        if (left && !paidTwiceBlocker(d, d.cycleBills![0], p)) d = paidAgain(d, p);
      } else if (action === 1 && d.cyclePayments!.length) {
        d = moveCyclePaymentToTrash(d, d.cyclePayments![pick(d.cyclePayments!.length)].id);
      } else if (action === 2 && d.trash.length) {
        const item = d.trash[pick(d.trash.length)];
        if (cyclePaymentRestoreBlocker(d, item)) refused++;
        else { d = restoreCyclePayment(d, item); restored++; }
      }
      for (const m of months) expect(row(d, m)[1]).toBeLessThanOrEqual(row(d, m)[0]);
      const paid = d.cyclePayments!.reduce((sum, p) => sum + p.amountMinor / 100, 0);
      expect(paid + row(d, JAN)[2]).toBe(30000);
    }
  }
  expect(refused).toBeGreaterThan(50);
  expect(restored).toBeGreaterThan(50);
});
