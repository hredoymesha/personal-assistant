import { billStartMonth, getNextMonthKey, isMonthOff, type CycleBill, type CyclePayment } from './cycle';
import type { AppData } from './types';

function lastPaidMonth(bill: CycleBill, payments: CyclePayment[]): string {
  return payments.reduce((last, p) => (p.billId === bill.id && p.monthKey > last ? p.monthKey : last), '');
}

function monthsFrom(from: string, until: string): string[] {
  const months: string[] = [];
  for (let key = from; key < until; key = getNextMonthKey(key)) months.push(key);
  return months;
}

/** Pausing keeps paid months as they are, so it starts after the last payment when that is later. */
export function pauseStartMonth(bill: CycleBill, payments: CyclePayment[], monthKey: string): string {
  const last = lastPaidMonth(bill, payments);
  return last && last >= monthKey ? getNextMonthKey(last) : monthKey;
}

/** Older paused bills have no start month: count from the month after the last payment. */
export function fillPauseStart(bills: CycleBill[], payments: CyclePayment[]): CycleBill[] {
  return bills.map((bill) => (
    bill.isPaused && !bill.pausedFrom && bill.createdAt
      ? { ...bill, pausedFrom: pauseStartMonth(bill, payments, billStartMonth(bill)) }
      : bill
  ));
}

export function pauseBill(bill: CycleBill, payments: CyclePayment[], monthKey: string): CycleBill {
  return { ...bill, isPaused: true, pausedFrom: pauseStartMonth(bill, payments, monthKey) };
}

/** The bill runs again from this month; the paused months before it stay free. */
export function resumeBill(bill: CycleBill, monthKey: string): CycleBill {
  const paused = bill.isPaused ? monthsFrom(bill.pausedFrom ?? billStartMonth(bill), monthKey) : [];
  return {
    ...bill,
    isPaused: false,
    pausedFrom: null,
    skippedMonths: [...new Set([...(bill.skippedMonths ?? []), ...paused])].sort(),
  };
}

export function skipMonth(bill: CycleBill, monthKey: string): CycleBill {
  return { ...bill, skippedMonths: [...new Set([...(bill.skippedMonths ?? []), monthKey])].sort() };
}

/** Charges one month again and leaves the others skipped or paused. */
export function unskipMonth(bill: CycleBill, monthKey: string): CycleBill {
  if (!isMonthOff(bill, monthKey)) return bill;
  const charged = bill.isPaused && monthKey >= (bill.pausedFrom ?? '')
    ? { ...resumeBill(bill, monthKey), isPaused: true, pausedFrom: getNextMonthKey(monthKey) }
    : bill;
  return { ...charged, skippedMonths: (charged.skippedMonths ?? []).filter((key) => key !== monthKey) };
}

/** Returns why this month cannot be skipped, or null. */
export function skipBlocker(d: AppData, bill: CycleBill, monthKey: string): string | null {
  const paid = lastPaidMonth(bill, d.cyclePayments ?? []);
  return paid >= monthKey ? `${bill.name} already has a payment in ${paid}. Undo that payment first to skip ${monthKey}.` : null;
}

/** First closed month the change would reach, or null. */
export function closedMonthFrom(d: AppData, bill: CycleBill, monthKey: string): string | null {
  return (d.cycleMonths ?? [])
    .filter((m) => m.isClosed && m.userId === bill.userId && m.monthKey >= monthKey)
    .map((m) => m.monthKey).sort()[0] ?? null;
}
