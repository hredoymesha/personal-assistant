import type { CycleBill, RepayStatus } from './cycle';
import { newId } from './ids';
import { formatMoney } from './money';
import type { Debt } from './types';

export function repayStatusOf(debt: Pick<Debt, 'amountMinor' | 'paidMinor'>): RepayStatus {
  if (debt.paidMinor >= debt.amountMinor) return 'repaid';
  return debt.paidMinor > 0 ? 'partial' : 'unpaid';
}

/** A payment can settle several debts of one person, so every linked bill is brought up to date. */
export function withBillRepayStatus(bills: CycleBill[], debts: Debt[]): CycleBill[] {
  return bills.map((bill) => {
    const debt = bill.linkedDebtId ? debts.find((item) => item.id === bill.linkedDebtId) : undefined;
    if (!debt) return bill;
    const status = repayStatusOf(debt);
    return bill.repayStatus === status ? bill : { ...bill, repayStatus: status };
  });
}

export function billDebtPerson(bill: Pick<CycleBill, 'paidBy' | 'payerName'>): string {
  return bill.payerName?.trim() || String(bill.paidBy);
}

export function newBillDebt(bill: CycleBill): Debt {
  return {
    id: newId('debt'),
    person: billDebtPerson(bill),
    direction: 'i_owe',
    amountMinor: bill.expectedAmountMinor,
    paidMinor: 0,
    currency: bill.currency,
    dueDate: bill.repayDueDate ?? null,
    createdAt: new Date().toISOString(),
    sample: false,
  };
}

export type BillDebtSync =
  | { ok: true; bill: CycleBill; debts: Debt[]; note: string | null }
  | { ok: false; error: string };

/**
 * Keeps the debt behind a bill paid by someone else in step with an edit of that bill. Only the
 * fields the edit changed are copied, so a bill linked to an older debt keeps that debt's amount.
 */
export function syncBillDebt(debts: Debt[], before: CycleBill, after: CycleBill): BillDebtSync {
  const external = Boolean(after.paidBy && after.paidBy !== 'self');
  const linked = after.linkedDebtId ? debts.find((debt) => debt.id === after.linkedDebtId) : undefined;
  if (!external) {
    const { repayStatus: _status, ...bill } = after;
    return {
      ok: true,
      bill: { ...bill, linkedDebtId: null },
      debts,
      // Paying it back is not undone by an edit, so the debt is left for the user to settle or delete.
      note: linked ? `The debt to ${linked.person} stays in Debts. Delete it there if it is no longer owed.` : null,
    };
  }
  if (!linked) {
    const debt = newBillDebt(after);
    return { ok: true, bill: { ...after, linkedDebtId: debt.id, repayStatus: 'unpaid' }, debts: [...debts, debt], note: `Debt to ${debt.person} added in Debts.` };
  }
  const amountChanged = before.expectedAmountMinor !== after.expectedAmountMinor;
  if (amountChanged && after.expectedAmountMinor < linked.paidMinor) {
    return { ok: false, error: `${formatMoney(linked.paidMinor, linked.currency)} of this debt is already repaid, so the amount cannot be lower than that.` };
  }
  const updated: Debt = {
    ...linked,
    person: billDebtPerson(before) !== billDebtPerson(after) ? billDebtPerson(after) : linked.person,
    amountMinor: amountChanged ? after.expectedAmountMinor : linked.amountMinor,
    dueDate: (before.repayDueDate ?? null) !== (after.repayDueDate ?? null) ? after.repayDueDate ?? null : linked.dueDate,
  };
  return {
    ok: true,
    bill: { ...after, repayStatus: repayStatusOf(updated) },
    debts: debts.map((debt) => (debt.id === linked.id ? updated : debt)),
    note: null,
  };
}
