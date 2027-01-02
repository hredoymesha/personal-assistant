import { computeBillStateWithCarry } from './cycle';
import type { AppData } from './types';

/** Names up to three months; years of closed months would fill the screen. */
export function listMonths(months: string[]): string {
  const last = months[months.length - 1];
  if (months.length > 3) return `${months.length} months from ${months[0]} to ${last}`;
  return months.length === 1 ? last : `${months.slice(0, -1).join(', ')} and ${last}`;
}

/** Everything one bill adds to the sums of the given months. */
function billSums(d: AppData, billId: string, monthKeys: string[]): string[] {
  const bill = d.cycleBills?.find((b) => b.id === billId);
  if (!bill) return monthKeys.map(() => '0,0,0,0');
  const payments = (d.cyclePayments ?? []).filter((p) => p.billId === billId);
  const overrides = (d.cycleBillOverrides ?? []).filter((o) => o.billId === billId);
  return monthKeys.map((key) => {
    const s = computeBillStateWithCarry(bill, key, payments, undefined, overrides);
    return [s.expectedAmountMinor, s.carryInMinor, s.paidSelfMinor, s.paidExternalMinor].join();
  });
}

/**
 * Returns why a change of this bill cannot be saved, or null. What a month leaves unpaid goes on into
 * the next one, so a change in an open month can reach a closed month after it.
 */
export function closedMonthBlocker(before: AppData, after: AppData, billId: string, editing = false): string | null {
  const bill = [before, after].flatMap((d) => d.cycleBills ?? []).find((b) => b.id === billId);
  const closed = (before.cycleMonths ?? []).filter((m) => m.isClosed && m.userId === bill?.userId).map((m) => m.monthKey).sort();
  const was = billSums(before, billId, closed);
  const now = billSums(after, billId, closed);
  const months = closed.filter((_, i) => was[i] !== now[i]);
  if (!months.length) return null;
  const one = months.length === 1;
  return `This would change ${listMonths(months)}, which ${one ? 'is' : 'are'} closed. Reopen ${one ? 'it' : 'them'}${editing ? ', or pause this bill and add a new one' : ' first'}.`;
}
