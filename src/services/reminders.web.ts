import type { EarlyTimes, Reminder, SnoozedReminder } from '../domain/reminders';

// Browsers cannot wake a closed tab at a set time, so on the web reminders are shown inside the app.
export const remindersUseSystemNotifications = false;

export async function allowReminderNotifications(): Promise<boolean> {
  return true;
}

export async function reminderPermission(): Promise<'granted' | 'ask' | 'blocked'> {
  return 'granted';
}

export async function exactRemindersAllowed(): Promise<boolean> {
  return true;
}

export async function allowExactReminders(): Promise<boolean> {
  return true;
}

export async function scheduleReminders(_reminders: Reminder[], _snoozes: SnoozedReminder[] = [], _options: object = {}): Promise<void> {}

export async function clearShownReminders(_findOpen: (keys: string[]) => Set<string>): Promise<void> {}

export async function loadEarlyTimes(_store: unknown): Promise<EarlyTimes> {
  return {};
}

export async function saveEarlyTimes(_early: EarlyTimes, _store: unknown): Promise<void> {}

// Notification buttons are phone-only.
export const SNOOZE_ACTION = 'snooze';
export const DONE_ACTION = 'done';

export interface ReminderAction {
  action: string;
  key: string;
  notificationId: string;
  title: string;
  body: string;
}

export async function loadSnoozes(_store: unknown): Promise<SnoozedReminder[]> {
  return [];
}

export async function saveSnoozes(_list: SnoozedReminder[], _store: unknown): Promise<void> {}

export async function snoozeReminder(_press: ReminderAction, _store: unknown): Promise<void> {}

export async function dismissReminder(_notificationId: string): Promise<void> {}

export function onReminderAction(_handle: (press: ReminderAction) => void): () => void {
  return () => {};
}
