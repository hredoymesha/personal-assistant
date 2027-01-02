import { billStartMonth, computeBillStateWithCarry, getNextMonthKey, getPreviousMonthKey, groupOfBill, isPastLastInstallment, type CycleBill, type CycleBillOverride } from './cycle';
import { isPaidByOther } from './cycleBillDebt';
import { newId } from './ids';
import type { AppData } from './types';

/** The bill's own record for a month, or a new one. */
function monthRecord(overrides: CycleBillOverride[], bill: CycleBill, monthKey: string): CycleBillOverride {
  return overrides.find((o) => o.billId === bill.id && o.monthKey === monthKey)
    ?? { id: newId('bill_override'), userId: bill.userId, billId: bill.id, monthKey, createdAt: new Date().toISOString(), ...(bill.sample ? { sample: true } : {}) };
}

function withRecords(overrides: CycleBillOverride[], changed: CycleBillOverride[]): CycleBillOverride[] {
  if (!changed.length) return overrides;
  const ids = new Set(changed.map((o) => o.id));
  return [...overrides.filter((o) => !ids.has(o.id)), ...changed];
}

/**
 * A new amount counts from the month it was edited in. Earlier months, closed months and months
 * already paid in full keep the old amount as their own, or a raised rent would leave them overdue.
 */
export function keepMonthAmounts(d: AppData, bill: CycleBill, fromMonth: string): CycleBillOverride[] {
  const overrides = d.cycleBillOverrides ?? [];
  const payments = (d.cyclePayments ?? []).filter((p) => p.billId === bill.id);
  const closed = (d.cycleMonths ?? []).filter((m) => m.isClosed && m.userId === bill.userId).map((m) => m.monthKey);
  const start = billStartMonth(bill);
  const keep = new Set(closed.filter((key) => key >= start));
  for (let key = start; key < fromMonth; key = getNextMonthKey(key)) keep.add(key);
  for (const { monthKey } of payments) {
    if (monthKey >= start && !computeBillStateWithCarry(bill, monthKey, payments, undefined, overrides).remainingMinor) keep.add(monthKey);
  }
  const own = new Map(overrides.filter((o) => o.billId === bill.id).map((o) => [o.monthKey, o]));
  const changed = [...keep].sort().filter((key) => own.get(key)?.expectedAmountMinor === undefined).map((monthKey): CycleBillOverride => ({
    ...monthRecord(overrides, bill, monthKey),
    expectedAmountMinor: bill.expectedAmountMinor,
  }));
  return withRecords(overrides, changed);
}

/** A bill moved to another group stays in the old one in the closed months that count it. */
export function keepClosedMonthGroups(d: AppData, bill: CycleBill): CycleBillOverride[] {
  const overrides = d.cycleBillOverrides ?? [];
  const group = groupOfBill(bill, d.cycleGroups ?? []);
  const changed = (d.cycleMonths ?? []).filter((m) => m.isClosed && m.userId === bill.userId)
    .filter((m) => computeBillStateWithCarry(bill, m.monthKey, d.cyclePayments ?? [], undefined, overrides).totalDueMinor > 0)
    .map((m) => monthRecord(overrides, bill, m.monthKey))
    .filter((o) => o.groupId === undefined)
    .map((o) => ({ ...o, groupId: group?.id ?? null, group: group?.name ?? null }));
  return withRecords(overrides, changed);
}

/** After the last installment there is no month left to take over, so a new payer takes the unpaid ones. */
function takeoverMonth(d: AppData, bill: CycleBill, after: CycleBill, fromMonth: string): string {
  const left = (key: string) => computeBillStateWithCarry(bill, key, d.cyclePayments ?? [], undefined, d.cycleBillOverrides).remainingMinor;
  if (!isPastLastInstallment(after, fromMonth) || !left(fromMonth)) return fromMonth;
  let first = fromMonth;
  while (first > billStartMonth(bill) && left(getPreviousMonthKey(first))) first = getPreviousMonthKey(first);
  return first;
}

/**
 * A new payer counts from the month it was edited in. Earlier and closed months keep the one they had,
 * and so does a later month that another person already paid: that one has a debt of its own.
 */
export function keepMonthPayers(d: AppData, bill: CycleBill, after: CycleBill, fromMonth: string): CycleBillOverride[] {
  const overrides = d.cycleBillOverrides ?? [];
  if (isPaidByOther(bill) === isPaidByOther(after)) return overrides;
  const closed = new Set((d.cycleMonths ?? []).filter((m) => m.isClosed && m.userId === bill.userId).map((m) => m.monthKey));
  const start = billStartMonth(bill);
  const from = takeoverMonth(d, bill, after, fromMonth);
  const keep = new Set([...closed].filter((key) => key >= start));
  for (let key = start; key < from; key = getNextMonthKey(key)) keep.add(key);
  const changed = [...keep].sort().map((key) => monthRecord(overrides, bill, key)).filter((o) => !o.paidBy)
    .map((o) => ({ ...o, paidBy: bill.paidBy ?? 'self', payerName: bill.payerName ?? null, linkedDebtId: bill.linkedDebtId ?? null }));
  return withRecords(overrides.flatMap((o) => {
    if (o.billId !== bill.id || o.monthKey < from || closed.has(o.monthKey) || !o.paidBy) return [o];
    if (isPaidByOther(after) && isPaidByOther(o)) return [o];
    const { paidBy: _paidBy, payerName: _payerName, linkedDebtId: _linkedDebtId, ...own } = o;
    return changesMonth(own) ? [own] : [];
  }), changed);
}

/** True when the record gives the month its own amount or group. */
export function changesMonth(o: CycleBillOverride): boolean {
  return o.expectedAmountMinor !== undefined || o.groupId !== undefined;
}

/** The recurring amount and group again. Who paid the month stays. */
export function recurringMonth(overrides: CycleBillOverride[], bill: CycleBill, monthKey: string): CycleBillOverride[] {
  return overrides.flatMap((o) => {
    if (o.billId !== bill.id || o.userId !== bill.userId || o.monthKey !== monthKey) return [o];
    const { expectedAmountMinor: _amount, groupId: _groupId, group: _group, ...own } = o;
    return own.paidBy ? [own] : [];
  });
}
