import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { Platform } from 'react-native';
import { reminderFireDate, type Reminder } from '../domain/reminders';

const CHANNEL_ID = 'due-reminders';

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

export const remindersUseSystemNotifications = true;

/** Asks for notification permission. Called only when the user turns reminders on. */
export async function allowReminderNotifications(): Promise<boolean> {
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  if (!current.canAskAgain) return false;
  return (await Notifications.requestPermissionsAsync()).granted;
}

/**
 * Android 12+ can hold alarms back for minutes in battery saving unless the app may set exact
 * alarms. Scheduling uses exact alarms on its own once this is allowed.
 */
export async function exactRemindersAllowed(): Promise<boolean> {
  return (await Notifications.getExactAlarmPermissionsAsync()).granted;
}

/** Opens Android's "Alarms & reminders" setting for this app; resolves when the user comes back. */
export async function allowExactReminders(): Promise<boolean> {
  return (await Notifications.requestExactAlarmPermissionsAsync()).granted;
}

async function ensureChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: 'Due dates',
    importance: AndroidImportance.HIGH,
  });
}

/**
 * Replaces every scheduled reminder with `reminders`. The app schedules nothing else, so clearing
 * all of them is how changed, paid, finished and deleted items lose their old reminder.
 */
export async function scheduleReminders(reminders: Reminder[]): Promise<void> {
  await Notifications.cancelAllScheduledNotificationsAsync();
  if (reminders.length === 0) return;
  if (!(await Notifications.getPermissionsAsync()).granted) return;
  await ensureChannel();
  for (const reminder of reminders) {
    await Notifications.scheduleNotificationAsync({
      identifier: reminder.key,
      content: { title: reminder.title, body: reminder.body },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: reminderFireDate(reminder), channelId: CHANNEL_ID },
    });
  }
}
