import type {
  DailyExpenseEntry, Debt, Expense, Goal, Task, TrashItemType, TrashRecord,
  CycleBill, CycleGroup, CycleIncome, CyclePayment, MessExpense, MessGroup, MessMeal, MessMember,
  Wallet, WalletEntry, WalletTransfer, DailyExpenseField, DailyExpenseSheet,
} from './types';
import { newId } from './ids';
import { mealCountLabel } from './mess';
import { formatMoney } from './money';

export type TrashValidationResult = { ok: true; value: TrashRecord } | { ok: false; error: string };

const ok = (value: TrashRecord): TrashValidationResult => ({ ok: true, value });
const fail = (error: string): TrashValidationResult => ({ ok: false, error });

export function validateTrashRecord(value: unknown): TrashValidationResult {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail('Trash record must be an object');
  const v = value as Record<string, unknown>;

  if (typeof v.id !== 'string' || !v.id || v.id.length > 64) return fail('Trash record id is invalid');
  if (
    ![
      'task', 'expense', 'debt', 'goal', 'wallet', 'wallet_entry', 'wallet_transfer',
      'mess_group', 'mess_member', 'mess_meal', 'mess_expense',
      'daily_expense_field', 'daily_expense_sheet', 'daily_expense',
      'cycle_group', 'cycle_bill', 'cycle_income', 'cycle_payment',
    ].includes(v.itemType as string)
  ) {
    return fail('Trash record itemType is invalid');
  }
  if (typeof v.originalId !== 'string' || !v.originalId) return fail('Trash record originalId is invalid');
  if (typeof v.deletedAt !== 'string' || !v.deletedAt) return fail('Trash record deletedAt is invalid');
  if (typeof v.title !== 'string') return fail('Trash record title is invalid');
  if (v.subtitle !== undefined && typeof v.subtitle !== 'string') return fail('Trash record subtitle is invalid');
  if (!v.data || typeof v.data !== 'object' || Array.isArray(v.data)) return fail('Trash record data payload is invalid');

  return ok({
    id: v.id,
    itemType: v.itemType as TrashItemType,
    originalId: v.originalId,
    deletedAt: v.deletedAt,
    title: v.title.slice(0, 120),
    subtitle: v.subtitle ? String(v.subtitle).slice(0, 120) : undefined,
    data: v.data as Task | Expense | Debt | Goal | Wallet | WalletEntry | WalletTransfer
      | MessGroup | MessMember | MessMeal | MessExpense | DailyExpenseField | DailyExpenseSheet
      | DailyExpenseEntry | CycleGroup | CycleBill | CycleIncome | CyclePayment,
  });
}

type MessNames = { groups: readonly MessGroup[]; members: readonly MessMember[] };

/**
 * The name Settings shows. Expenses and debts are saved under a category or a person, and wallet entries and
 * transfers often have no note, so the amount is added from the saved record. Entries and transfers take the
 * currency of their wallet, which may itself be in Trash; a withdrawal shows minus, as in the wallet's list.
 * Mess expenses take their group's currency, and a meal shows its member and meal count.
 */
export const trashTitleWith = (wallets: readonly Wallet[], mess: MessNames = { groups: [], members: [] }) => (item: TrashRecord): string => {
  if (item.itemType === 'mess_meal') {
    // Same wording as the meal list in Mess.
    const meal = item.data as Partial<MessMeal>;
    if (!Number.isSafeInteger(meal.halfMealUnits) || (meal.halfMealUnits as number) <= 0 || typeof meal.date !== 'string') return item.title;
    const name = mess.members.find((member) => member.id === meal.memberId)?.name;
    return [name, mealCountLabel(meal.halfMealUnits as number), meal.date].filter(Boolean).join(' · ');
  }
  const record = item.data as Partial<Pick<Expense, 'amountMinor' | 'currency'> & Pick<WalletEntry, 'walletId' | 'direction'> & Pick<WalletTransfer, 'fromWalletId' | 'toWalletId'> & Pick<MessExpense, 'groupId'>>;
  if (!Number.isSafeInteger(record.amountMinor)) return item.title;
  let currency = record.currency;
  if (item.itemType === 'mess_expense') {
    currency = mess.groups.find((group) => group.id === record.groupId)?.currency;
  } else if (item.itemType === 'wallet_entry' || item.itemType === 'wallet_transfer') {
    // Both wallets of a transfer share one currency, so either one will do if the other is gone.
    const ids = item.itemType === 'wallet_entry' ? [record.walletId] : [record.fromWalletId, record.toWalletId];
    currency = wallets.find((wallet) => ids.includes(wallet.id))?.currency;
  } else if (item.itemType !== 'expense' && item.itemType !== 'debt') return item.title;
  if (typeof currency !== 'string') return item.title;
  const amount = item.itemType === 'wallet_entry' && record.direction === 'out' ? -(record.amountMinor as number) : record.amountMinor as number;
  return `${formatMoney(amount, currency)} · ${item.title}`;
};

export const trashTitle = trashTitleWith([]);

/** Wallets an entry or transfer in Trash can take its currency from: the ones in use and the ones in Trash. */
export function walletsForTrash(wallets: readonly Wallet[], trash: readonly TrashRecord[]): Wallet[] {
  return [...wallets, ...trash.filter((item) => item.itemType === 'wallet').map((item) => item.data as Wallet)];
}

/** Groups and members, in use or in Trash, that mess records in Trash take their currency and names from. */
export function messForTrash(groups: readonly MessGroup[], members: readonly MessMember[], trash: readonly TrashRecord[]): MessNames {
  return {
    groups: [...groups, ...trash.filter((item) => item.itemType === 'mess_group').map((item) => item.data as MessGroup)],
    members: [...members, ...trash.filter((item) => item.itemType === 'mess_member').map((item) => item.data as MessMember)],
  };
}

export function createTrashRecord(
  itemType: TrashItemType,
  data: unknown,
  originalId: string,
  title: string,
  subtitle?: string,
  deletedAt = new Date().toISOString(),
): TrashRecord {
  return {
    id: newId(`trash_${itemType}`),
    itemType,
    originalId,
    deletedAt,
    title: title.slice(0, 120),
    ...(subtitle ? { subtitle: subtitle.slice(0, 120) } : {}),
    data,
  };
}

// Records deleted together share one deletedAt. Trash made before that stamped each
// record on its own, a few milliseconds apart, so a short window still pairs them.
const SAME_DELETE_MS = 1000;

export const deletedTogether = (a: TrashRecord, b: TrashRecord): boolean =>
  Math.abs(Date.parse(a.deletedAt) - Date.parse(b.deletedAt)) <= SAME_DELETE_MS;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function daysRemainingInTrash(deletedAt: string, now: Date = new Date(), retentionDays = 30): number {
  const deletedTime = new Date(deletedAt).getTime();
  if (Number.isNaN(deletedTime)) return 0;
  const elapsedMs = now.getTime() - deletedTime;
  const elapsedDays = Math.floor(elapsedMs / MS_PER_DAY);
  return Math.max(0, retentionDays - elapsedDays);
}

export function isTrashExpired(deletedAt: string, now: Date = new Date(), retentionDays = 30): boolean {
  return daysRemainingInTrash(deletedAt, now, retentionDays) === 0;
}

export function purgeExpiredTrash(trash: TrashRecord[], now: Date = new Date(), retentionDays = 30): TrashRecord[] {
  return trash.filter((item) => !isTrashExpired(item.deletedAt, now, retentionDays));
}
