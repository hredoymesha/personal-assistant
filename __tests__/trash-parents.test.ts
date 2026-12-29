import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTrashRecord } from '../src/domain/trash';
import { lostParentBlocker, withoutLostWallet } from '../src/domain/trashParents';
import { emptyData, type AppData, type Expense, type TrashItemType, type TrashRecord } from '../src/domain/types';
import { validateAppData } from '../src/domain/validation';

const day = '2026-12-20';
const at = `${day}T04:00:00.000Z`;
const wallet = (id: string) => ({ id, name: id, currency: 'BDT', openingBalanceMinor: 0, createdAt: at });
const member = (id: string, groupId = 'mess') => ({ id, groupId, name: id, contactId: null, isSelf: id === 'me' });
const expense: Expense = { id: 'e1', amountMinor: 500, currency: 'BDT', category: 'Food', note: 'lunch', date: day, walletId: 'gone', originalText: null, sample: false };
const messExpense = (more = {}) => ({
  id: 'me1', groupId: 'mess', amountMinor: 300, date: day, category: 'Bazar', note: '', payerMemberId: 'me', walletId: 'cash',
  allocationMode: 'equal', mealRangeStart: null, mealRangeEnd: null,
  allocations: [{ memberId: 'me', amountMinor: 150 }, { memberId: 'rafi', amountMinor: 150 }], ...more,
});

type Data = { id: string; [field: string]: unknown };
const inTrash = (type: TrashItemType, data: Data, deletedAt?: string) => createTrashRecord(type, data, data.id, data.id, undefined, deletedAt);
const withTrash = (...trash: TrashRecord[]): AppData => ({
  ...emptyData(),
  wallets: [wallet('cash')],
  messGroups: [{ id: 'mess', name: 'Mess', currency: 'BDT', createdAt: at }],
  messMembers: [member('me'), member('rafi')],
  trash,
});

describe('Trash records whose parent was deleted for good', () => {
  const cases: [string, TrashItemType, Data, string][] = [
    ['wallet entry', 'wallet_entry', { id: 'x', walletId: 'gone' }, 'its wallet'],
    ['transfer from the wallet', 'wallet_transfer', { id: 'x', fromWalletId: 'gone', toWalletId: 'cash' }, 'its wallet'],
    ['transfer to the wallet', 'wallet_transfer', { id: 'x', fromWalletId: 'cash', toWalletId: 'gone' }, 'its wallet'],
    ['mess expense paid from the wallet', 'mess_expense', messExpense({ walletId: 'gone' }), 'its wallet'],
    ['mess expense of a payer', 'mess_expense', messExpense({ payerMemberId: 'gone', walletId: null }), 'the member who paid'],
    ['mess expense with a share', 'mess_expense', messExpense({ allocations: [{ memberId: 'gone', amountMinor: 300 }] }), 'a member who shares it'],
    ['mess expense of a group', 'mess_expense', messExpense({ groupId: 'gone', payerMemberId: 'gone' }), 'its group'],
    ['meal of a group', 'mess_meal', { id: 'x', groupId: 'gone', memberId: 'gone' }, 'its group'],
    ['meal of a member', 'mess_meal', { id: 'x', groupId: 'mess', memberId: 'gone' }, 'its member'],
    ['member of a group', 'mess_member', member('karim', 'gone'), 'its group'],
    ['Daily sheet entry', 'daily_expense', { id: 'x', sheetId: 'gone' }, 'its sheet'],
    ['bill payment', 'cycle_payment', { id: 'x', billId: 'gone' }, 'its bill'],
  ];

  it.each(cases)('says so for a %s', (_name, type, data, lost) => {
    const item = inTrash(type, data);
    expect(lostParentBlocker(withTrash(item), item)).toBe(`This can't be restored: ${lost} was deleted permanently.`);
  });

  it('leaves records alone whose parents are in use', () => {
    const items = [inTrash('mess_expense', messExpense()), inTrash('expense', { ...expense, walletId: null }), inTrash('task', { id: 't1' })];
    const d = withTrash(...items);
    for (const item of items) {
      expect(lostParentBlocker(d, item)).toBeNull();
      expect(withoutLostWallet(d, item)).toBe(item);
    }
  });

  it('does not call a parent lost while it can still be restored', () => {
    const entry = inTrash('wallet_entry', { id: 'x', walletId: 'gone' });
    expect(lostParentBlocker(withTrash(entry, inTrash('wallet', wallet('gone'), new Date().toISOString())), entry)).toBeNull();
    expect(lostParentBlocker(withTrash(entry, inTrash('wallet', wallet('gone'), '2026-01-01T00:00:00.000Z')), entry)).toContain('its wallet');
  });

  it('does not take another kind of record with the same id for the parent', () => {
    const entry = inTrash('wallet_entry', { id: 'x', walletId: 'gone' });
    expect(lostParentBlocker(withTrash(entry, inTrash('task', { id: 'gone' })), entry)).toContain('its wallet');
  });
});

describe('An expense whose wallet was deleted for good', () => {
  it('comes back without the wallet and otherwise the same', () => {
    const item = inTrash('expense', { ...expense });
    const d = withTrash(item);
    const restored = withoutLostWallet(d, item);
    expect(restored).toEqual({ ...item, data: { ...expense, walletId: null } });
    expect(lostParentBlocker(d, restored)).toBeNull();
    expect(validateAppData({ ...d, expenses: [restored.data], trash: [] }).ok).toBe(true);
  });

  it('keeps its wallet while that is in Trash', () => {
    const item = inTrash('expense', { ...expense });
    expect(withoutLostWallet(withTrash(item, inTrash('wallet', wallet('gone'))), item)).toBe(item);
  });
});

it('Trash restore looks for a lost parent first', () => {
  const source = readFileSync(join(process.cwd(), 'src/state/AppProvider.tsx'), 'utf8');
  expect(source).toMatch(/const item = withoutLostWallet\(current, found\);\s*const lost = lostParentBlocker\(current, item\);\s*if \(lost\) return lost;/);
});
