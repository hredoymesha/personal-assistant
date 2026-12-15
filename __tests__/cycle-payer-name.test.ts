import { readFileSync } from 'fs';
import { join } from 'path';
import { syncBillDebt } from '../src/domain/cycleBillDebt';
import type { CycleBill } from '../src/domain/cycle';

// A blank payer name used to leave a debt owed to "person", "lender" or "credit".
const bill: CycleBill = {
  id: 'bill_gas', userId: 'default_user', name: 'Gas', expectedAmountMinor: 10000, currency: 'BDT', dueDay: 5,
  payee: '', isVariable: false, isPaused: false, autopay: false, installmentCount: null, completedInstallments: 0,
  paidBy: 'person', payerName: null, createdAt: '2026-12-15T05:00:00.000Z',
};

describe('the payer of a bill someone else pays', () => {
  test('the form asks for the name before saving', () => {
    const screen = readFileSync(join(__dirname, '../src/app/cycle.tsx'), 'utf8');
    const check = screen.indexOf("if (paidBy !== 'self' && !payer) {");
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(screen.indexOf('await updateCycleBill(editingBill.id'));
    expect(check).toBeLessThan(screen.indexOf('await addCycleBill({'));
    expect(screen.match(/payerName: payer \|\| null,/g)).toHaveLength(2);
  });

  test('naming the payer of an older bill renames its debt', () => {
    const first = syncBillDebt([], { ...bill, paidBy: 'self' }, bill);
    if (!first.ok) throw new Error(first.error);
    expect(first.debts[0].person).toBe('person');
    const named = syncBillDebt(first.debts, first.bill, { ...first.bill, payerName: 'Rahim' });
    if (!named.ok) throw new Error(named.error);
    expect(named.debts).toHaveLength(1);
    expect(named.debts[0].person).toBe('Rahim');
  });
});
