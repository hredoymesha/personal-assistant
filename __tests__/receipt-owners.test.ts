import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { withoutOrphanReceipts } from '../src/domain/receiptOwners';
import { createTrashRecord } from '../src/domain/trash';
import { emptyData, type AppData, type ReceiptAttachment, type ReceiptRecordType } from '../src/domain/types';

function receipt(id: string, recordType: ReceiptRecordType, recordId: string): ReceiptAttachment {
  return { id, recordType, recordId, fileName: `${id}.jpg`, mimeType: 'image/jpeg', sizeBytes: 3, dataBase64: 'AQID', createdAt: '2026-12-14T00:00:00.000Z' };
}

function data(patch: Partial<AppData>): AppData {
  return { ...emptyData(), ...patch } as AppData;
}

const ids = (d: AppData) => d.receiptAttachments.map((r) => r.id);

describe('Receipts whose record is gone for good', () => {
  it('keeps receipts of every kind of record that still exists', () => {
    const d = data({
      expenses: [{ id: 'e1' }], debts: [{ id: 'd1' }], wallets: [{ id: 'w1' }], walletEntries: [{ id: 'we1' }],
      walletTransfers: [{ id: 'wt1' }], messExpenses: [{ id: 'm1' }], dailyExpenseEntries: [{ id: 'de1' }],
      cycleBills: [{ id: 'cb1' }], cyclePayments: [{ id: 'cp1' }], cycleIncomes: [{ id: 'ci1' }],
    } as never);
    d.receiptAttachments = [
      receipt('r1', 'expense', 'e1'), receipt('r2', 'debt', 'd1'), receipt('r3', 'wallet', 'w1'), receipt('r4', 'wallet_entry', 'we1'),
      receipt('r5', 'wallet_transfer', 'wt1'), receipt('r6', 'mess_expense', 'm1'), receipt('r7', 'daily_expense', 'de1'),
      receipt('r8', 'cycle_bill', 'cb1'), receipt('r9', 'cycle_payment', 'cp1'), receipt('r10', 'cycle_income', 'ci1'),
    ];
    expect(withoutOrphanReceipts(d)).toBe(d);
  });

  it('keeps the receipt of a record in Trash so restoring brings it back', () => {
    const expense = { id: 'e1', category: 'Food' };
    const d = data({ trash: [createTrashRecord('expense', expense, 'e1', 'Food')] });
    d.receiptAttachments = [receipt('r1', 'expense', 'e1')];
    expect(ids(withoutOrphanReceipts(d))).toEqual(['r1']);
  });

  it('keeps receipts of records carried inside another Trash item, like the payments of a deleted bill', () => {
    const payload = { bill: { id: 'cb1' }, payments: [{ id: 'cp1', billId: 'cb1' }], overrides: [] };
    const d = data({ trash: [createTrashRecord('cycle_bill', payload, 'cb1', 'Rent')] });
    d.receiptAttachments = [receipt('r1', 'cycle_bill', 'cb1'), receipt('r2', 'cycle_payment', 'cp1')];
    expect(ids(withoutOrphanReceipts(d))).toEqual(['r1', 'r2']);
  });

  it('drops receipts once their record is deleted for good, and only those', () => {
    const d = data({ expenses: [{ id: 'e1' }] } as never);
    d.receiptAttachments = [receipt('keep', 'expense', 'e1'), receipt('gone', 'expense', 'e2'), receipt('payment', 'cycle_payment', 'cp9')];
    expect(ids(withoutOrphanReceipts(d))).toEqual(['keep']);
  });

  it('matches the record type as well as the id', () => {
    const d = data({ expenses: [{ id: 'same' }] } as never);
    d.receiptAttachments = [receipt('r1', 'expense', 'same'), receipt('r2', 'debt', 'same')];
    expect(ids(withoutOrphanReceipts(d))).toEqual(['r1']);
  });

  it('returns the same data when there is nothing to drop', () => {
    const d = emptyData();
    expect(withoutOrphanReceipts(d)).toBe(d);
  });

  it('runs after every change and when saved data is loaded', () => {
    const source = readFileSync(join(process.cwd(), 'src/state/AppProvider.tsx'), 'utf8');
    expect(source).toContain('guardedUpdate(before, (d) => withoutOrphanReceipts(fn(d)))');
    expect(source).toContain("r.status === 'ok' ? withoutOrphanReceipts(r.data) : r.data");
  });

  it('shows how many receipts a backup will restore', () => {
    const settings = readFileSync(join(process.cwd(), 'src/app/settings.tsx'), 'utf8');
    expect(settings).toContain("countOf(withoutOrphanReceipts(d).receiptAttachments.length, 'receipt')");
  });
});
