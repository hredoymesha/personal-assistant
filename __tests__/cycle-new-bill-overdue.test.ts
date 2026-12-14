import { readFileSync } from 'fs';
import { join } from 'path';
import { computeBillStateWithCarry, dueDatePassedThisMonth, type CycleBill, type CyclePayment } from '../src/domain/cycle';

describe('a new bill whose due day already passed this month', () => {
  test('gives this month\'s due date only when it is behind today', () => {
    expect(dueDatePassedThisMonth(1, '2026-12-15')).toBe('2026-12-01');
    expect(dueDatePassedThisMonth(14, '2026-12-15')).toBe('2026-12-14');
    expect(dueDatePassedThisMonth(15, '2026-12-15')).toBeNull();
    expect(dueDatePassedThisMonth(28, '2026-12-15')).toBeNull();
    expect(dueDatePassedThisMonth(31, '2027-02-28')).toBeNull();
    expect(dueDatePassedThisMonth(31, '2026-11-30')).toBeNull();
    expect(dueDatePassedThisMonth(30, '2027-03-31')).toBe('2027-03-30');
  });

  const rent: CycleBill = {
    id: 'bill_rent', userId: 'default_user', name: 'Rent', expectedAmountMinor: 500000, currency: 'BDT', dueDay: 1,
    payee: '', isVariable: false, isPaused: false, autopay: false, installmentCount: null, completedInstallments: 0,
    paidBy: 'self', createdAt: '2026-12-15T05:00:00.000Z',
  };

  test('starts overdue when not paid, and paid with the first-month payment', () => {
    expect(computeBillStateWithCarry(rent, '2026-12', [], '2026-12-15').status).toBe('overdue');
    const first: CyclePayment = {
      id: 'cpay_first', userId: 'default_user', billId: 'bill_rent', monthKey: '2026-12', amountMinor: 500000,
      currency: 'BDT', paidAt: '2026-12-15T05:00:00.000Z', createdAt: '2026-12-15T05:00:00.000Z',
    };
    const paid = computeBillStateWithCarry(rent, '2026-12', [first], '2026-12-15');
    expect(paid.status).toBe('paid');
    expect(paid.remainingMinor).toBe(0);
    const next = computeBillStateWithCarry(rent, '2027-01', [first], '2027-01-10');
    expect(next.carryInMinor).toBe(0);
    expect(next.remainingMinor).toBe(500000);
  });

  test('the form asks and the provider records the payment with the bill', () => {
    const screen = readFileSync(join(__dirname, '../src/app/cycle.tsx'), 'utf8');
    expect(screen).toContain("!editingBill && paidBy === 'self' ? dueDatePassedThisMonth(dueDay, today) : null");
    expect(screen).toContain("{ paidThisMonth: Boolean(passedDue) && paidThisMonth === 'paid' }");
    const provider = readFileSync(join(__dirname, '../src/state/AppProvider.tsx'), 'utf8');
    expect(provider).toContain('cyclePayments: firstPayment ? [...(d.cyclePayments ?? []), firstPayment] : d.cyclePayments');
    expect(provider).toContain('if (rec.installmentCount) rec.completedInstallments = 1;');
  });
});
