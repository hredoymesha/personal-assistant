import type { AppData, TrashRecord } from './types';
import {
  computeBillMonthState, computeBillStateWithCarry, getPreviousMonthKey, isMonthOff, isPastLastInstallment,
  type CycleBill, type CycleBillOverride, type CycleIncome, type CyclePayment,
} from './cycle';
import { changesMonth } from './cycleBillAmount';
import { unskipMonth } from './cycleBillPause';
import { closedMonthBlocker, listMonths } from './cycleClosedMonth';
import { formatMoney } from './money';
import { createTrashRecord, purgeExpiredTrash } from './trash';

// A bill goes to Trash together with its payments and month changes, because the data
// check rejects payments that point at a missing bill. Older Trash records hold the bare bill.
export interface CycleBillTrashPayload {
  bill: CycleBill;
  payments: CyclePayment[];
  overrides: CycleBillOverride[];
}

export function readCycleBillTrashPayload(data: unknown): CycleBillTrashPayload {
  const payload = data as Partial<CycleBillTrashPayload> & CycleBill;
  if (payload.bill && typeof payload.bill === 'object') {
    return {
      bill: payload.bill,
      payments: Array.isArray(payload.payments) ? payload.payments : [],
      overrides: Array.isArray(payload.overrides) ? payload.overrides : [],
    };
  }
  return { bill: payload, payments: [], overrides: [] };
}

function closedMonthIn(d: AppData, userId: string, monthKeys: string[]): string | null {
  const closed = new Set((d.cycleMonths ?? []).filter((m) => m.isClosed && m.userId === userId).map((m) => m.monthKey));
  return [...new Set(monthKeys)].sort().find((key) => closed.has(key)) ?? null;
}

/** Closed months that would change if the bill went or came back: it has a record or an amount due there. */
function closedMonthsOf(d: AppData, { bill, payments, overrides }: CycleBillTrashPayload): string[] {
  const recorded = new Set([...payments, ...overrides.filter(changesMonth)].map((x) => x.monthKey));
  return (d.cycleMonths ?? [])
    .filter((m) => m.isClosed && m.userId === bill.userId)
    .map((m) => m.monthKey)
    .filter((key) => recorded.has(key) || computeBillStateWithCarry(bill, key, payments, undefined, overrides).totalDueMinor > 0)
    .sort();
}

/** Returns why the bill cannot be deleted right now, or null. */
export function cycleBillDeleteBlocker(d: AppData, billId: string): string | null {
  const bill = d.cycleBills?.find((b) => b.id === billId);
  if (!bill) return 'Bill not found';
  const closed = closedMonthsOf(d, {
    bill,
    payments: (d.cyclePayments ?? []).filter((p) => p.billId === billId),
    overrides: (d.cycleBillOverrides ?? []).filter((o) => o.billId === billId),
  });
  if (!closed.length) return null;
  const months = listMonths(closed);
  return closed.length === 1
    ? `This bill counts in ${months}, which is closed. Reopen ${months} before deleting the bill.`
    : `This bill counts in ${months}, which are closed. Reopen them before deleting the bill.`;
}

export function moveCycleBillToTrash(d: AppData, billId: string, deleteLinkedDebt: boolean): AppData {
  const bill = d.cycleBills?.find((b) => b.id === billId);
  if (!bill) return d;
  const payments = (d.cyclePayments ?? []).filter((p) => p.billId === billId);
  const overrides = (d.cycleBillOverrides ?? []).filter((o) => o.billId === billId);
  const trash: TrashRecord[] = [];
  let debts = d.debts;
  const linkedDebt = deleteLinkedDebt && bill.linkedDebtId ? d.debts.find((debt) => debt.id === bill.linkedDebtId) : undefined;
  if (linkedDebt) {
    debts = d.debts.filter((debt) => debt.id !== linkedDebt.id);
    trash.push(createTrashRecord('debt', linkedDebt, linkedDebt.id, linkedDebt.person, linkedDebt.currency));
  }
  const payload: CycleBillTrashPayload = { bill, payments, overrides };
  const subtitle = payments.length ? `${bill.currency} - ${payments.length} payment${payments.length === 1 ? '' : 's'}` : bill.currency;
  trash.push(createTrashRecord('cycle_bill', payload, bill.id, bill.name, subtitle));
  return {
    ...d,
    debts,
    cycleBills: (d.cycleBills ?? []).filter((b) => b.id !== billId),
    cyclePayments: (d.cyclePayments ?? []).filter((p) => p.billId !== billId),
    cycleBillOverrides: (d.cycleBillOverrides ?? []).filter((o) => o.billId !== billId),
    trash: [...d.trash, ...trash],
  };
}

const hasLinkedDebt = (d: AppData, bill: CycleBill) => d.debts.some((debt) => debt.id === bill.linkedDebtId);

function linkedDebtInTrash(d: AppData, bill: CycleBill): boolean {
  return purgeExpiredTrash(d.trash).some((x) => x.itemType === 'debt' && x.originalId === bill.linkedDebtId);
}

/** Returns why the bill cannot come back from Trash right now, or null. */
export function cycleBillRestoreBlocker(d: AppData, item: TrashRecord): string | null {
  const payload = readCycleBillTrashPayload(item.data);
  const { bill } = payload;
  if (bill.linkedDebtId && !hasLinkedDebt(d, bill) && linkedDebtInTrash(d, bill)) {
    return 'Restore the linked debt first; this bill needs it.';
  }
  const closed = closedMonthsOf(d, payload);
  if (!closed.length) return null;
  return `${listMonths(closed)} ${closed.length === 1 ? 'is closed. Reopen it' : 'are closed. Reopen them'} first to restore this bill.`;
}

export function restoreCycleBill(d: AppData, item: TrashRecord): AppData {
  const { bill, payments, overrides } = readCycleBillTrashPayload(item.data);
  if (d.cycleBills?.some((b) => b.id === bill.id)) return d;
  const paymentIds = new Set((d.cyclePayments ?? []).map((p) => p.id));
  const overrideIds = new Set((d.cycleBillOverrides ?? []).map((o) => o.id));
  // A debt deleted for good cannot be linked again; the bill comes back without it.
  const debtGone = Boolean(bill.linkedDebtId) && !hasLinkedDebt(d, bill) && !linkedDebtInTrash(d, bill);
  const restored = debtGone ? { ...bill, linkedDebtId: null } : bill;
  // Back to where it was: bills are kept oldest first.
  const bills = d.cycleBills ?? [];
  const at = bills.findIndex((b) => b.createdAt > bill.createdAt);
  return {
    ...d,
    cycleBills: at < 0 ? [...bills, restored] : [...bills.slice(0, at), restored, ...bills.slice(at)],
    cyclePayments: [...(d.cyclePayments ?? []), ...payments.filter((p) => !paymentIds.has(p.id))],
    cycleBillOverrides: [...(d.cycleBillOverrides ?? []), ...overrides.filter((o) => !overrideIds.has(o.id))],
    trash: d.trash.filter((x) => x.id !== item.id),
  };
}

/** True when the bill has another payment in the same month, so that month is already an installment. */
export function otherPaymentInMonth(d: AppData, payment: Pick<CyclePayment, 'id' | 'billId' | 'monthKey'>): boolean {
  return (d.cyclePayments ?? []).some((p) => p.id !== payment.id && p.billId === payment.billId && p.monthKey === payment.monthKey);
}

// Undo Paid keeps the payment (and its receipts) in Trash instead of deleting it.
export function moveCyclePaymentToTrash(d: AppData, paymentId: string): AppData {
  const payment = d.cyclePayments?.find((p) => p.id === paymentId);
  if (!payment) return d;
  const bill = d.cycleBills?.find((b) => b.id === payment.billId);
  const title = `${bill?.name ?? 'Bill'} - ${formatMoney(payment.amountMinor, payment.currency)}, ${payment.monthKey}`;
  return {
    ...d,
    // The month still counts as an installment while another payment for it remains.
    cycleBills: (d.cycleBills ?? []).map((b) => (
      b.id === payment.billId && b.installmentCount && b.completedInstallments > 0 && !otherPaymentInMonth(d, payment)
        ? { ...b, completedInstallments: b.completedInstallments - 1 }
        : b
    )),
    cyclePayments: (d.cyclePayments ?? []).filter((p) => p.id !== paymentId),
    trash: [...d.trash, createTrashRecord('cycle_payment', payment, payment.id, title, payment.monthKey)],
  };
}

/** Returns why this payment would pay money that is not owed, in its own month or in a later one that paid the rest, or null. */
export function paidTwiceBlocker(d: AppData, bill: CycleBill, payment: CyclePayment): string | null {
  const others = (d.cyclePayments ?? []).filter((p) => p.billId === bill.id && p.id !== payment.id);
  const together = [...others, payment];
  const overrides = d.cycleBillOverrides ?? [];
  const blocked = (monthKey: string, tooMuchMinor: number) => {
    const owedMinor = payment.amountMinor - tooMuchMinor;
    if (owedMinor > 0) return `This payment is more than the ${formatMoney(owedMinor, bill.currency)} still due on ${bill.name} for ${monthKey}.`;
    return `${bill.name} ${monthKey === payment.monthKey ? `is already paid for ${monthKey}` : `for ${payment.monthKey} was already paid in ${monthKey}`}. Undo that payment first.`;
  };

  let without = computeBillStateWithCarry(bill, payment.monthKey, others, undefined, overrides);
  let withIt = computeBillStateWithCarry(bill, payment.monthKey, together, undefined, overrides);
  // A month that charges nothing new takes any payment as its due, so it is held to what was owed.
  const chargesNothing = isMonthOff(bill, payment.monthKey) || isPastLastInstallment(bill, payment.monthKey);
  const owedMinor = chargesNothing ? withIt.carryInMinor || withIt.bill.expectedAmountMinor : withIt.totalDueMinor;
  if (withIt.totalPaidMinor > owedMinor) return blocked(payment.monthKey, withIt.totalPaidMinor - owedMinor);

  // The rest of this month went into the next ones. Where one of them paid it, less of it comes off there.
  const lessCarried = without.remainingMinor - withIt.remainingMinor;
  const lastPaid = others.reduce((last, p) => (p.monthKey > last ? p.monthKey : last), '');
  const later: string[] = [];
  for (let key = lastPaid; key > payment.monthKey; key = getPreviousMonthKey(key)) later.push(key);
  for (const key of later.reverse()) {
    without = computeBillMonthState(bill, key, others, without, undefined, overrides);
    withIt = computeBillMonthState(bill, key, together, withIt, undefined, overrides);
    const lessLeft = without.remainingMinor - withIt.remainingMinor;
    if (lessLeft < lessCarried) return blocked(key, lessCarried - lessLeft);
  }
  return null;
}

/** Returns why the payment cannot come back from Trash right now, or null. */
export function cyclePaymentRestoreBlocker(d: AppData, item: TrashRecord): string | null {
  const payment = item.data as CyclePayment;
  const bill = d.cycleBills?.find((b) => b.id === payment.billId);
  if (!bill) return 'Restore the bill first; this payment belongs to it.';
  if (bill.currency !== payment.currency) {
    return `This payment is in ${payment.currency}, but its bill now uses ${bill.currency}.`;
  }
  const closed = closedMonthIn(d, bill.userId, [payment.monthKey]);
  if (closed) return `${closed} is closed. Reopen it first to restore this payment.`;
  // Checked against the bill as the restore leaves it: a month skipped meanwhile is charged again.
  const after = restoreCyclePayment(d, item);
  const restored = after.cycleBills?.find((b) => b.id === bill.id) ?? bill;
  return paidTwiceBlocker(d, restored, payment) ?? closedMonthBlocker(d, after, bill.id);
}

export function cycleIncomeRestoreBlocker(d: AppData, item: TrashRecord): string | null {
  const income = item.data as CycleIncome;
  const closed = closedMonthIn(d, income.userId, [income.monthKey]);
  return closed && `${closed} is closed. Reopen it first to restore this income.`;
}

export function restoreCyclePayment(d: AppData, item: TrashRecord): AppData {
  const payment = item.data as CyclePayment;
  if (d.cyclePayments?.some((p) => p.id === payment.id)) return d;
  return {
    ...d,
    cycleBills: (d.cycleBills ?? []).map((b) => {
      if (b.id !== payment.billId) return b;
      // The month was skipped after this payment went to Trash, so it is charged again.
      const owed = computeBillStateWithCarry(b, payment.monthKey, d.cyclePayments ?? [], undefined, d.cycleBillOverrides).remainingMinor;
      const bill = payment.amountMinor > owed ? unskipMonth(b, payment.monthKey) : b;
      // Counts the installment again, the same way recording the payment did.
      return bill.installmentCount && !otherPaymentInMonth(d, payment) ? { ...bill, completedInstallments: bill.completedInstallments + 1 } : bill;
    }),
    cyclePayments: [...(d.cyclePayments ?? []), payment],
    trash: d.trash.filter((x) => x.id !== item.id),
  };
}

/** Bills that still point at this debt; the debt cannot go to Trash while any exist. */
export function billsLinkedToDebt(d: AppData, debtId: string): CycleBill[] {
  return (d.cycleBills ?? []).filter((b) => b.linkedDebtId === debtId);
}
