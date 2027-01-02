import { billStartMonth, computeBillMonthState, getNextMonthKey, isPastLastInstallment, type BillMonthState, type CycleBill, type RepayStatus } from './cycle';
import { newId } from './ids';
import { formatMoney, type Minor } from './money';
import type { AppData, Debt } from './types';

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

export function isPaidByOther(bill: Pick<CycleBill, 'paidBy'>): boolean {
  return Boolean(bill.paidBy && bill.paidBy !== 'self');
}

/** Another name is a corrected one or someone else, and only the user knows which. A plan that is over has no month left to take over. */
export function mayBeNewPayer(before: CycleBill, after: CycleBill, monthKey: string): boolean {
  const [was, now] = [before, after].map((bill) => (bill.payerName ?? '').trim().replace(/\s+/g, ' ').toLowerCase());
  return isPaidByOther(before) && isPaidByOther(after) && Boolean(was && now) && was !== now && !isPastLastInstallment(after, monthKey);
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

/** What the bill's payer covers up to a month, without the months that keep another payer. One month for a payer who starts later. */
export function payerCovers(d: AppData, billId: string, untilMonth: string): Minor {
  const bill = d.cycleBills?.find((b) => b.id === billId);
  if (!bill) return 0;
  const overrides = (d.cycleBillOverrides ?? []).filter((o) => o.billId === billId);
  const payments = (d.cyclePayments ?? []).filter((p) => p.billId === billId);
  const others = new Set(overrides.filter((o) => o.paidBy).map((o) => o.monthKey));
  let covered = 0;
  let state: BillMonthState | null = null;
  for (let key = billStartMonth(bill); key <= untilMonth; key = getNextMonthKey(key)) {
    state = computeBillMonthState(bill, key, payments, state, undefined, overrides);
    if (others.has(key)) continue;
    // What I pay after the last installment is part of the older ones.
    const charged = isPastLastInstallment(bill, key) ? 0 : state.expectedAmountMinor;
    covered += charged - Math.max(0, state.paidSelfMinor - state.carryInMinor);
  }
  return covered > 0 ? covered : bill.expectedAmountMinor;
}

export type BillDebtSync =
  | { ok: true; bill: CycleBill; debts: Debt[]; note: string | null }
  | { ok: false; error: string };

/**
 * Keeps the debt behind a bill paid by someone else in step with an edit of that bill. Only the
 * fields the edit changed are copied, so a bill linked to an older debt keeps that debt's amount.
 * `covers` is what the payer covers before and after the edit: one month, or more of them.
 * A new payer gets a debt of their own.
 */
export function syncBillDebt(
  debts: Debt[], before: CycleBill, after: CycleBill,
  covers: { before: Minor; after: Minor; newPayer?: boolean } = { before: before.expectedAmountMinor, after: after.expectedAmountMinor },
): BillDebtSync {
  const external = isPaidByOther(after);
  const linked = after.linkedDebtId ? debts.find((debt) => debt.id === after.linkedDebtId) : undefined;
  if (!external) {
    const { repayStatus: _status, ...bill } = after;
    return {
      ok: true,
      bill: { ...bill, linkedDebtId: null },
      debts,
      // Paying it back is not undone by an edit, so the debt is left for the user to settle or delete.
      note: linked ? `The debt to ${linked.person} stays in Debts; delete it there if no longer owed.` : null,
    };
  }
  if (!linked || covers.newPayer) {
    const debt = { ...newBillDebt(after), ...(covers.newPayer ? { amountMinor: covers.after } : {}) };
    const note = linked ? `Debt to ${debt.person} added; the one to ${linked.person} stays in Debts.` : `Debt to ${debt.person} added in Debts.`;
    return { ok: true, bill: { ...after, linkedDebtId: debt.id, repayStatus: 'unpaid' }, debts: [...debts, debt], note };
  }
  const amountChanged = before.expectedAmountMinor !== after.expectedAmountMinor;
  // By the difference: the debt may be for several months, or changed by hand in Debts.
  const shifted = linked.amountMinor + covers.after - covers.before;
  const amountMinor = !amountChanged ? linked.amountMinor : shifted > 0 ? shifted : after.expectedAmountMinor;
  if (amountChanged && amountMinor < linked.paidMinor) {
    return { ok: false, error: `${formatMoney(linked.paidMinor, linked.currency)} of this debt is already repaid, so the amount cannot be lower than that.` };
  }
  const updated: Debt = {
    ...linked,
    person: billDebtPerson(before) !== billDebtPerson(after) ? billDebtPerson(after) : linked.person,
    amountMinor,
    dueDate: (before.repayDueDate ?? null) !== (after.repayDueDate ?? null) ? after.repayDueDate ?? null : linked.dueDate,
  };
  return {
    ok: true,
    bill: { ...after, repayStatus: repayStatusOf(updated) },
    debts: debts.map((debt) => (debt.id === linked.id ? updated : debt)),
    note: null,
  };
}
