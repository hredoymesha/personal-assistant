import { keepMonthAmounts } from '../src/domain/cycleBillAmount';
import { moveCycleBillToTrash } from '../src/domain/cycleBillTrash';
import { sampleData, withSampleData, withoutSampleData } from '../src/domain/sample';
import { createTrashRecord } from '../src/domain/trash';
import { emptyData, type AppData } from '../src/domain/types';
import { validateAppData } from '../src/domain/validation';

const TODAY = '2026-12-21';
const loaded = (own: AppData = emptyData()) => withSampleData(own, sampleData(TODAY, own.settings.currency));

// A record the user made: a copy of a sample record of the same kind, with a new id.
function mine<T extends { id: string; sample?: boolean }>(list: T[], from: string, patch: Partial<T>): T {
  const source = list.find((x) => x.id === from);
  if (!source) throw new Error(`no ${from}`);
  const record = { ...source, sample: false, ...patch };
  list.push(record);
  return record;
}

const sampleLeft = (d: AppData) => Object.entries(d)
  .filter(([, v]) => Array.isArray(v))
  .flatMap(([k, v]) => (v as { sample?: boolean }[]).filter((x) => x?.sample).map(() => k));

const ids = (list: { id: string }[] | undefined) => (list ?? []).map((x) => x.id).sort();

function removed(d: AppData) {
  expect(validateAppData(d).ok).toBe(true);
  const data = withoutSampleData(d);
  const check = validateAppData(data);
  if (!check.ok) throw new Error(check.error);
  expect(sampleLeft(data)).toEqual([]);
  return { data };
}

describe('removing sample data', () => {
  it('takes every sample record out when nothing of the user points at it', () => {
    const { data } = removed(loaded());
    expect(data.receiptAttachments).toEqual([]);
    expect(data.trash).toEqual([]);
  });

  it('gives back exactly the data from before the sample was loaded', () => {
    const own = emptyData();
    own.tasks.push({ id: 'task_1', title: 'Pay rent', notes: '', dueDate: TODAY, dueTime: null, priority: 'high', category: 'Home', recurrence: 'none', done: false, deletedAt: null, originalText: null, sample: false, createdAt: TODAY });
    expect(removed(loaded(own)).data).toEqual(own);
  });

  it('keeps a sample bill the user paid, with the payment, and drops the other bills', () => {
    const d = loaded();
    mine(d.cyclePayments!, 'sample_cpay1', { id: 'pay_1', billId: 'sample_cbill4', amountMinor: 100 });
    const { data } = removed(d);
    expect(ids(data.cycleBills)).toEqual(['sample_cbill4']);
    expect(data.cycleBills![0].sample).toBe(false);
    expect(ids(data.cyclePayments)).toEqual(['pay_1']);
  });

  it('keeps the group of a kept bill and the debt a kept bill is linked to', () => {
    const d = loaded();
    const bill = d.cycleBills!.find((b) => b.id === 'sample_cbill2')!;
    mine(d.cyclePayments!, 'sample_cpay1', { id: 'pay_1', billId: bill.id });
    const { data } = removed(d);
    expect(ids(data.debts)).toEqual([bill.linkedDebtId]);
    expect(ids(data.cycleGroups)).toEqual([bill.groupId]);
  });

  it('keeps a sample bill the user gave a one-month amount', () => {
    const d = loaded();
    d.cycleBillOverrides!.push({ id: 'bill_override_1', userId: 'default_user', billId: 'sample_cbill3', monthKey: '2026-12', expectedAmountMinor: 999, createdAt: TODAY });
    expect(ids(removed(d).data.cycleBills)).toEqual(['sample_cbill3']);
  });

  it('keeps the old-price months of a kept bill and drops them with a removed bill', () => {
    const d = loaded();
    const streaming = d.cycleBills!.find((b) => b.id === 'sample_cbill4')!;
    mine(d.cyclePayments!, 'sample_cpay1', { id: 'pay_1', billId: streaming.id, monthKey: '2026-12', amountMinor: streaming.expectedAmountMinor });
    for (const id of ['sample_cbill1', 'sample_cbill4']) {
      const bill = d.cycleBills!.find((b) => b.id === id)!;
      d.cycleBillOverrides = keepMonthAmounts({ ...d, cycleBills: d.cycleBills }, bill, '2026-12');
      d.cycleBills = d.cycleBills!.map((b) => (b.id === id ? { ...b, expectedAmountMinor: b.expectedAmountMinor + 1000 } : b));
    }
    // The sample already keeps last month's electricity price, so only streaming gets new records.
    const made = d.cycleBillOverrides!.filter((o) => !o.id.startsWith('sample_'));
    expect(new Set(made.map((o) => o.billId))).toEqual(new Set(['sample_cbill4']));
    expect(d.cycleBillOverrides!.some((o) => o.billId === 'sample_cbill1')).toBe(true);
    expect(d.cycleBillOverrides!.every((o) => o.sample)).toBe(true);
    const { data } = removed(d);
    expect(data.cycleBillOverrides!.length).toBeGreaterThan(0);
    expect(data.cycleBillOverrides!.every((o) => o.billId === 'sample_cbill4' && !o.sample)).toBe(true);
  });

  it('keeps a sample wallet the user paid an expense from', () => {
    const d = loaded();
    mine(d.expenses, 'sample_e1', { id: 'exp_1', walletId: 'sample_wallet_cash' });
    const { data } = removed(d);
    expect(ids(data.wallets)).toEqual(['sample_wallet_cash']);
    expect(data.walletEntries).toEqual([]);
    expect(ids(data.expenses)).toEqual(['exp_1']);
  });

  it('keeps a sample wallet the user added money to', () => {
    const d = loaded();
    mine(d.walletEntries, 'sample_wentry1', { id: 'went_1' });
    const { data } = removed(d);
    expect(ids(data.wallets)).toEqual(['sample_wallet_cash']);
    expect(ids(data.walletEntries)).toEqual(['went_1']);
  });

  it('keeps a sample wallet the user moved money into from their own wallet', () => {
    const d = loaded();
    mine(d.wallets, 'sample_wallet_bank', { id: 'wallet_1', name: 'My bank' });
    mine(d.walletTransfers, 'sample_wtransfer1', { id: 'wtr_1', fromWalletId: 'wallet_1', toWalletId: 'sample_wallet_cash' });
    expect(ids(removed(d).data.wallets)).toEqual(['sample_wallet_cash', 'wallet_1']);
  });

  it('keeps a sample member and the mess when the user adds a meal for them', () => {
    const d = loaded();
    mine(d.messMeals, 'sample_meal1', { id: 'meal_1' });
    const { data } = removed(d);
    expect(ids(data.messGroups)).toEqual(['sample_mess_group']);
    expect(ids(data.messMembers)).toEqual(['sample_member_self']);
    expect(data.messExpenses).toEqual([]);
  });

  it('keeps the sample mess and its own member when the user adds a member to it', () => {
    const d = loaded();
    mine(d.messMembers, 'sample_member_rahim', { id: 'member_1', name: 'Karim', contactId: null });
    const { data } = removed(d);
    expect(ids(data.messGroups)).toEqual(['sample_mess_group']);
    expect(ids(data.messMembers)).toEqual(['member_1', 'sample_member_self']);
  });

  it('keeps everyone a user\'s mess expense is shared with, and the wallet it was paid from', () => {
    const d = loaded();
    mine(d.messExpenses, 'sample_mess_expense1', { id: 'mexp_1' });
    const { data } = removed(d);
    const shared = d.messExpenses.find((x) => x.id === 'sample_mess_expense1')!;
    expect(ids(data.messMembers)).toEqual([...new Set([shared.payerMemberId, ...shared.allocations.map((a) => a.memberId)])].sort());
    expect(ids(data.wallets)).toEqual([shared.walletId]);
  });

  it('keeps the sample sheet and its columns when the user writes in it', () => {
    const d = loaded();
    mine(d.dailyExpenseEntries, 'sample_daily_entry1', { id: 'daily_1', note: 'mine' });
    const { data } = removed(d);
    expect(ids(data.dailyExpenseSheets)).toEqual(['sample_daily_sheet']);
    expect(ids(data.dailyExpenseEntries)).toEqual(['daily_1']);
    expect(ids(data.dailyExpenseFields)).toEqual(ids(d.dailyExpenseFields));
  });

  it('keeps a sample column the user\'s own sheet uses, with the value they typed', () => {
    const d = loaded();
    d.dailyExpenseSheets.push({ id: 'sheet_1', name: 'Mine', currency: 'BDT', fieldIds: ['sample_daily_field_transport'], createdAt: TODAY });
    mine(d.dailyExpenseEntries, 'sample_daily_entry1', { id: 'daily_1', sheetId: 'sheet_1', customValues: { sample_daily_field_transport: 'Bus' } });
    const { data } = removed(d);
    expect(ids(data.dailyExpenseSheets)).toEqual(['sheet_1']);
    expect(ids(data.dailyExpenseFields)).toEqual(['sample_daily_field_transport']);
    expect(data.dailyExpenseEntries[0].customValues).toEqual({ sample_daily_field_transport: 'Bus' });
  });

  it('keeps a sample record the user attached their own receipt to, and drops the sample receipts', () => {
    const d = loaded();
    d.receiptAttachments.push({ ...d.receiptAttachments[0], id: 'receipt_1', recordType: 'expense', recordId: 'sample_e2' });
    const { data } = removed(d);
    expect(ids(data.expenses)).toEqual(['sample_e2']);
    expect(ids(data.receiptAttachments)).toEqual(['receipt_1']);
  });

  it('empties sample records out of Trash, a deleted sample bill with its payments too', () => {
    let d = loaded();
    d = { ...d, ...moveCycleBillToTrash(d, 'sample_cbill1', false) };
    d.trash.push(createTrashRecord('expense', d.expenses[0], d.expenses[0].id, 'x'));
    d.expenses = d.expenses.slice(1);
    expect(d.trash).toHaveLength(4);
    expect(removed(d).data.trash).toEqual([]);
  });

  it('keeps a sample wallet that a deleted record of the user still needs to come back', () => {
    const d = loaded();
    const expense = { ...d.expenses[0], id: 'exp_1', walletId: 'sample_wallet_card', sample: false };
    d.trash.push(createTrashRecord('expense', expense, expense.id, 'x'));
    const { data } = removed(d);
    expect(ids(data.wallets)).toEqual(['sample_wallet_card']);
    expect(data.trash).toHaveLength(1);
  });

  it('keeps a deleted sample record in Trash when the user\'s data points at it', () => {
    const d = loaded();
    const wallet = d.wallets.find((w) => w.id === 'sample_wallet_card')!;
    d.wallets = d.wallets.filter((w) => w !== wallet);
    d.walletEntries = d.walletEntries.filter((e) => e.walletId !== wallet.id);
    d.trash.push(createTrashRecord('wallet', wallet, wallet.id, wallet.name));
    const entry = { ...d.walletEntries[0], id: 'went_1', walletId: wallet.id, sample: false };
    d.trash.push(createTrashRecord('wallet_entry', entry, entry.id, 'x'));
    const data = withoutSampleData(d);
    expect(data.trash.map((t) => t.originalId).sort()).toEqual(['sample_wallet_card', 'went_1']);
    expect((data.trash.find((t) => t.originalId === wallet.id)!.data as { sample?: boolean }).sample).toBe(false);
  });

  it('takes out the sample closed month and leaves the user\'s own', () => {
    const own = emptyData();
    own.cycleMonths = [{ id: 'month_1', userId: 'default_user', monthKey: '2026-11', isClosed: true, closedAt: '2026-12-01T00:00:00.000Z' }];
    expect(removed(loaded(own)).data.cycleMonths).toEqual(own.cycleMonths);
  });

  it('can load the sample again after the user kept part of it', () => {
    const d = loaded();
    mine(d.cyclePayments!, 'sample_cpay1', { id: 'pay_1', billId: 'sample_cbill4' });
    const again = loaded(removed(d).data);
    const check = validateAppData(again);
    if (!check.ok) throw new Error(check.error);
    expect(again.cycleBills!.filter((b) => b.id === 'sample_cbill4')).toHaveLength(1);
    expect(again.cycleBills!.find((b) => b.id === 'sample_cbill4')!.sample).toBe(false);
    expect(ids(removed(again).data.cycleBills)).toEqual(['sample_cbill4']);
  });

  it('never changes or drops a record of the user', () => {
    const d = loaded();
    mine(d.expenses, 'sample_e1', { id: 'exp_1', walletId: 'sample_wallet_cash' });
    mine(d.messMeals, 'sample_meal1', { id: 'meal_1' });
    mine(d.dailyExpenseEntries, 'sample_daily_entry1', { id: 'daily_1' });
    const before = JSON.stringify(Object.values(d).filter(Array.isArray).flat().filter((x) => x && x.sample === false));
    const { data } = removed(d);
    const after = Object.values(data).filter(Array.isArray).flat();
    for (const record of JSON.parse(before)) expect(after).toContainEqual(record);
  });
});
