import { readFileSync } from 'fs';
import { join } from 'path';
import type { CycleBill } from '../src/domain/cycle';
import { mayBeNewPayer, repayStatusOf, syncBillDebt, withBillRepayStatus } from '../src/domain/cycleBillDebt';
import type { Debt } from '../src/domain/types';

const bill: CycleBill = {
  id: 'bill_gas', userId: 'default_user', name: 'Gas', expectedAmountMinor: 90000, currency: 'BDT', dueDay: 28,
  payee: '', isVariable: false, isPaused: false, autopay: false, installmentCount: null, completedInstallments: 0,
  paidBy: 'self', payerName: null, repayDueDate: null, createdAt: '2026-12-01T00:00:00.000Z',
};

const debt = (patch: Partial<Debt> = {}): Debt => ({
  id: 'debt_karim', person: 'Karim', direction: 'i_owe', amountMinor: 90000, paidMinor: 0, currency: 'BDT',
  dueDate: null, createdAt: '2026-12-01T00:00:00.000Z', sample: false, ...patch,
});

describe('syncBillDebt', () => {
  test('a bill changed from self to a person gets a new debt', () => {
    const after = { ...bill, paidBy: 'person' as const, payerName: 'Karim', repayDueDate: '2027-01-10' };
    const result = syncBillDebt([], bill, after);
    if (!result.ok) throw new Error(result.error);
    expect(result.debts).toHaveLength(1);
    expect(result.debts[0]).toMatchObject({ person: 'Karim', direction: 'i_owe', amountMinor: 90000, paidMinor: 0, currency: 'BDT', dueDate: '2027-01-10' });
    expect(result.bill.linkedDebtId).toBe(result.debts[0].id);
    expect(result.bill.repayStatus).toBe('unpaid');
    expect(result.note).toBe('Debt to Karim added in Debts.');
  });

  test('without a payer name the debt is named after the kind of payer', () => {
    const result = syncBillDebt([], bill, { ...bill, paidBy: 'lender', payerName: null });
    if (!result.ok) throw new Error(result.error);
    expect(result.debts[0].person).toBe('lender');
  });

  test('a bill whose debt has gone missing gets a new one', () => {
    const before = { ...bill, paidBy: 'person' as const, payerName: 'Karim', linkedDebtId: 'debt_gone' };
    const result = syncBillDebt([], before, before);
    if (!result.ok) throw new Error(result.error);
    expect(result.debts).toHaveLength(1);
    expect(result.bill.linkedDebtId).toBe(result.debts[0].id);
  });

  test('changing amount, payer and repay date updates the linked debt', () => {
    const before = { ...bill, paidBy: 'person' as const, payerName: 'Karim', linkedDebtId: 'debt_karim' };
    const after = { ...before, expectedAmountMinor: 95000, payerName: 'Karim Uddin', repayDueDate: '2027-02-01' };
    const result = syncBillDebt([debt({ paidMinor: 30000 })], before, after);
    if (!result.ok) throw new Error(result.error);
    expect(result.debts[0]).toMatchObject({ id: 'debt_karim', person: 'Karim Uddin', amountMinor: 95000, paidMinor: 30000, dueDate: '2027-02-01' });
    expect(result.bill.repayStatus).toBe('partial');
    expect(result.note).toBeNull();
  });

  test('fields the edit did not change are left as the debt has them', () => {
    const before = { ...bill, paidBy: 'person' as const, payerName: 'Karim', linkedDebtId: 'debt_karim' };
    const linked = debt({ person: 'Karim (cousin)', amountMinor: 120000, dueDate: '2027-03-01' });
    const result = syncBillDebt([linked], before, { ...before, name: 'Gas cylinder' });
    if (!result.ok) throw new Error(result.error);
    expect(result.debts[0]).toEqual(linked);
  });

  test('the amount cannot drop below what is already repaid', () => {
    const before = { ...bill, paidBy: 'person' as const, payerName: 'Karim', linkedDebtId: 'debt_karim' };
    const result = syncBillDebt([debt({ paidMinor: 50000 })], before, { ...before, expectedAmountMinor: 40000 });
    expect(result).toEqual({ ok: false, error: '৳500.00 of this debt is already repaid, so the amount cannot be lower than that.' });
  });

  test('switching back to self unlinks the debt but keeps it', () => {
    const before = { ...bill, paidBy: 'person' as const, payerName: 'Karim', linkedDebtId: 'debt_karim', repayStatus: 'unpaid' as const };
    const debts = [debt()];
    const result = syncBillDebt(debts, before, { ...before, paidBy: 'self', payerName: null });
    if (!result.ok) throw new Error(result.error);
    expect(result.debts).toBe(debts);
    expect(result.bill.linkedDebtId).toBeNull();
    expect('repayStatus' in result.bill).toBe(false);
    expect(result.note).toBe('The debt to Karim stays in Debts; delete it there if no longer owed.');
  });

  test('a self-paid bill with no debt stays as it is', () => {
    const result = syncBillDebt([], bill, { ...bill, name: 'Gas line' });
    if (!result.ok) throw new Error(result.error);
    expect(result.debts).toEqual([]);
    expect(result.note).toBeNull();
  });
});

test('repayStatusOf', () => {
  expect(repayStatusOf({ amountMinor: 100, paidMinor: 0 })).toBe('unpaid');
  expect(repayStatusOf({ amountMinor: 100, paidMinor: 40 })).toBe('partial');
  expect(repayStatusOf({ amountMinor: 100, paidMinor: 100 })).toBe('repaid');
});

test('the provider syncs the debt only when an edit touches it', () => {
  const source = readFileSync(join(__dirname, '../src/state/AppProvider.tsx'), 'utf8');
  expect(source).toContain("(['paidBy', 'payerName', 'expectedAmountMinor', 'repayDueDate'] as const).some((key) => key in patch)");
  expect(source).toContain('syncBillDebt(dataRef.current.debts, currentBill, updated, covers)');
});

describe('mayBeNewPayer', () => {
  const karim: CycleBill = { ...bill, paidBy: 'person', payerName: 'Karim' };
  it.each<[string, Partial<CycleBill>, boolean]>([
    ['another name', { payerName: 'Rahim' }, true],
    ['another name on a card', { paidBy: 'credit', payerName: 'Amex' }, true],
    ['a Bangla name', { payerName: 'করিম' }, true],
    ['the same name', {}, false],
    ['capital letters and spaces', { payerName: '  kARIM ' }, false],
    ['a lender of the same name', { paidBy: 'lender' }, false],
    ['no name yet', { payerName: ' ' }, false],
    ['me', { paidBy: 'self', payerName: null }, false],
    ['me, with the name still typed in', { paidBy: 'self', payerName: 'Rahim' }, false],
    ['a plan that is over', { payerName: 'Rahim', installmentCount: 1 }, false],
    ['a plan that is not', { payerName: 'Rahim', installmentCount: 2 }, true],
  ])('%s', (_what, patch, expected) => {
    expect(mayBeNewPayer(karim, { ...karim, ...patch }, '2027-01')).toBe(expected);
  });

  it('is not asked when I paid before, or the old payer has no name', () => {
    const rahim: CycleBill = { ...karim, payerName: 'Rahim' };
    expect(mayBeNewPayer({ ...bill, payerName: 'Karim' }, rahim, '2027-01')).toBe(false);
    expect(mayBeNewPayer({ ...karim, payerName: null }, rahim, '2027-01')).toBe(false);
  });
});

describe('withBillRepayStatus', () => {
  const linked = (id: string, debtId: string): CycleBill => ({ ...bill, id, paidBy: 'person', payerName: 'Selim', linkedDebtId: debtId, repayStatus: 'unpaid' });

  test('a payment that settles an older debt updates that debt\'s bill too', () => {
    const fridge = linked('bill_fridge', 'debt_old');
    const internet = linked('bill_internet', 'debt_new');
    const debts = [debt({ id: 'debt_old', person: 'Selim', amountMinor: 50000, paidMinor: 30000 }), debt({ id: 'debt_new', person: 'Selim', amountMinor: 30000 })];
    const [a, b] = withBillRepayStatus([fridge, internet], debts);
    expect(a.repayStatus).toBe('partial');
    expect(b).toBe(internet);
  });

  test('bills without a debt are left alone', () => {
    expect(withBillRepayStatus([bill], [])[0]).toBe(bill);
  });

  test('the provider updates every linked bill after a debt payment', () => {
    const source = readFileSync(join(__dirname, '../src/state/AppProvider.tsx'), 'utf8');
    expect(source).toContain('cycleBills: withBillRepayStatus(d.cycleBills ?? [], payment.debts)');
  });
});
