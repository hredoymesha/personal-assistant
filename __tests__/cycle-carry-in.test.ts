import { computeBillStateWithCarry, computeGroupedMonthSheet, computeMonthSummary, type CycleBill, type CyclePayment } from '../src/domain/cycle';

const water: CycleBill = {
  id: 'bill_water', userId: 'default_user', name: 'Water', expectedAmountMinor: 10000, currency: 'BDT', dueDay: 28,
  payee: '', isVariable: false, isPaused: false, autopay: false, installmentCount: null, completedInstallments: 0,
  paidBy: 'self', createdAt: '2026-12-01T00:00:00.000Z',
};

const pay = (monthKey: string, amountMinor: number): CyclePayment => ({
  id: `cpay_${monthKey}`, userId: 'default_user', billId: 'bill_water', monthKey, amountMinor, currency: 'BDT', paidAt: `${monthKey}-10T00:00:00.000Z`, createdAt: `${monthKey}-10T00:00:00.000Z`,
});

describe('carry-in reaches back to the month the bill was added', () => {
  test('two unpaid months both carry into the third', () => {
    const feb = computeBillStateWithCarry(water, '2027-02', [], '2027-02-10');
    expect(feb.carryInMinor).toBe(20000);
    expect(feb.remainingMinor).toBe(30000);
  });

  test('a payment in between only clears what it paid', () => {
    const feb = computeBillStateWithCarry(water, '2027-02', [pay('2027-01', 15000)], '2027-02-10');
    expect(feb.carryInMinor).toBe(5000);
    expect(feb.remainingMinor).toBe(15000);
  });

  test('the month a bill was added has nothing carried in', () => {
    expect(computeBillStateWithCarry(water, '2026-12', [], '2026-12-10').carryInMinor).toBe(0);
  });

  test('month totals and the grouped sheet use the full carry', () => {
    const summary = computeMonthSummary('2027-02', 'default_user', [water], [], [], [], null, '2027-02-10');
    expect(summary.totalRemainingBillsMinor).toBe(30000);
    const sheet = computeGroupedMonthSheet('2027-02', 'default_user', [water], [], [], [], '2027-02-10');
    expect(sheet.groups.flatMap((g) => g.billStates)[0].carryInMinor).toBe(20000);
  });
});
