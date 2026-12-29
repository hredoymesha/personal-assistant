import type { AppData, MessAllocation, TrashItemType, TrashRecord } from './types';
import { purgeExpiredTrash } from './trash';

interface Parent { type: TrashItemType; id: unknown; name: string }

const wallet = (id: unknown): Parent => ({ type: 'wallet', id, name: 'its wallet' });
const member = (id: unknown, name: string): Parent => ({ type: 'mess_member', id, name });

/** The records this one points at. A mess group comes before its members. */
function parentsOf(item: TrashRecord): Parent[] {
  const v = item.data as Record<string, unknown>;
  const group: Parent = { type: 'mess_group', id: v.groupId, name: 'its group' };
  switch (item.itemType) {
    case 'expense':
    case 'wallet_entry': return [wallet(v.walletId)];
    case 'wallet_transfer': return [wallet(v.fromWalletId), wallet(v.toWalletId)];
    case 'mess_member': return [group];
    case 'mess_meal': return [group, member(v.memberId, 'its member')];
    case 'mess_expense': return [
      group,
      member(v.payerMemberId, 'the member who paid'),
      ...(Array.isArray(v.allocations) ? v.allocations : []).map((share: MessAllocation) => member(share.memberId, 'a member who shares it')),
      wallet(v.walletId),
    ];
    case 'daily_expense': return [{ type: 'daily_expense_sheet', id: v.sheetId, name: 'its sheet' }];
    case 'cycle_payment': return [{ type: 'cycle_bill', id: v.billId, name: 'its bill' }];
    default: return [];
  }
}

function inUse(d: AppData, { type, id }: Parent): boolean {
  switch (type) {
    case 'wallet': return d.wallets.some((x) => x.id === id);
    case 'mess_group': return d.messGroups.some((x) => x.id === id);
    case 'mess_member': return d.messMembers.some((x) => x.id === id);
    case 'daily_expense_sheet': return d.dailyExpenseSheets.some((x) => x.id === id);
    case 'cycle_bill': return (d.cycleBills ?? []).some((x) => x.id === id);
    default: return false;
  }
}

/** The first parent that is neither in use nor in Trash, so it can never come back. */
function lostParent(d: AppData, item: TrashRecord): Parent | undefined {
  const trash = purgeExpiredTrash(d.trash);
  return parentsOf(item).find((parent) => typeof parent.id === 'string' && !inUse(d, parent)
    && !trash.some((x) => x.itemType === parent.type && x.originalId === parent.id));
}

/** Returns why the record can never come back, or null. */
export function lostParentBlocker(d: AppData, item: TrashRecord): string | null {
  const lost = lostParent(d, item);
  return lost ? `This can't be restored: ${lost.name} was deleted permanently.` : null;
}

/** An expense is complete without its wallet, so it comes back without one that was deleted for good. */
export function withoutLostWallet(d: AppData, item: TrashRecord): TrashRecord {
  if (item.itemType !== 'expense' || !lostParent(d, item)) return item;
  return { ...item, data: { ...(item.data as AppData['expenses'][number]), walletId: null } };
}
