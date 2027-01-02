/**
 * Money Cycle: monthly bills, payments, income and month totals.
 *
 * Amounts are integer minor units and currencies are never mixed. A partial payment carries
 * the rest into next month exactly once, and undoing a payment reverses it exactly. Bills can
 * be skipped or paused, and finish on their own after the last installment or end date.
 * Closed months are read-only.
 */

import { Minor, isKnownCurrency, sumMinor } from './money';
import { DateStr, addDays, isValidDateStr, toDateStr } from './dates';
import { Result } from './validation';

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const fail = (error: string): Result<never> => ({ ok: false, error });

export type BillType = 'fixed' | 'variable';
export type BillStatus = 'upcoming' | 'due' | 'paid' | 'overdue' | 'paused' | 'skipped' | 'completed';
export type BillPaidBy = 'self' | 'person' | 'lender' | 'credit';
export type RepayStatus = 'unpaid' | 'partial' | 'repaid';

/** Returns the shared currency for an aggregate, or null when it mixes currencies. */
export function getUniformCurrency(currencies: string[]): string | null {
  const first = currencies[0];
  if (!first || currencies.some((currency) => currency !== first)) return null;
  return first;
}

/** One amount that goes into a sum. */
export interface SumPart { currency: string; amountMinor: Minor }

/** The currency to show a sum in, or null when it mixes currencies. Parts of zero only decide when there is nothing else. */
export function sumCurrency(parts: SumPart[], fallback: string): string | null {
  const counted = parts.filter((part) => part.amountMinor !== 0);
  if (counted.length) return getUniformCurrency(counted.map((part) => part.currency));
  return getUniformCurrency(parts.map((part) => part.currency)) ?? fallback;
}

/** The currencies a sum has to be shown in, the default one first. */
export function sumCurrencies(parts: SumPart[], fallback: string): string[] {
  const single = sumCurrency(parts, fallback);
  if (single) return [single];
  return [...new Set(parts.filter((part) => part.amountMinor !== 0).map((part) => part.currency))]
    .sort((a, b) => Number(b === fallback) - Number(a === fallback) || a.localeCompare(b));
}

export interface CycleGroup {
  id: string;
  userId: string;
  name: string;
  sortOrder: number;
  sample?: boolean;
  createdAt: string;
}

export const DEFAULT_CYCLE_GROUP_NAMES = [
  'Room rent',
  'Home insurance',
  'Other insurance',
  'Electricity',
  'Heating',
  'Loan 1',
  'Loan 2',
  'Loan 3',
  'Loan 4',
  'Loan 5',
  'Loan 6',
  'Personal loans',
  'Bank loans',
  'Food',
  'Gym bills',
  'Wi-Fi bills',
  'Cosmetics and barber',
  'Internet tools',
  'Other bills',
] as const;

export interface CycleBill {
  id: string;
  userId: string;
  name: string;
  groupId?: string | null;
  group?: string | null;
  expectedAmountMinor: Minor;
  currency: string;
  dueDay: number; // 1-31
  dueDate?: DateStr | null;
  payee: string;
  isVariable: boolean;
  isPaused: boolean;
  /** First month the pause covers. */
  pausedFrom?: string | null;
  /** Months that cost nothing: skipped one by one, or passed while paused. */
  skippedMonths?: string[];
  autopay: boolean;
  installmentCount?: number | null;
  completedInstallments: number;
  endDate?: DateStr | null;
  paidBy?: BillPaidBy;
  payerName?: string | null;
  linkedDebtId?: string | null;
  repayDueDate?: DateStr | null;
  repayStatus?: RepayStatus;
  sample?: boolean;
  createdAt: string;
}

export interface CycleBillOverride {
  id: string;
  userId: string;
  billId: string;
  monthKey: string;
  expectedAmountMinor?: Minor;
  groupId?: string | null;
  group?: string | null;
  /** Who paid this month, kept when the bill got another payer later. */
  paidBy?: BillPaidBy;
  payerName?: string | null;
  linkedDebtId?: string | null;
  createdAt: string;
  sample?: boolean;
}

export interface CyclePayment {
  id: string;
  userId: string;
  billId: string;
  monthKey: string; // YYYY-MM
  amountMinor: Minor;
  currency: string;
  paidAt: string; // ISO
  walletId?: string | null;
  note?: string;
  sample?: boolean;
  createdAt: string;
}

export interface CycleIncome {
  id: string;
  userId: string;
  source: string;
  amountMinor: Minor;
  currency: string;
  monthKey: string; // YYYY-MM
  receivedAt: DateStr;
  isReceived: boolean;
  sample?: boolean;
  createdAt: string;
}

export interface CycleMonth {
  id: string;
  userId: string;
  monthKey: string; // YYYY-MM
  isClosed: boolean;
  closedAt?: string | null;
  notes?: string;
  sample?: boolean;
}

export type CycleMonthLockAction = 'closed' | 'reopened';

export interface CycleMonthLockEvent {
  id: string;
  userId: string;
  monthKey: string;
  action: CycleMonthLockAction;
  actor: 'local_owner';
  reason?: string;
  createdAt: string;
  sample?: boolean;
}

export interface BillMonthState {
  bill: CycleBill;
  monthKey: string;
  expectedAmountMinor: Minor;
  carryInMinor: Minor;
  totalDueMinor: Minor;
  totalPaidMinor: Minor;
  paidSelfMinor: Minor;
  paidExternalMinor: Minor;
  remainingMinor: Minor;
  status: BillStatus;
  computedDueDate: DateStr;
  isReminderDue: boolean;
  isOverdue: boolean;
}

export interface MonthSummary {
  monthKey: string;
  isClosed: boolean;
  totalExpectedBillsMinor: Minor;
  totalCarryInMinor: Minor;
  totalDueBillsMinor: Minor;
  totalPaidBillsMinor: Minor;
  totalPaidSelfMinor: Minor;
  totalPaidExternalMinor: Minor;
  totalRemainingBillsMinor: Minor;
  availableCashMinor: Minor;
  totalIncomeMinor: Minor;
  safeToSpendMinor: Minor;
  activeBillsCount: number;
  paidBillsCount: number;
  overdueBillsCount: number;
  parts: SumPart[];
}

/** What a bill puts in the sums of its month. */
export function billPart(state: BillMonthState): SumPart {
  return { currency: state.bill.currency, amountMinor: state.totalDueMinor || state.totalPaidMinor };
}

/** Pure helper to format a month key YYYY-MM */
export function formatMonthKey(year: number, month: number): string {
  const m = String(month).padStart(2, '0');
  return `${year}-${m}`;
}

/** Pure helper to get next month key */
export function getNextMonthKey(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  return m === 12 ? formatMonthKey(y + 1, 1) : formatMonthKey(y, m + 1);
}

/** Pure helper to get previous month key */
export function getPreviousMonthKey(monthKey: string): string {
  const [yearStr, monthStr] = monthKey.split('-');
  let y = parseInt(yearStr, 10);
  let m = parseInt(monthStr, 10);
  m -= 1;
  if (m < 1) {
    m = 12;
    y -= 1;
  }
  return formatMonthKey(y, m);
}

/** Whole months from one month key to another. */
function monthsBetween(from: string, to: string): number {
  const [fromYear, fromMonth] = from.split('-').map(Number);
  const [toYear, toMonth] = to.split('-').map(Number);
  return (toYear - fromYear) * 12 + (toMonth - fromMonth);
}

/** Month the bill was added, on the phone's own calendar; createdAt is stored in UTC. */
export function billStartMonth(bill: Pick<CycleBill, 'createdAt'>): string {
  const added = new Date(bill.createdAt);
  if (!bill.createdAt.includes('T') || Number.isNaN(added.getTime())) return bill.createdAt.slice(0, 7);
  return toDateStr(added).slice(0, 7);
}

/** False for months before the bill was added. */
export function hasBillStarted(bill: Pick<CycleBill, 'createdAt'>, monthKey: string): boolean {
  return !bill.createdAt || monthKey >= billStartMonth(bill);
}

type BillMonthsOff = Pick<CycleBill, 'isPaused' | 'pausedFrom' | 'skippedMonths'>;

/** True when the bill costs nothing new this month: skipped, or paused by then. */
export function isMonthOff(bill: BillMonthsOff, monthKey: string): boolean {
  return Boolean(bill.skippedMonths?.includes(monthKey)) || isMonthPaused(bill, monthKey);
}

export function isMonthPaused(bill: BillMonthsOff, monthKey: string): boolean {
  return bill.isPaused && monthKey >= (bill.pausedFrom ?? '');
}

/** Months off from start up to, not including, monthKey. */
function monthsOffBefore(bill: BillMonthsOff, start: string, monthKey: string): number {
  const pausedFrom = bill.isPaused ? bill.pausedFrom ?? '' : monthKey;
  const firstPaused = pausedFrom > start ? pausedFrom : start;
  const skipped = new Set(bill.skippedMonths?.filter((key) => key >= start && key < monthKey && key < firstPaused));
  return skipped.size + Math.max(0, monthsBetween(firstPaused, monthKey));
}

/**
 * True once every installment month has gone by; one falls due each month from the month the bill
 * was added. A skipped or paused month moves the plan one month on.
 */
export function isPastLastInstallment(bill: Pick<CycleBill, 'createdAt' | 'installmentCount'> & BillMonthsOff, monthKey: string): boolean {
  if (!bill.installmentCount || !bill.createdAt) return false;
  const start = billStartMonth(bill);
  return monthsBetween(start, monthKey) - monthsOffBefore(bill, start, monthKey) >= bill.installmentCount;
}

/** Pure helper to compute actual due date string for a given month and dueDay */
export function computeDueDateStr(monthKey: string, dueDay: number): DateStr {
  const [yearStr, monthStr] = monthKey.split('-');
  const y = parseInt(yearStr, 10);
  const m = parseInt(monthStr, 10);
  // Cap at max days in that month (e.g. Feb 28/29, Apr 30)
  const daysInMonth = new Date(y, m, 0).getDate();
  const cappedDay = Math.min(Math.max(1, dueDay), daysInMonth);
  const d = String(cappedDay).padStart(2, '0');
  return `${monthKey}-${d}` as DateStr;
}

/** This month's due date when it is already behind today, so a bill added now starts overdue. */
export function dueDatePassedThisMonth(dueDay: number, today: DateStr): DateStr | null {
  const due = computeDueDateStr(today.slice(0, 7), dueDay);
  return due < today ? due : null;
}

/** Own-property validation for currency codes */
export function validateCurrency(currency: unknown, custom: readonly string[] = []): Result<string> {
  if (typeof currency !== 'string' || !currency) {
    return fail('Currency must be a non-empty string');
  }
  if (!isKnownCurrency(currency, custom)) {
    return fail(`Currency '${currency}' is not supported`);
  }
  return ok(currency);
}

/** Validates a CycleGroup */
export function validateCycleGroup(v: unknown): Result<CycleGroup> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) {
    return fail('CycleGroup must be an object');
  }
  const g = v as Record<string, unknown>;
  if (typeof g.id !== 'string' || !g.id.trim()) return fail('Group id is required');
  if (typeof g.userId !== 'string' || !g.userId.trim()) return fail('Group userId is required');
  if (typeof g.name !== 'string' || !g.name.trim()) return fail('Group name is required');
  if (typeof g.sortOrder !== 'number' || !Number.isInteger(g.sortOrder) || g.sortOrder < 0) {
    return fail('sortOrder must be a non-negative integer');
  }
  return ok(v as CycleGroup);
}

/** Validates a CycleBill */
export function validateCycleBill(v: unknown, custom: readonly string[] = []): Result<CycleBill> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) {
    return fail('CycleBill must be an object');
  }
  const b = v as Record<string, unknown>;
  if (typeof b.id !== 'string' || !b.id.trim()) return fail('Bill id is required');
  if (typeof b.userId !== 'string' || !b.userId.trim()) return fail('Bill userId is required');
  if (typeof b.name !== 'string' || !b.name.trim()) return fail('Bill name is required');
  if (b.groupId !== undefined && b.groupId !== null && typeof b.groupId !== 'string') {
    return fail('Bill groupId must be a string or null');
  }
  if (b.group !== undefined && b.group !== null && typeof b.group !== 'string') {
    return fail('Bill group must be a string or null');
  }
  if (typeof b.expectedAmountMinor !== 'number' || !Number.isSafeInteger(b.expectedAmountMinor) || b.expectedAmountMinor <= 0) {
    return fail('Bill expected amount must be a positive safe integer minor unit');
  }
  const curr = validateCurrency(b.currency, custom);
  if (!curr.ok) return curr;
  if (typeof b.dueDay !== 'number' || b.dueDay < 1 || b.dueDay > 31) {
    return fail('Bill due day must be between 1 and 31');
  }
  if (typeof b.isPaused !== 'boolean') return fail('isPaused must be boolean');
  const isMonthKey = (key: unknown) => typeof key === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(key);
  if (b.pausedFrom !== undefined && b.pausedFrom !== null && !isMonthKey(b.pausedFrom)) {
    return fail('pausedFrom must be YYYY-MM or null');
  }
  if (b.skippedMonths !== undefined && !(Array.isArray(b.skippedMonths) && b.skippedMonths.every(isMonthKey))) {
    return fail('skippedMonths must be a list of YYYY-MM');
  }
  if (typeof b.completedInstallments !== 'number' || !Number.isSafeInteger(b.completedInstallments) || b.completedInstallments < 0) {
    return fail('completedInstallments must be non-negative integer');
  }
  const payer = validatePayer(b);
  if (!payer.ok) return payer;
  if (b.repayDueDate !== undefined && b.repayDueDate !== null && !isValidDateStr(b.repayDueDate)) {
    return fail('repayDueDate must be a valid date or null');
  }
  if (b.repayStatus !== undefined && b.repayStatus !== null) {
    if (!['unpaid', 'partial', 'repaid'].includes(b.repayStatus as string)) {
      return fail('Invalid repayStatus option');
    }
  }
  return ok(v as CycleBill);
}

function validatePayer(v: Record<string, unknown>): Result<null> {
  if (v.paidBy !== undefined && v.paidBy !== null) {
    if (!['self', 'person', 'lender', 'credit'].includes(v.paidBy as string)) {
      return fail('Invalid paidBy option');
    }
  }
  if (v.payerName !== undefined && v.payerName !== null && typeof v.payerName !== 'string') {
    return fail('payerName must be a string or null');
  }
  if (v.linkedDebtId !== undefined && v.linkedDebtId !== null && typeof v.linkedDebtId !== 'string') {
    return fail('linkedDebtId must be a string or null');
  }
  return ok(null);
}

export function validateCycleBillOverride(v: unknown): Result<CycleBillOverride> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return fail('CycleBillOverride must be an object');
  const o = v as Record<string, unknown>;
  if (typeof o.id !== 'string' || !o.id.trim()) return fail('Override id is required');
  if (typeof o.userId !== 'string' || !o.userId.trim()) return fail('Override userId is required');
  if (typeof o.billId !== 'string' || !o.billId.trim()) return fail('Override billId is required');
  if (typeof o.monthKey !== 'string' || !/^\d{4}-\d{2}$/.test(o.monthKey)) return fail('Override monthKey must be YYYY-MM');
  if (o.expectedAmountMinor !== undefined &&
    (typeof o.expectedAmountMinor !== 'number' || !Number.isSafeInteger(o.expectedAmountMinor) || o.expectedAmountMinor <= 0)) {
    return fail('Override amount must be a positive safe integer minor unit');
  }
  if (o.groupId !== undefined && o.groupId !== null && typeof o.groupId !== 'string') return fail('Override groupId must be a string or null');
  if (o.group !== undefined && o.group !== null && typeof o.group !== 'string') return fail('Override group must be a string or null');
  const payer = validatePayer(o);
  if (!payer.ok) return payer;
  return ok(v as CycleBillOverride);
}

/** Fills in groupId and paidBy on older bills (paidBy defaults to 'self'). Returns new objects. */
export function backfillBillGroupIds(bills: CycleBill[], groups: CycleGroup[]): CycleBill[] {
  if (!bills || bills.length === 0) return bills ?? [];

  return bills.map((bill) => {
    let updated = bill;
    if (!updated.paidBy) {
      updated = { ...updated, paidBy: 'self' };
    }
    if (updated.groupId) return updated;
    if (!updated.group || !updated.group.trim()) return updated;

    const matched = (groups || []).find(
      (g) => g.userId === updated.userId && g.name.toLowerCase() === updated.group!.trim().toLowerCase()
    );
    if (matched) {
      return { ...updated, groupId: matched.id };
    }
    return updated;
  });
}

/** The group a bill is listed under. A groupId whose group is gone falls back to the group's name. */
export function groupOfBill(bill: Pick<CycleBill, 'groupId' | 'group'>, groups: CycleGroup[]): CycleGroup | null {
  const name = bill.group?.trim().toLowerCase();
  return groups.find((g) => g.id === bill.groupId) ?? (name ? groups.find((g) => g.name.toLowerCase() === name) : undefined) ?? null;
}

/** Group name for a bill: the group its groupId points to, else the old free-text group. */
export function resolveBillGroupName(bill: CycleBill, groups: CycleGroup[]): string | null {
  if (bill.groupId) {
    const matched = groups.find((g) => g.id === bill.groupId);
    if (matched) return matched.name;
  }
  return bill.group && bill.group.trim() ? bill.group.trim() : null;
}

/** Validates a CyclePayment */
export function validateCyclePayment(v: unknown, custom: readonly string[] = []): Result<CyclePayment> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) {
    return fail('CyclePayment must be an object');
  }
  const p = v as Record<string, unknown>;
  if (typeof p.id !== 'string' || !p.id.trim()) return fail('Payment id is required');
  if (typeof p.userId !== 'string' || !p.userId.trim()) return fail('Payment userId is required');
  if (typeof p.billId !== 'string' || !p.billId.trim()) return fail('Payment billId is required');
  if (typeof p.amountMinor !== 'number' || !Number.isSafeInteger(p.amountMinor) || p.amountMinor <= 0) {
    return fail('Payment amount must be a positive safe integer minor unit');
  }
  const curr = validateCurrency(p.currency, custom);
  if (!curr.ok) return curr;
  if (typeof p.monthKey !== 'string' || !/^\d{4}-\d{2}$/.test(p.monthKey)) {
    return fail('Payment monthKey must be in YYYY-MM format');
  }
  return ok(v as CyclePayment);
}

/** Validates a CycleIncome */
export function validateCycleIncome(v: unknown, custom: readonly string[] = []): Result<CycleIncome> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) {
    return fail('CycleIncome must be an object');
  }
  const inc = v as Record<string, unknown>;
  if (typeof inc.id !== 'string' || !inc.id.trim()) return fail('Income id is required');
  if (typeof inc.userId !== 'string' || !inc.userId.trim()) return fail('Income userId is required');
  if (typeof inc.source !== 'string' || !inc.source.trim()) return fail('Income source is required');
  if (typeof inc.amountMinor !== 'number' || !Number.isSafeInteger(inc.amountMinor) || inc.amountMinor <= 0) {
    return fail('Income amount must be a positive safe integer minor unit');
  }
  const curr = validateCurrency(inc.currency, custom);
  if (!curr.ok) return curr;
  if (typeof inc.monthKey !== 'string' || !/^\d{4}-\d{2}$/.test(inc.monthKey)) {
    return fail('Income monthKey must be in YYYY-MM format');
  }
  return ok(v as CycleIncome);
}

/** Validates a CycleMonth */
export function validateCycleMonth(v: unknown): Result<CycleMonth> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) {
    return fail('CycleMonth must be an object');
  }
  const m = v as Record<string, unknown>;
  if (typeof m.id !== 'string' || !m.id.trim()) return fail('Month id is required');
  if (typeof m.userId !== 'string' || !m.userId.trim()) return fail('Month userId is required');
  if (typeof m.monthKey !== 'string' || !/^\d{4}-\d{2}$/.test(m.monthKey)) {
    return fail('Month monthKey must be in YYYY-MM format');
  }
  if (typeof m.isClosed !== 'boolean') return fail('isClosed must be boolean');
  return ok(v as CycleMonth);
}

export function validateCycleMonthLockEvent(v: unknown): Result<CycleMonthLockEvent> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return fail('CycleMonthLockEvent must be an object');
  const e = v as Record<string, unknown>;
  if (typeof e.id !== 'string' || !e.id.trim()) return fail('Lock event id is required');
  if (typeof e.userId !== 'string' || !e.userId.trim()) return fail('Lock event userId is required');
  if (typeof e.monthKey !== 'string' || !/^\d{4}-\d{2}$/.test(e.monthKey)) return fail('Lock event monthKey must be YYYY-MM');
  if (e.action !== 'closed' && e.action !== 'reopened') return fail('Invalid lock event action');
  if (e.actor !== 'local_owner') return fail('Invalid lock event actor');
  if (e.reason !== undefined && typeof e.reason !== 'string') return fail('Lock event reason must be text');
  return ok(v as CycleMonthLockEvent);
}

/** Computes single bill state in a target month with carry_in liability support */
export function computeBillMonthState(
  bill: CycleBill,
  monthKey: string,
  payments: CyclePayment[],
  previousMonthState?: BillMonthState | null,
  today: DateStr = toDateStr(new Date()),
  overrides: CycleBillOverride[] = [],
): BillMonthState {
  const override = overrides.find((item) => item.billId === bill.id && item.userId === bill.userId && item.monthKey === monthKey);
  const effectiveBill = override ? {
    ...bill,
    ...(override.expectedAmountMinor !== undefined ? { expectedAmountMinor: override.expectedAmountMinor } : {}),
    ...(override.groupId !== undefined ? { groupId: override.groupId } : {}),
    ...(override.group !== undefined ? { group: override.group } : {}),
    ...(override.paidBy ? { paidBy: override.paidBy, payerName: override.payerName ?? null, linkedDebtId: override.linkedDebtId ?? null } : {}),
  } : bill;
  bill = effectiveBill;
  const computedDueDate = computeDueDateStr(monthKey, bill.dueDay);

  // If bill was created in a future month relative to monthKey, it was not yet active
  if (!hasBillStarted(bill, monthKey)) {
    return {
      bill,
      monthKey,
      expectedAmountMinor: 0,
      carryInMinor: 0,
      totalDueMinor: 0,
      totalPaidMinor: 0,
      paidSelfMinor: 0,
      paidExternalMinor: 0,
      remainingMinor: 0,
      status: 'completed',
      computedDueDate,
      isReminderDue: false,
      isOverdue: false,
    };
  }

  const carryInMinor = previousMonthState ? previousMonthState.remainingMinor : 0;
  const billPayments = payments.filter((p) => p.billId === bill.id);
  const billPaymentsThisMonth = billPayments.filter((p) => p.monthKey === monthKey);
  const recordedPaidMinor = sumMinor(billPaymentsThisMonth.map((p) => p.amountMinor));

  // After the last installment only the unpaid balance carries on. A bill with no payment records
  // can still be finished by its stored count.
  const installmentsOver = isPastLastInstallment(bill, monthKey) ||
    Boolean(bill.installmentCount && billPayments.length === 0 && bill.completedInstallments >= bill.installmentCount);
  if (installmentsOver && !carryInMinor && !recordedPaidMinor) {
    return {
      bill,
      monthKey,
      expectedAmountMinor: 0,
      carryInMinor: 0,
      totalDueMinor: 0,
      totalPaidMinor: 0,
      paidSelfMinor: 0,
      paidExternalMinor: 0,
      remainingMinor: 0,
      status: 'completed',
      computedDueDate,
      isReminderDue: false,
      isOverdue: false,
    };
  }

  // Check end-date expiration
  if (bill.endDate && bill.endDate.slice(0, 7) < monthKey) {
    return {
      bill,
      monthKey,
      expectedAmountMinor: 0,
      carryInMinor: 0,
      totalDueMinor: 0,
      totalPaidMinor: 0,
      paidSelfMinor: 0,
      paidExternalMinor: 0,
      remainingMinor: 0,
      status: 'completed',
      computedDueDate,
      isReminderDue: false,
      isOverdue: false,
    };
  }

  // A month that charges nothing new still keeps any money paid in it beyond the balance.
  const monthOff = isMonthOff(bill, monthKey);
  const expectedAmountMinor = monthOff || installmentsOver ? Math.max(0, recordedPaidMinor - carryInMinor) : bill.expectedAmountMinor;
  const totalDueMinor = sumMinor([expectedAmountMinor, carryInMinor]);

  const isExternalPaid = Boolean(bill.paidBy && bill.paidBy !== 'self');

  let paidSelfMinor = 0;
  let paidExternalMinor = 0;
  let totalPaidMinor = 0;

  if (isExternalPaid) {
    paidSelfMinor = recordedPaidMinor;
    // The payer covers this month; what was unpaid before someone else took over is still mine.
    paidExternalMinor = Math.max(0, expectedAmountMinor - Math.max(0, recordedPaidMinor - carryInMinor));
    totalPaidMinor = sumMinor([paidSelfMinor, paidExternalMinor]);
  } else {
    paidSelfMinor = Math.min(totalDueMinor, recordedPaidMinor);
    paidExternalMinor = 0;
    totalPaidMinor = recordedPaidMinor;
  }

  const remainingMinor = Math.max(0, totalDueMinor - totalPaidMinor);

  let status: BillStatus;
  if (monthOff && !recordedPaidMinor && !remainingMinor) {
    status = isMonthPaused(bill, monthKey) ? 'paused' : 'skipped';
  } else if (isMonthPaused(bill, monthKey) && remainingMinor) {
    // Older unpaid months stay owed, without reminders while the bill is paused.
    status = 'paused';
  } else if (remainingMinor === 0) {
    status = 'paid';
  } else if (today > computedDueDate) {
    status = 'overdue';
  } else {
    // 3-day reminder window
    // Plain calendar arithmetic: going through Date and toISOString shifted the window by a day east of UTC.
    if (today >= addDays(computedDueDate, -3)) {
      status = 'due';
    } else {
      status = 'upcoming';
    }
  }

  const isOverdue = status === 'overdue';
  const isReminderDue = status === 'due' || status === 'overdue';

  return {
    bill,
    monthKey,
    expectedAmountMinor,
    carryInMinor,
    totalDueMinor,
    totalPaidMinor,
    paidSelfMinor,
    paidExternalMinor,
    remainingMinor,
    status,
    computedDueDate,
    isReminderDue,
    isOverdue,
  };
}

/**
 * Bill state for a month with everything still unpaid from earlier months carried in, counted
 * from the month the bill was added.
 */
export function computeBillStateWithCarry(
  bill: CycleBill,
  monthKey: string,
  payments: CyclePayment[],
  today: DateStr = toDateStr(new Date()),
  overrides: CycleBillOverride[] = [],
): BillMonthState {
  const firstMonth = bill.createdAt ? billStartMonth(bill) : monthKey;
  const earlier: string[] = [];
  for (let key = getPreviousMonthKey(monthKey); key >= firstMonth && earlier.length < 600; key = getPreviousMonthKey(key)) earlier.unshift(key);
  const billPayments = payments.filter((p) => p.billId === bill.id);
  let previous: BillMonthState | null = null;
  for (const key of earlier) previous = computeBillMonthState(bill, key, billPayments, previous, today, overrides);
  return computeBillMonthState(bill, monthKey, billPayments, previous, today, overrides);
}

/** Computes entire month summary and safe-to-spend */
export function computeMonthSummary(
  monthKey: string,
  userId: string,
  bills: CycleBill[],
  payments: CyclePayment[],
  incomes: CycleIncome[],
  months: CycleMonth[],
  previousMonthSummary?: MonthSummary | null,
  today: DateStr = toDateStr(new Date()),
  overrides: CycleBillOverride[] = [],
): MonthSummary {
  // Only this user's records
  const userBills = bills.filter((b) => b.userId === userId);
  const userPayments = payments.filter((p) => p.userId === userId);
  const userIncomes = incomes.filter((i) => i.userId === userId && i.monthKey === monthKey);
  const monthRecord = months.find((m) => m.userId === userId && m.monthKey === monthKey);
  const isClosed = monthRecord?.isClosed ?? false;

  let totalExpectedBillsMinor = 0;
  let totalCarryInMinor = 0;
  let totalDueBillsMinor = 0;
  let totalPaidBillsMinor = 0;
  let totalPaidSelfMinor = 0;
  let totalPaidExternalMinor = 0;
  let totalRemainingBillsMinor = 0;
  let activeBillsCount = 0;
  let paidBillsCount = 0;
  let overdueBillsCount = 0;
  const parts: SumPart[] = [...userIncomes];

  for (const bill of userBills) {
    const state = computeBillStateWithCarry(bill, monthKey, userPayments, today, overrides);
    parts.push(billPart(state));

    if (state.status !== 'completed') {
      activeBillsCount++;
      totalExpectedBillsMinor = sumMinor([totalExpectedBillsMinor, state.expectedAmountMinor]);
      totalCarryInMinor = sumMinor([totalCarryInMinor, state.carryInMinor]);
      totalDueBillsMinor = sumMinor([totalDueBillsMinor, state.totalDueMinor]);
      totalPaidBillsMinor = sumMinor([totalPaidBillsMinor, state.totalPaidMinor]);
      totalPaidSelfMinor = sumMinor([totalPaidSelfMinor, state.paidSelfMinor]);
      totalPaidExternalMinor = sumMinor([totalPaidExternalMinor, state.paidExternalMinor]);
      totalRemainingBillsMinor = sumMinor([totalRemainingBillsMinor, state.remainingMinor]);

      if (state.status === 'paid') paidBillsCount++;
      if (state.status === 'overdue') overdueBillsCount++;
    }
  }

  const totalIncomeMinor = sumMinor(userIncomes.map((inc) => inc.amountMinor));

  // Available cash after bills paid by self so far this month (income - paidSelfThisMonth)
  const availableCashMinor = sumMinor([totalIncomeMinor, -totalPaidSelfMinor]);

  // Safe-to-spend: Total income minus total monthly liabilities (expected + carry-in)
  // i.e. availableCashMinor - totalRemainingBillsMinor - totalPaidExternalMinor = income - totalDueBillsMinor
  const safeToSpendMinor = sumMinor([totalIncomeMinor, -totalDueBillsMinor]);

  return {
    monthKey,
    isClosed,
    totalExpectedBillsMinor,
    totalCarryInMinor,
    totalDueBillsMinor,
    totalPaidBillsMinor,
    totalPaidSelfMinor,
    totalPaidExternalMinor,
    totalRemainingBillsMinor,
    availableCashMinor,
    totalIncomeMinor,
    safeToSpendMinor,
    activeBillsCount,
    paidBillsCount,
    overdueBillsCount,
    parts,
  };
}

export type BillFilterType = 'All' | 'Unpaid' | 'Paid' | 'Overdue' | 'Carried';

export interface GroupMonthSummary {
  group: CycleGroup | null;
  groupId: string | null;
  groupName: string;
  sortOrder: number;
  billStates: BillMonthState[];
  totalExpectedMinor: Minor;
  totalCarryInMinor: Minor;
  totalDueMinor: Minor;
  totalPaidMinor: Minor;
  totalPaidSelfMinor: Minor;
  totalPaidExternalMinor: Minor;
  totalRemainingMinor: Minor;
  activeBillsCount: number;
  paidBillsCount: number;
  overdueBillsCount: number;
}

export interface GroupedMonthSheet {
  monthKey: string;
  isClosed: boolean;
  groups: GroupMonthSummary[];
  monthTotal: {
    totalExpectedMinor: Minor;
    totalCarryInMinor: Minor;
    totalDueMinor: Minor;
    totalPaidMinor: Minor;
    totalPaidSelfMinor: Minor;
    totalPaidExternalMinor: Minor;
    totalRemainingMinor: Minor;
    carryOutMinor: Minor;
    activeBillsCount: number;
    paidBillsCount: number;
    overdueBillsCount: number;
  };
}

export function filterBillStates(states: BillMonthState[], filter: BillFilterType): BillMonthState[] {
  if (filter === 'All') return states;
  if (filter === 'Unpaid') return states.filter((s) => s.status !== 'completed' && s.status !== 'paid' && s.remainingMinor > 0);
  if (filter === 'Paid') return states.filter((s) => s.status === 'paid');
  if (filter === 'Overdue') return states.filter((s) => s.status === 'overdue' || (s.isOverdue && s.remainingMinor > 0));
  if (filter === 'Carried') return states.filter((s) => s.carryInMinor > 0);
  return states;
}

/**
 * Bills for one month, grouped; a bill appears from the month it was added. Groups follow
 * sortOrder, with "No group" last. The month total is the sum of the group subtotals, so the two
 * can't disagree.
 */
export function computeGroupedMonthSheet(
  monthKey: string,
  userId: string,
  bills: CycleBill[],
  groups: CycleGroup[],
  payments: CyclePayment[],
  months: CycleMonth[],
  today: DateStr = toDateStr(new Date()),
  overrides: CycleBillOverride[] = [],
): GroupedMonthSheet {
  const userBills = backfillBillGroupIds(bills.filter((b) => b.userId === userId && hasBillStarted(b, monthKey)), groups);
  const userGroups = groups.filter((g) => g.userId === userId).slice().sort((a, b) => a.sortOrder - b.sortOrder);
  const userPayments = payments.filter((p) => p.userId === userId);
  const monthRecord = months.find((m) => m.userId === userId && m.monthKey === monthKey);
  const isClosed = monthRecord?.isClosed ?? false;

  // A state's bill carries this month's own amount and group.
  const statesByGroupId = new Map<string | null, BillMonthState[]>();
  for (const bill of userBills) {
    const state = computeBillStateWithCarry(bill, monthKey, userPayments, today, overrides);
    const groupId = groupOfBill(state.bill, userGroups)?.id ?? null;
    statesByGroupId.set(groupId, [...(statesByGroupId.get(groupId) ?? []), state]);
  }

  const groupSummaries: GroupMonthSummary[] = [];

  // Custom groups in sortOrder
  for (const g of userGroups) {
    const billStates = statesByGroupId.get(g.id) ?? [];

    let totalExpectedMinor = 0;
    let totalCarryInMinor = 0;
    let totalDueMinor = 0;
    let totalPaidMinor = 0;
    let totalPaidSelfMinor = 0;
    let totalPaidExternalMinor = 0;
    let totalRemainingMinor = 0;
    let activeBillsCount = 0;
    let paidBillsCount = 0;
    let overdueBillsCount = 0;

    for (const st of billStates) {
      if (st.status !== 'completed') {
        activeBillsCount++;
        totalExpectedMinor = sumMinor([totalExpectedMinor, st.expectedAmountMinor]);
        totalCarryInMinor = sumMinor([totalCarryInMinor, st.carryInMinor]);
        totalDueMinor = sumMinor([totalDueMinor, st.totalDueMinor]);
        totalPaidMinor = sumMinor([totalPaidMinor, st.totalPaidMinor]);
        totalPaidSelfMinor = sumMinor([totalPaidSelfMinor, st.paidSelfMinor]);
        totalPaidExternalMinor = sumMinor([totalPaidExternalMinor, st.paidExternalMinor]);
        totalRemainingMinor = sumMinor([totalRemainingMinor, st.remainingMinor]);
        if (st.status === 'paid') paidBillsCount++;
        if (st.status === 'overdue') overdueBillsCount++;
      }
    }

    groupSummaries.push({
      group: g,
      groupId: g.id,
      groupName: g.name,
      sortOrder: g.sortOrder,
      billStates,
      totalExpectedMinor,
      totalCarryInMinor,
      totalDueMinor,
      totalPaidMinor,
      totalPaidSelfMinor,
      totalPaidExternalMinor,
      totalRemainingMinor,
      activeBillsCount,
      paidBillsCount,
      overdueBillsCount,
    });
  }

  // 'No group' last
  const noGroupBillStates = statesByGroupId.get(null) ?? [];
  let ngExpected = 0;
  let ngCarryIn = 0;
  let ngDue = 0;
  let ngPaid = 0;
  let ngPaidSelf = 0;
  let ngPaidExternal = 0;
  let ngRemaining = 0;
  let ngActive = 0;
  let ngPaidCount = 0;
  let ngOverdueCount = 0;

  for (const st of noGroupBillStates) {
    if (st.status !== 'completed') {
      ngActive++;
      ngExpected = sumMinor([ngExpected, st.expectedAmountMinor]);
      ngCarryIn = sumMinor([ngCarryIn, st.carryInMinor]);
      ngDue = sumMinor([ngDue, st.totalDueMinor]);
      ngPaid = sumMinor([ngPaid, st.totalPaidMinor]);
      ngPaidSelf = sumMinor([ngPaidSelf, st.paidSelfMinor]);
      ngPaidExternal = sumMinor([ngPaidExternal, st.paidExternalMinor]);
      ngRemaining = sumMinor([ngRemaining, st.remainingMinor]);
      if (st.status === 'paid') ngPaidCount++;
      if (st.status === 'overdue') ngOverdueCount++;
    }
  }

  groupSummaries.push({
    group: null,
    groupId: null,
    groupName: 'No group',
    sortOrder: userGroups.length,
    billStates: noGroupBillStates,
    totalExpectedMinor: ngExpected,
    totalCarryInMinor: ngCarryIn,
    totalDueMinor: ngDue,
    totalPaidMinor: ngPaid,
    totalPaidSelfMinor: ngPaidSelf,
    totalPaidExternalMinor: ngPaidExternal,
    totalRemainingMinor: ngRemaining,
    activeBillsCount: ngActive,
    paidBillsCount: ngPaidCount,
    overdueBillsCount: ngOverdueCount,
  });

  // Month total straight from the group subtotals
  const monthTotal = {
    totalExpectedMinor: 0,
    totalCarryInMinor: 0,
    totalDueMinor: 0,
    totalPaidMinor: 0,
    totalPaidSelfMinor: 0,
    totalPaidExternalMinor: 0,
    totalRemainingMinor: 0,
    carryOutMinor: 0,
    activeBillsCount: 0,
    paidBillsCount: 0,
    overdueBillsCount: 0,
  };

  for (const gs of groupSummaries) {
    monthTotal.totalExpectedMinor = sumMinor([monthTotal.totalExpectedMinor, gs.totalExpectedMinor]);
    monthTotal.totalCarryInMinor = sumMinor([monthTotal.totalCarryInMinor, gs.totalCarryInMinor]);
    monthTotal.totalDueMinor = sumMinor([monthTotal.totalDueMinor, gs.totalDueMinor]);
    monthTotal.totalPaidMinor = sumMinor([monthTotal.totalPaidMinor, gs.totalPaidMinor]);
    monthTotal.totalPaidSelfMinor = sumMinor([monthTotal.totalPaidSelfMinor, gs.totalPaidSelfMinor]);
    monthTotal.totalPaidExternalMinor = sumMinor([monthTotal.totalPaidExternalMinor, gs.totalPaidExternalMinor]);
    monthTotal.totalRemainingMinor = sumMinor([monthTotal.totalRemainingMinor, gs.totalRemainingMinor]);
    monthTotal.activeBillsCount += gs.activeBillsCount;
    monthTotal.paidBillsCount += gs.paidBillsCount;
    monthTotal.overdueBillsCount += gs.overdueBillsCount;
  }
  monthTotal.carryOutMinor = monthTotal.totalRemainingMinor;

  return {
    monthKey,
    isClosed,
    groups: groupSummaries,
    monthTotal,
  };
}
