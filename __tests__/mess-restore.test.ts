import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { messGroupRestoreBlocker, restoreMessGroup } from '../src/domain/messTrash';
import { countRecords, newestFirst } from '../src/domain/summaries';
import { createTrashRecord } from '../src/domain/trash';
import { emptyData } from '../src/domain/types';
import type { AppData, MessGroup, MessMember } from '../src/domain/types';
import { validateAppData } from '../src/domain/validation';

const group = (id: string, createdAt: string): MessGroup => ({ id, name: `Group ${id}`, currency: 'BDT', createdAt });
const member = (id: string, groupId: string, isSelf = false): MessMember => ({ id, groupId, name: `Member ${id}`, contactId: null, isSelf });
const T = '2026-12-20T08:00:00.000Z';
const later = (ms: number) => new Date(Date.parse(T) + ms).toISOString();

// Same records Delete group makes: the group and all its members with one deletedAt.
function deletedGroup(extra: Partial<AppData> = {}): AppData {
  const g = group('g2', '2026-12-10T00:00:00.000Z');
  return {
    ...emptyData(),
    messGroups: [group('g3', '2026-12-15T00:00:00.000Z'), group('g1', '2026-12-01T00:00:00.000Z')],
    messMembers: [member('s3', 'g3', true), member('s1', 'g1', true)],
    trash: [
      createTrashRecord('mess_member', member('m0', 'g2'), 'm0', 'Member m0', undefined, later(-60_000)),
      createTrashRecord('mess_group', g, 'g2', g.name, 'BDT', T),
      createTrashRecord('mess_member', member('s2', 'g2', true), 's2', 'Member s2', undefined, T),
      createTrashRecord('mess_member', member('m2', 'g2'), 'm2', 'Member m2', undefined, later(4)),
      createTrashRecord('mess_member', member('x1', 'other'), 'x1', 'Member x1', undefined, T),
    ],
    ...extra,
  };
}
const groupItem = (d: AppData) => d.trash.find((t) => t.itemType === 'mess_group')!;

describe('Restoring a mess group from Trash', () => {
  it('brings back the members deleted with it, so the group is valid again', () => {
    const d = deletedGroup();
    const r = restoreMessGroup(d, groupItem(d));
    expect(r.messMembers.filter((m) => m.groupId === 'g2').map((m) => m.id)).toEqual(['s2', 'm2']);
    expect(validateAppData(r).ok).toBe(true);
    expect(r.trash.map((t) => t.originalId)).toEqual(['m0', 'x1']);
  });

  it('puts the group back between the newer and older groups', () => {
    const d = deletedGroup();
    expect(restoreMessGroup(d, groupItem(d)).messGroups.map((g) => g.id)).toEqual(['g3', 'g2', 'g1']);
  });

  it('leaves a member removed before the group in Trash, where it can be restored on its own', () => {
    const d = deletedGroup();
    expect(messGroupRestoreBlocker(d, groupItem(d))).toBeNull();
    const r = restoreMessGroup(d, groupItem(d));
    expect(r.messMembers.some((m) => m.id === 'm0')).toBe(false);
  });

  it('says why when the group\'s own member was deleted for good', () => {
    const d = deletedGroup();
    const gone = { ...d, trash: d.trash.filter((t) => t.originalId !== 's2') };
    expect(messGroupRestoreBlocker(gone, groupItem(gone))).toBe('This group cannot be restored because its own member was deleted permanently.');
    expect(restoreMessGroup(gone, groupItem(gone))).toBe(gone);
  });

  it('does nothing when the group is already back', () => {
    const d = deletedGroup();
    const back = { ...d, messGroups: [...d.messGroups, group('g2', '2026-12-10T00:00:00.000Z')] };
    expect(restoreMessGroup(back, groupItem(back))).toBe(back);
  });

  it('is used by Trash restore', () => {
    const source = readFileSync(join(process.cwd(), 'src/state/AppProvider.tsx'), 'utf8');
    expect(source).toMatch(/case 'mess_group': return restoreMessGroup\(d, item\);/);
    expect(source).toMatch(/if \(item\.itemType === 'mess_group'\) \{\s*const blocked = messGroupRestoreBlocker\(current, item\);\s*if \(blocked\) return blocked;/);
  });
});

describe('Restoring an expense whose wallet is gone', () => {
  it('asks for the wallet first instead of a technical error', () => {
    const source = readFileSync(join(process.cwd(), 'src/state/AppProvider.tsx'), 'utf8');
    expect(source).toMatch(/\['expense', 'mess_expense'\]\.includes\(item\.itemType\) && typeof payload\.walletId === 'string' && !current\.wallets\.some\(\(x\) => x\.id === payload\.walletId\)\) \{\s*return 'Restore the wallet first; this expense was paid from it\.';/);
  });
});

describe('Mess screen', () => {
  const source = readFileSync(join(process.cwd(), 'src/ui/Mess.tsx'), 'utf8');

  it('saves the wallet and payer that are shown as picked', () => {
    expect(source).toMatch(/const expenseWallet = groupWallets\.find\(\(wallet\) => wallet\.id === expenseWalletId\) \?\? groupWallets\[0\];/);
    expect(source).toMatch(/const walletId = payer\.isSelf \? expenseWallet\?\.id \?\? null : null;/);
    expect(source).toMatch(/label="Paid from[^\n]*value=\{expenseWallet\.id\}/);
    expect(source).toMatch(/label="Paid by"[^\n]*value=\{payer\?\.id \?\? members\[0\]\.id\}/);
  });

  it('wraps a long member or group name inside its chip instead of cutting it off', () => {
    const components = readFileSync(join(process.cwd(), 'src/ui/components.tsx'), 'utf8');
    expect(components).toMatch(/chip: \{\s*minHeight: 40,\s*maxWidth: '100%',/);
  });

  it('lists meals and expenses newest first, like Expenses', () => {
    expect(source).toMatch(/newestFirst\(app\.data\.messMeals\.filter\(/);
    expect(source).toMatch(/newestFirst\(app\.data\.messExpenses\.filter\(/);
  });

  it('orders meals by date, then the one added last first', () => {
    const at = (ms: number) => ms.toString(36);
    const day = Date.UTC(2026, 11, 20, 8);
    const meals = [
      { id: `meal_${at(day)}1abcde`, date: '2026-12-20' },
      { id: `meal_${at(day + 60000)}2abcde`, date: '2026-12-05' },
      { id: `meal_${at(day + 120000)}3abcde`, date: '2026-12-20' },
    ];
    expect(newestFirst(meals).map((m) => m.id)).toEqual([meals[2].id, meals[0].id, meals[1].id]);
  });
});

describe('Wallet overview', () => {
  it('counts a transfer once, though it shows in both wallets', () => {
    const moves = [{ recordId: 'wallet_entry_1' }, { recordId: 'wallet_transfer_1' }, { recordId: 'wallet_transfer_1' }, { recordId: 'exp_1' }];
    expect(countRecords(moves)).toBe(3);
    const source = readFileSync(join(process.cwd(), 'src/ui/Wallets.tsx'), 'utf8');
    expect(source).toMatch(/countOf\(countRecords\(movements\), 'movement'\)/);
  });
});
