import type { Reminder } from '../domain/reminders';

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

export async function scheduleReminders(_reminders: Reminder[]): Promise<void> {}
