import { billStartMonth, computeBillStateWithCarry, getNextMonthKey, type CycleBill, type CycleBillOverride } from './cycle';
import { newId } from './ids';
import type { AppData } from './types';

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
    ...(own.get(monthKey) ?? { id: newId('bill_override'), userId: bill.userId, billId: bill.id, monthKey, createdAt: new Date().toISOString(), ...(bill.sample ? { sample: true } : {}) }),
    expectedAmountMinor: bill.expectedAmountMinor,
  }));
  if (!changed.length) return overrides;
  const ids = new Set(changed.map((o) => o.id));
  return [...overrides.filter((o) => !ids.has(o.id)), ...changed];
}
