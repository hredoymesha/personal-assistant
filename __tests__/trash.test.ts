import { createTrashRecord, daysRemainingInTrash, isTrashExpired, purgeExpiredTrash, trashTitle, trashTitleWith, validateTrashRecord, walletsForTrash } from '../src/domain/trash';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('trash lifecycle helpers', () => {
  it('creates and validates records for supported domains', () => {
    const record = createTrashRecord('wallet', { id: 'wallet-1', name: 'Cash' }, 'wallet-1', 'Cash', 'BDT');
    expect(validateTrashRecord(record)).toEqual({ ok: true, value: record });
  });

  it('keeps records for 30 days and purges expired records', () => {
    const now = new Date('2026-01-31T00:00:00.000Z');
    const recent = createTrashRecord('task', { id: 'task-1' }, 'task-1', 'Recent', undefined, '2026-01-15T00:00:00.000Z');
    const expired = createTrashRecord('task', { id: 'task-2' }, 'task-2', 'Expired', undefined, '2025-12-01T00:00:00.000Z');

    expect(daysRemainingInTrash(recent.deletedAt, now)).toBe(14);
    expect(isTrashExpired(expired.deletedAt, now)).toBe(true);
    expect(purgeExpiredTrash([recent, expired], now)).toEqual([recent]);
  });

  it('shows the amount of a deleted expense next to its category', () => {
    const expense = createTrashRecord('expense', { id: 'exp-1', amountMinor: 20000, currency: 'BDT', category: 'Food' }, 'exp-1', 'Food', '2026-12-20');
    const yen = createTrashRecord('expense', { id: 'exp-2', amountMinor: 1500, currency: 'JPY', category: 'Food' }, 'exp-2', 'Food');
    const odd = createTrashRecord('expense', { id: 'exp-3', amountMinor: 'x', currency: 'BDT' }, 'exp-3', 'Food');
    const task = createTrashRecord('task', { id: 'task-1', amountMinor: 5 }, 'task-1', 'Buy milk');
    expect([expense, yen, odd, task].map(trashTitle)).toEqual(['৳200.00 · Food', '¥1,500 · Food', 'Food', 'Buy milk']);
    expect(expense.title).toBe('Food');
  });

  it('shows the full amount of a deleted debt next to the person', () => {
    const debt = createTrashRecord('debt', { id: 'debt-1', person: 'রহিম', amountMinor: 50000, paidMinor: 20000, currency: 'BDT' }, 'debt-1', 'রহিম', 'BDT');
    const goal = createTrashRecord('goal', { id: 'goal-1', name: 'Bike', targetMinor: 900000, amountMinor: 100, currency: 'BDT' }, 'goal-1', 'Bike', 'BDT');
    expect([debt, goal].map(trashTitle)).toEqual(['৳500.00 · রহিম', 'Bike']);
    expect(debt.title).toBe('রহিম');
  });

  it('shows the amount of a deleted wallet entry or transfer in its wallet currency', () => {
    const wallet = (id: string, currency: string) => ({ id, name: id, currency, openingBalanceMinor: 0, createdAt: '2026-12-20T00:00:00.000Z' });
    const yenWallet = createTrashRecord('wallet', wallet('yen', 'JPY'), 'yen', 'yen', 'JPY');
    const wallets = walletsForTrash([wallet('cash', 'BDT'), wallet('bank', 'BDT')], [yenWallet]);
    const entry = (id: string, walletId: string, direction: string, note: string) =>
      createTrashRecord('wallet_entry', { id, walletId, direction, amountMinor: 150050, date: '2026-12-20', note }, id, note || 'Wallet entry', '2026-12-20');
    const items = [
      entry('e1', 'cash', 'in', ''),
      entry('e2', 'cash', 'out', 'ATM বুথ'),
      entry('e3', 'yen', 'in', ''),
      entry('e4', 'gone', 'in', ''),
      createTrashRecord('wallet_transfer', { id: 't1', fromWalletId: 'cash', toWalletId: 'bank', amountMinor: 10000, date: '2026-12-20', note: '' }, 't1', 'Wallet transfer', '2026-12-20'),
      createTrashRecord('wallet_transfer', { id: 't2', fromWalletId: 'gone', toWalletId: 'bank', amountMinor: 2500, date: '2026-12-20', note: 'ভাড়া' }, 't2', 'ভাড়া', '2026-12-20'),
    ];
    expect(items.map(trashTitleWith(wallets))).toEqual([
      '৳1,500.50 · Wallet entry', '-৳1,500.50 · ATM বুথ', '¥150,050 · Wallet entry', 'Wallet entry', '৳100.00 · Wallet transfer', '৳25.00 · ভাড়া',
    ]);
    expect(items.map(trashTitle)).toEqual(['Wallet entry', 'ATM বুথ', 'Wallet entry', 'Wallet entry', 'Wallet transfer', 'ভাড়া']);
    expect(items[1].title).toBe('ATM বুথ');
  });

  it('rejects malformed records', () => {
    expect(validateTrashRecord({ id: 'x', itemType: 'unknown' })).toEqual({
      ok: false,
      error: 'Trash record itemType is invalid',
    });
  });

  it('keeps the approved provider lifecycle surface connected', () => {
    const source = readFileSync(join(process.cwd(), 'src/state/AppProvider.tsx'), 'utf8');
    expect(source).toContain('restoreTrash:');
    expect(source).toContain('purgeTrash:');
    expect(source).toContain('deleteTrashItem:');
    expect(source).toContain('emptyTrash:');
    for (const type of ['task', 'expense', 'goal', 'debt', 'wallet', 'mess_group', 'daily_expense', 'cycle_bill', 'cycle_income']) {
      expect(source).toContain(`'${type}'`);
    }
  });

  it('restores daily expense fields to every existing sheet', () => {
    const source = readFileSync(join(process.cwd(), 'src/state/AppProvider.tsx'), 'utf8');
    expect(source).toContain('dailyExpenseSheets: d.dailyExpenseSheets.map');
    expect(source).toContain('fieldIds.includes(field.id)');
    expect(source).toContain('fieldIds: [...sheet.fieldIds, field.id]');
  });

  it('preserves Cycle group bill relationships for restore', () => {
    const source = readFileSync(join(process.cwd(), 'src/state/AppProvider.tsx'), 'utf8');
    expect(source).toContain('billIds: linkedBillIds');
    expect(source).toContain('billIds.includes(bill.id)');
    expect(source).toContain('groupId: group.id, group: group.name');
  });
});
