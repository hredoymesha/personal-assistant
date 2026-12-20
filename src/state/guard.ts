import type { AppData } from '../domain/types';
import { validateAppData } from '../domain/validation';

/** A bill is counted once for each month it can carry over. */
const BILL_MONTHS = 1200;

/** Every total on screen adds up some of these amounts, so together they must stay an exact number. */
export function hasSafeTotals(d: AppData): boolean {
  const amounts = [
    ...[d.expenses, d.debts, d.walletEntries, d.walletTransfers, d.messExpenses, d.dailyExpenseEntries, d.cyclePayments ?? [], d.cycleIncomes ?? []]
      .flatMap((list) => list.map((x) => x.amountMinor)),
    ...d.goals.flatMap((g) => [g.targetMinor, g.savedMinor]),
    ...d.wallets.map((w) => Math.abs(w.openingBalanceMinor)),
    ...(d.cycleBills ?? []).map((b) => b.expectedAmountMinor * BILL_MONTHS),
    ...(d.cycleBillOverrides ?? []).map((o) => o.expectedAmountMinor ?? 0),
  ];
  return amounts.reduce((sum, amount) => sum + amount, 0) <= Number.MAX_SAFE_INTEGER;
}

/**
 * Applies a change only if the whole resulting dataset still validates, so the app never
 * saves something it would refuse to load on the next start or could not add up.
 */
export function guardedUpdate(before: AppData, fn: (d: AppData) => AppData): { ok: true; data: AppData } | { ok: false; error: string } {
  let after: AppData;
  try { after = fn(before); } catch (e) { return { ok: false, error: e instanceof Error ? e.message : 'Change failed' }; }
  const v = validateAppData(after);
  if (!v.ok) return { ok: false, error: v.error };
  if (!hasSafeTotals(v.value) && hasSafeTotals(before)) return { ok: false, error: 'That amount is too large.' };
  return { ok: true, data: v.value };
}
