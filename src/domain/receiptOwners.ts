import type { AppData, ReceiptRecordType } from './types';

// A Record, so adding a receipt type without saying where its records live fails the type check.
const OWNERS: Record<ReceiptRecordType, (d: AppData) => readonly { id: string }[] | undefined> = {
  expense: (d) => d.expenses,
  debt: (d) => d.debts,
  wallet: (d) => d.wallets,
  wallet_entry: (d) => d.walletEntries,
  wallet_transfer: (d) => d.walletTransfers,
  mess_expense: (d) => d.messExpenses,
  daily_expense: (d) => d.dailyExpenseEntries,
  cycle_bill: (d) => d.cycleBills,
  cycle_payment: (d) => d.cyclePayments,
  cycle_income: (d) => d.cycleIncomes,
};

function collectStrings(value: unknown, into: Set<string>, depth = 0): void {
  if (depth > 8 || value === null || value === undefined) return;
  if (typeof value === 'string') { into.add(value); return; }
  if (Array.isArray(value)) { for (const item of value) collectStrings(item, into, depth + 1); return; }
  if (typeof value === 'object') for (const item of Object.values(value)) collectStrings(item, into, depth + 1);
}

/** The Trash item a record is in, also as part of a deleted sheet or bill. */
export function trashItemWith(d: AppData, recordId: string) {
  return d.trash.find((item) => item.originalId === recordId) ?? d.trash.find((item) => {
    const ids = new Set<string>();
    collectStrings(item.data, ids);
    return ids.has(recordId);
  });
}

/**
 * Drops receipts whose record is gone for good: not in the data and not anywhere in Trash.
 * Trash payloads are searched as a whole (a deleted sheet or bill carries its children), so a
 * receipt is kept whenever its record could still be restored.
 */
export function withoutOrphanReceipts(d: AppData): AppData {
  if (d.receiptAttachments.length === 0) return d;
  const live = new Map<ReceiptRecordType, Set<string>>();
  const inTrash = new Set<string>();
  for (const item of d.trash) {
    inTrash.add(item.originalId);
    collectStrings(item.data, inTrash);
  }
  const kept = d.receiptAttachments.filter((receipt) => {
    if (inTrash.has(receipt.recordId)) return true;
    let ids = live.get(receipt.recordType);
    if (!ids) {
      ids = new Set((OWNERS[receipt.recordType]?.(d) ?? []).map((record) => record.id));
      live.set(receipt.recordType, ids);
    }
    return ids.has(receipt.recordId);
  });
  return kept.length === d.receiptAttachments.length ? d : { ...d, receiptAttachments: kept };
}
