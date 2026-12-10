import * as Notifications from 'expo-notifications';
import { AndroidAudioContentType, AndroidAudioUsage, AndroidImportance } from 'expo-notifications';
import { Platform } from 'react-native';
import { reminderFireDate, type Reminder } from '../domain/reminders';

// Android fixes a channel's sound when it is first made, so the chime needed a new channel.
const CHANNEL_ID = 'due-reminders-chime';
const OLD_CHANNEL_IDS = ['due-reminders'];
const SOUND = 'reminder_chime.wav';

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

export const remindersUseSystemNotifications = true;

/** Asks for notification permission, when the user turns reminders on or the first time there is something to remind. */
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

/** Notifications allowed, not decided yet (can ask), or blocked. */
export async function reminderPermission(): Promise<'granted' | 'ask' | 'blocked'> {
  const p = await Notifications.getPermissionsAsync();
  return p.granted ? 'granted' : p.canAskAgain ? 'ask' : 'blocked';
}

/** A soft chime played at alarm volume, so it is heard like an alarm but isn't harsh. */
async function ensureChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: 'Due dates',
    description: 'Tasks and Cycle bills that are due',
    importance: AndroidImportance.MAX,
    sound: SOUND,
    audioAttributes: { usage: AndroidAudioUsage.ALARM, contentType: AndroidAudioContentType.SONIFICATION },
    enableVibrate: true,
    vibrationPattern: [0, 400, 250, 400],
  });
  for (const id of OLD_CHANNEL_IDS) await Notifications.deleteNotificationChannelAsync(id).catch(() => {});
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
      content: { title: reminder.title, body: reminder.body, sound: SOUND, priority: Notifications.AndroidNotificationPriority.MAX },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: reminderFireDate(reminder), channelId: CHANNEL_ID },
    });
  }
}
