import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { amountHint, parseMoney } from '../src/domain/money';
import { createTrashRecord, messForTrash, trashTitleWith } from '../src/domain/trash';
import type { MessExpense, MessGroup, MessMeal, MessMember } from '../src/domain/types';

const group = (id: string, currency: string): MessGroup => ({ id, name: id, currency, createdAt: '2026-12-20T08:00:00.000Z' });
const member = (id: string, groupId: string, name: string): MessMember => ({ id, groupId, name, contactId: null, isSelf: false });
const meal = (id: string, memberId: string, halfMealUnits: number): MessMeal => ({ id, groupId: 'flat', memberId, date: '2026-12-20', halfMealUnits });
const expense = (id: string, groupId: string, amountMinor: number, category: string): MessExpense => ({
  id, groupId, amountMinor, date: '2026-12-20', category, note: '', payerMemberId: 'm1', walletId: null,
  allocationMode: 'equal', mealRangeStart: null, mealRangeEnd: null, allocations: [{ memberId: 'm1', amountMinor }],
});

describe('Trash titles for mess records', () => {
  const oldGroup = createTrashRecord('mess_group', group('old', 'JPY'), 'old', 'old', 'JPY');
  const gone = createTrashRecord('mess_member', member('m3', 'flat', 'করিম'), 'm3', 'করিম', 'flat');
  const mess = messForTrash([group('flat', 'BDT')], [member('m1', 'flat', 'Salam')], [oldGroup, gone]);
  const title = trashTitleWith([], mess);

  it('shows the amount of a mess expense in its group currency', () => {
    expect(title(createTrashRecord('mess_expense', expense('x1', 'flat', 7700, 'Food'), 'x1', 'Food', '2026-12-20'))).toBe('৳77.00 · Food');
    expect(title(createTrashRecord('mess_expense', expense('x2', 'old', 500, 'বাজার'), 'x2', 'বাজার', '2026-12-20'))).toBe('¥500 · বাজার');
    expect(title(createTrashRecord('mess_expense', expense('x3', 'lost', 500, 'Food'), 'x3', 'Food', '2026-12-20'))).toBe('Food');
  });

  it('shows the member, meal count and date of a meal, like the Mess list', () => {
    expect(title(createTrashRecord('mess_meal', meal('a', 'm1', 4), 'a', 'Meal count', '2026-12-20'))).toBe('Salam · 2 meals · 2026-12-20');
    expect(title(createTrashRecord('mess_meal', meal('b', 'm3', 1), 'b', 'Meal count', '2026-12-20'))).toBe('করিম · half a meal · 2026-12-20');
    expect(title(createTrashRecord('mess_meal', meal('c', 'lost', 3), 'c', 'Meal count', '2026-12-20'))).toBe('1.5 meals · 2026-12-20');
    expect(title(createTrashRecord('mess_meal', { ...meal('d', 'm1', 2), halfMealUnits: 'x' }, 'd', 'Meal count', '2026-12-20'))).toBe('Meal count');
  });

  it('uses the live and deleted groups and members for names', () => {
    expect(mess.groups.map((g) => g.id)).toEqual(['flat', 'old']);
    expect(mess.members.map((m) => m.id)).toEqual(['m1', 'm3']);
    const source = readFileSync(join(process.cwd(), 'src/app/settings.tsx'), 'utf8');
    expect(source).toContain('trashTitleWith(walletsForTrash(data.wallets, data.trash), messForTrash(data.messGroups, data.messMembers, data.trash))');
  });
});

describe('amount message in Mess and Wallets', () => {
  it('gives an example instead of "greater than zero" for 12.345 or a too big amount', () => {
    expect(parseMoney('12.345', 'BDT')).toBeNull();
    expect(parseMoney('99999999999999999', 'BDT')).toBeNull();
    expect(amountHint('BDT')).toBe('Enter an amount, e.g. 500.50.');
    expect(amountHint('JPY')).toBe('Enter an amount, e.g. 500.');
    for (const file of ['src/ui/Mess.tsx', 'src/ui/Wallets.tsx', 'src/app/money.tsx']) {
      const source = readFileSync(join(process.cwd(), file), 'utf8');
      expect(source).not.toContain('greater than zero in');
      expect(source).toContain('amountHint(');
    }
  });
});
