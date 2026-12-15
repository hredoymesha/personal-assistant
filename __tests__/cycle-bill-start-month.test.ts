import { billStartMonth, computeBillMonthState, computeBillStateWithCarry, type CycleBill } from '../src/domain/cycle';

// createdAt is UTC. A bill added at 2 AM on December 1 in Bangladesh is still November 30 in UTC,
// and it used to count November as active and carry an unpaid November into December.
// The times below are built on the local clock, so the checks hold in any timezone.
const atLocal = (month: number, day: number, hour: number) => new Date(2026, month - 1, day, hour).toISOString();

const gas: CycleBill = {
  id: 'bill_gas', userId: 'default_user', name: 'Gas', expectedAmountMinor: 90000, currency: 'BDT', dueDay: 5,
  payee: '', isVariable: false, isPaused: false, autopay: false, installmentCount: null, completedInstallments: 0,
  paidBy: 'self', createdAt: atLocal(12, 1, 2),
};

describe('the month a bill starts in', () => {
  test('follows the phone calendar, not UTC', () => {
    expect(billStartMonth(gas)).toBe('2026-12');
    expect(billStartMonth({ createdAt: atLocal(11, 30, 23) })).toBe('2026-11');
    expect(billStartMonth({ createdAt: atLocal(12, 1, 0) })).toBe('2026-12');
  });

  test('a date without a time is taken as written', () => {
    expect(billStartMonth({ createdAt: '2026-12-01' })).toBe('2026-12');
  });

  test('a bill added early on the 1st carries nothing from the month before', () => {
    const november = computeBillMonthState(gas, '2026-11', [], null, '2026-12-01');
    expect(november.totalDueMinor).toBe(0);
    const december = computeBillStateWithCarry(gas, '2026-12', [], '2026-12-01');
    expect(december.carryInMinor).toBe(0);
    expect(december.totalDueMinor).toBe(90000);
  });
});
