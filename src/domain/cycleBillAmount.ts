import { billStartMonth, computeBillStateWithCarry, getNextMonthKey, groupOfBill, type CycleBill, type CycleBillOverride } from './cycle';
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
