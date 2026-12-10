import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { asyncStorageStore } from '../storage/asyncStorageStore';
import { readReminderAction, snoozeReminder, SNOOZE_ACTION } from './reminders';

export const REMINDER_ACTION_TASK = 'reminder-action';

// Android runs this for a notification button pressed while the app is in the background or closed.
// It has to be defined before the app starts, which is why index.ts imports this file first.
TaskManager.defineTask(REMINDER_ACTION_TASK, async ({ data, error }) => {
  if (error) return;
  const press = readReminderAction(data);
  if (press?.action === SNOOZE_ACTION) await snoozeReminder(press, asyncStorageStore).catch(() => {});
});

void Notifications.registerTaskAsync(REMINDER_ACTION_TASK).catch(() => {});
