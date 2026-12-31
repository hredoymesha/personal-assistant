import { monthTitle, shortDate } from './dates';
import { sentence } from './plural';
import { trashItemWith, withoutOrphanReceipts } from './receiptOwners';
import type { AppData, ReceiptAttachment } from './types';

const MAX_NAME = 40;

/** What the lists show the record by, and its day. */
function nameParts(d: AppData, { recordType, recordId }: ReceiptAttachment, today: string): (string | undefined)[] | undefined {
  const find = <T extends { id: string }>(list: readonly T[] | undefined) => list?.find((record) => record.id === recordId);
  const spent = (r?: { note: string; category: string; date: string }) => r && [r.note.trim() || r.category, shortDate(r.date, today)];
  const moved = (word: string, r?: { note: string; date: string }) => r && [r.note.trim() || word, shortDate(r.date, today)];
  switch (recordType) {
    case 'expense': return spent(find(d.expenses));
    case 'mess_expense': return spent(find(d.messExpenses));
    case 'daily_expense': return spent(find(d.dailyExpenseEntries));
    case 'wallet_entry': return moved('Wallet entry', find(d.walletEntries));
    case 'wallet_transfer': return moved('Wallet transfer', find(d.walletTransfers));
    case 'debt': { const r = find(d.debts); return r && [r.person]; }
    case 'wallet': { const r = find(d.wallets); return r && [r.name]; }
    case 'cycle_bill': { const r = find(d.cycleBills); return r && [r.name]; }
    case 'cycle_payment': {
      const r = find(d.cyclePayments);
      return r && [d.cycleBills?.find((bill) => bill.id === r.billId)?.name ?? 'Bill payment', monthTitle(r.monthKey)];
    }
    case 'cycle_income': { const r = find(d.cycleIncomes); return r && [r.source, shortDate(r.receivedAt, today)]; }
  }
}

function recordName(d: AppData, receipt: ReceiptAttachment, today: string): string {
  const [name, ...rest] = nameParts(d, receipt, today) ?? [trashItemWith(d, receipt.recordId)?.title, 'in Trash'];
  const letters = [...(name || receipt.fileName).replace(/\s+/g, ' ')];
  const short = letters.length > MAX_NAME ? `${letters.slice(0, MAX_NAME).join('').trimEnd()}…` : letters.join('');
  return [short, ...rest].join(', ');
}

/** One line for the receipts whose files are missing and one for those that could not be read. */
export function receiptNotice(d: AppData, { gone, unread }: { gone: ReceiptAttachment[]; unread: ReceiptAttachment[] }, today: string): string | null {
  const here = new Set(d.receiptAttachments.map((r) => r.id));
  const line = (receipts: ReceiptAttachment[], problem: string, kept = false) => {
    // Nobody looks for the receipt of a record that is gone too, or for one a restore has brought back.
    const wanted = withoutOrphanReceipts({ ...d, receiptAttachments: receipts.filter((r) => !here.has(r.id)) }).receiptAttachments;
    if (!wanted.length) return [];
    const one = wanted.length === 1;
    const what = `${wanted.every((r) => r.mimeType.startsWith('image/')) ? 'photo' : 'file'}${one ? '' : 's'}`;
    const text = sentence(`Receipt ${what} ${problem}: ${recordName(d, wanted[0], today)}${one ? '' : ` and ${wanted.length - 1} more`}`);
    return [kept ? `${text} ${one ? 'It is' : 'They are'} kept; open the app again.` : text];
  };
  return [...line(gone, 'missing'), ...line(unread, 'could not be read', true)].join('\n') || null;
}
