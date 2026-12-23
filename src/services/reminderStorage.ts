import { parseEarlyTimes, parseSnoozes, type EarlyTimes, type SnoozedReminder } from '../domain/reminders';
import type { KeyValueStore } from '../storage/store';

// Device-local: a snooze is about this device's notifications, not part of the backup.
export const SNOOZES_KEY = 'aio.reminders.snoozed';
// Device-local too: which "1 day before" reminders this device has already set.
export const EARLY_KEY = 'aio.reminders.early';

export async function loadEarlyTimes(store: KeyValueStore): Promise<EarlyTimes> {
  return parseEarlyTimes(await store.getItem(EARLY_KEY));
}

export async function saveEarlyTimes(early: EarlyTimes, store: KeyValueStore): Promise<void> {
  if (Object.keys(early).length === 0) await store.removeItem(EARLY_KEY);
  else await store.setItem(EARLY_KEY, JSON.stringify(early));
}

export async function loadSnoozes(store: KeyValueStore): Promise<SnoozedReminder[]> {
  return parseSnoozes(await store.getItem(SNOOZES_KEY));
}

export async function saveSnoozes(list: SnoozedReminder[], store: KeyValueStore): Promise<void> {
  if (list.length === 0) await store.removeItem(SNOOZES_KEY);
  else await store.setItem(SNOOZES_KEY, JSON.stringify(list));
}
