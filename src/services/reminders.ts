import * as Notifications from 'expo-notifications';
import { AndroidAudioContentType, AndroidAudioUsage, AndroidImportance } from 'expo-notifications';
import { Platform } from 'react-native';
import { reminderFireDate, parseSnoozes, SNOOZE_MINUTES, withSnooze, type Reminder, type SnoozedReminder } from '../domain/reminders';
import type { KeyValueStore } from '../storage/store';
import { addInCallReminderTime, setInCallReminderTimes } from '../../modules/reminder-alarm';

// Android fixes a channel's sound when it is first made, so the chime needed a new channel.
const CHANNEL_ID = 'due-reminders-chime';
const OLD_CHANNEL_IDS = ['due-reminders'];
const SOUND = 'reminder_chime.wav';
const TASK_CATEGORY = 'task-due';
const BILL_CATEGORY = 'bill-due';
const SNOOZE_PREFIX = 'snooze:';
// Device-local: a snooze is about this phone's notifications, not part of the backup.
export const SNOOZES_KEY = 'aio.reminders.snoozed';
export const SNOOZE_ACTION = 'snooze';
export const DONE_ACTION = 'done';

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

/** Snooze rings without opening the app; Done opens it, so the task is saved the usual way. */
async function ensureCategories(): Promise<void> {
  const snooze = { identifier: SNOOZE_ACTION, buttonTitle: `Snooze ${SNOOZE_MINUTES} min`, options: { opensAppToForeground: false } };
  await Notifications.setNotificationCategoryAsync(TASK_CATEGORY, [
    snooze,
    { identifier: DONE_ACTION, buttonTitle: 'Mark done', options: { opensAppToForeground: true } },
  ]);
  await Notifications.setNotificationCategoryAsync(BILL_CATEGORY, [snooze]);
}

function categoryFor(key: string): string {
  return key.startsWith('task:') ? TASK_CATEGORY : BILL_CATEGORY;
}

function schedule(identifier: string, key: string, title: string, body: string, date: Date) {
  return Notifications.scheduleNotificationAsync({
    identifier,
    content: { title, body, sound: SOUND, priority: Notifications.AndroidNotificationPriority.MAX, categoryIdentifier: categoryFor(key) },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date, channelId: CHANNEL_ID },
  });
}

/**
 * Replaces every scheduled reminder with `reminders` and the snoozes still due. The app schedules
 * nothing else, so clearing all of them is how changed, paid, finished and deleted items lose their old reminder.
 */
export async function scheduleReminders(reminders: Reminder[], snoozes: SnoozedReminder[] = []): Promise<void> {
  await Notifications.cancelAllScheduledNotificationsAsync();
  setInCallReminderTimes([]);
  if (reminders.length === 0 && snoozes.length === 0) return;
  if (!(await Notifications.getPermissionsAsync()).granted) return;
  await ensureChannel();
  await ensureCategories();
  for (const reminder of reminders) {
    await schedule(reminder.key, reminder.key, reminder.title, reminder.body, reminderFireDate(reminder));
  }
  for (const snooze of snoozes) {
    await schedule(SNOOZE_PREFIX + snooze.key, snooze.key, snooze.title, snooze.body, new Date(snooze.at));
  }
  setInCallReminderTimes([...reminders.map((r) => reminderFireDate(r).getTime()), ...snoozes.map((s) => s.at)]);
}

export async function loadSnoozes(store: KeyValueStore): Promise<SnoozedReminder[]> {
  return parseSnoozes(await store.getItem(SNOOZES_KEY));
}

export async function saveSnoozes(list: SnoozedReminder[], store: KeyValueStore): Promise<void> {
  if (list.length === 0) await store.removeItem(SNOOZES_KEY);
  else await store.setItem(SNOOZES_KEY, JSON.stringify(list));
}

/** A button press on a reminder: which button, which reminder, and what it said. */
export interface ReminderAction {
  action: string;
  key: string;
  notificationId: string;
  title: string;
  body: string;
}

/**
 * Reads a button press as the app's listener gets it and as the background task gets it
 * (Android hands the task the same fields, untyped). Taps on the notification itself are not actions.
 */
export function readReminderAction(payload: unknown): ReminderAction | null {
  const p = payload as { actionIdentifier?: unknown; notification?: { request?: { identifier?: unknown; content?: { title?: unknown; body?: unknown } } } } | null;
  const action = p?.actionIdentifier;
  const request = p?.notification?.request;
  const id = request?.identifier;
  if ((action !== SNOOZE_ACTION && action !== DONE_ACTION) || typeof id !== 'string') return null;
  const key = id.startsWith(SNOOZE_PREFIX) ? id.slice(SNOOZE_PREFIX.length) : id;
  if (!/^(task|bill):/.test(key)) return null;
  const title = typeof request?.content?.title === 'string' ? request.content.title : 'Reminder';
  const body = typeof request?.content?.body === 'string' ? request.content.body : '';
  return { action, key, notificationId: id, title, body };
}

/** Rings again in SNOOZE_MINUTES. Running it twice for one press (app and task both hear it) is harmless. */
export async function snoozeReminder(press: ReminderAction, store: KeyValueStore, now = Date.now()): Promise<void> {
  const snooze: SnoozedReminder = { key: press.key, title: press.title, body: press.body, at: now + SNOOZE_MINUTES * 60_000 };
  await Notifications.dismissNotificationAsync(press.notificationId).catch(() => {});
  await saveSnoozes(withSnooze(await loadSnoozes(store), snooze), store);
  await ensureChannel();
  await ensureCategories();
  await schedule(SNOOZE_PREFIX + snooze.key, snooze.key, snooze.title, snooze.body, new Date(snooze.at));
  addInCallReminderTime(snooze.at);
}

export async function dismissReminder(notificationId: string): Promise<void> {
  await Notifications.dismissNotificationAsync(notificationId).catch(() => {});
}

/** Button presses while the app is running, plus the one that opened it. Returns the unsubscribe. */
export function onReminderAction(handle: (press: ReminderAction) => void): () => void {
  // The press that opened the app can arrive both as the launch response and through the listener.
  const seen = new Set<string>();
  const take = (response: unknown) => {
    const press = readReminderAction(response);
    if (!press) return;
    const shownAt = (response as { notification?: { date?: unknown } }).notification?.date;
    const once = `${press.action}|${press.notificationId}|${String(shownAt)}`;
    if (seen.has(once)) return;
    seen.add(once);
    handle(press);
  };
  const subscription = Notifications.addNotificationResponseReceivedListener(take);
  const launch = Notifications.getLastNotificationResponse();
  if (launch) {
    Notifications.clearLastNotificationResponse();
    take(launch);
  }
  return () => subscription.remove();
}
