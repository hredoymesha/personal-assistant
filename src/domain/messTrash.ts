import { deletedTogether } from './trash';
import type { AppData, MessGroup, MessMember, TrashRecord } from './types';

// Members the user removed one by one before the group stay in Trash.
const membersDeletedWith = (d: AppData, groupItem: TrashRecord): TrashRecord[] => d.trash.filter((item) =>
  item.itemType === 'mess_member'
  && (item.data as Partial<MessMember> | null)?.groupId === groupItem.originalId
  && deletedTogether(groupItem, item));

export function messGroupRestoreBlocker(d: AppData, groupItem: TrashRecord): string | null {
  if (d.messGroups.some((g) => g.id === groupItem.originalId)) return null;
  const hasSelf = membersDeletedWith(d, groupItem).some((item) => (item.data as MessMember).isSelf);
  return hasSelf ? null : 'This group cannot be restored because its own member was deleted permanently.';
}

/** The group comes back with the members deleted with it; a group without its own member is not valid. */
export function restoreMessGroup(d: AppData, groupItem: TrashRecord): AppData {
  if (d.messGroups.some((g) => g.id === groupItem.originalId) || messGroupRestoreBlocker(d, groupItem)) return d;
  const group = groupItem.data as MessGroup;
  const memberItems = membersDeletedWith(d, groupItem);
  const liveIds = new Set(d.messMembers.map((m) => m.id));
  const members = memberItems.map((item) => item.data as MessMember).filter((m) => !liveIds.has(m.id));
  // Groups are kept newest first.
  const at = d.messGroups.findIndex((g) => g.createdAt < group.createdAt);
  const messGroups = at < 0 ? [...d.messGroups, group] : [...d.messGroups.slice(0, at), group, ...d.messGroups.slice(at)];
  const restored = new Set([groupItem.id, ...memberItems.map((item) => item.id)]);
  return {
    ...d,
    messGroups,
    messMembers: [...d.messMembers, ...members],
    trash: d.trash.filter((item) => !restored.has(item.id)),
  };
}
