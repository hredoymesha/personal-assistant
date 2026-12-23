import * as Notifications from 'expo-notifications';
import { AndroidAudioContentType, AndroidAudioUsage, AndroidImportance } from 'expo-notifications';
import { Platform } from 'react-native';
import { toDateStr } from '../domain/dates';
import {
  lastPassedAlarms,
  notificationReminderKey,
  outdatedReminders,
  reminderFireDate,
  SNOOZE_MINUTES,
  SNOOZE_PREFIX,
  withSnooze,
  type FindOpen,
  type Reminder,
  type ReminderAlarm,
  type SnoozedReminder,
} from '../domain/reminders';
import type { KeyValueStore } from '../storage/store';
import { addInCallReminderTime, setInCallReminderTimes } from '../../modules/reminder-alarm';
import { loadSnoozes, saveSnoozes } from './reminderStorage';

export { loadEarlyTimes, loadSnoozes, saveEarlyTimes, saveSnoozes, SNOOZES_KEY } from './reminderStorage';

// Android fixes a channel's sound when it is first made, so the chime needed a new channel.
const CHANNEL_ID = 'due-reminders-chime';
const OLD_CHANNEL_IDS = ['due-reminders'];
const SOUND = 'reminder_chime.wav';
const TASK_CATEGORY = 'task-due';
const BILL_CATEGORY = 'bill-due';
// A reminder this late is not coming by itself any more, or is held back by battery saving.
const LATE_MS = 60_000;
export const SNOOZE_ACTION = 'snooze';
export const DONE_ACTION = 'done';

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

export const remindersUseSystemNotifications = true;
export const remindersCanNotify = true;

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

/** Without a time it shows at once. */
function schedule({ id, title, body, at }: Omit<ReminderAlarm, 'at'> & { at?: number }) {
  return Notifications.scheduleNotificationAsync({
    identifier: id,
    content: { title, body, sound: SOUND, priority: Notifications.AndroidNotificationPriority.MAX, categoryIdentifier: categoryFor(notificationReminderKey(id) ?? id) },
    trigger: at === undefined
      ? { channelId: CHANNEL_ID }
      : { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(at), channelId: CHANNEL_ID },
  });
}

/** What the phone has waiting now, or null when it cannot say. */
async function waitingAlarms(): Promise<ReminderAlarm[] | null> {
  try {
    return (await Notifications.getAllScheduledNotificationsAsync()).map(({ identifier, content, trigger }) => {
      const at = (trigger as { value?: unknown } | null)?.value;
      return { id: identifier, title: content.title ?? '', body: content.body ?? '', at: typeof at === 'number' ? at : NaN };
    });
  } catch {
    return null;
  }
}

interface ScheduleOptions {
  /** Set unchanged alarms again too: after the app starts or on-time permission changes. */
  all?: boolean;
  /** Which of these reminders are about something still open. */
  findOpen?: FindOpen;
}

/**
 * Makes the phone's alarms match `reminders` and the snoozes still due. Only what differs is
 * touched, so closing the app halfway never leaves the other reminders unset.
 */
export async function scheduleReminders(reminders: Reminder[], snoozes: SnoozedReminder[] = [], { all = true, findOpen = () => new Set() }: ScheduleOptions = {}): Promise<void> {
  const wanted: ReminderAlarm[] = [
    ...reminders.map((r) => ({ id: r.key, title: r.title, body: r.body, at: reminderFireDate(r).getTime() })),
    ...snoozes.map((s) => ({ ...s, id: SNOOZE_PREFIX + s.key })),
  ];
  const { granted } = await Notifications.getPermissionsAsync();
  const waiting = granted ? await waitingAlarms() : null;
  if (waiting === null) {
    await Notifications.cancelAllScheduledNotificationsAsync();
    setInCallReminderTimes([]);
    if (!granted || wanted.length === 0) return;
  }

  const wantedIds = new Set(wanted.map((a) => a.id));
  const old = (waiting ?? []).filter((a) => !wantedIds.has(a.id));
  const late = lastPassedAlarms(old, findOpen);
  for (const alarm of old) {
    if (!late.includes(alarm)) await Notifications.cancelScheduledNotificationAsync(alarm.id);
  }
  setInCallReminderTimes(wanted.map((a) => a.at));

  const now = new Map((waiting ?? []).map((a) => [a.id, a]));
  const same = (a: ReminderAlarm) => {
    const b = now.get(a.id);
    return b !== undefined && a.at === b.at && a.title === b.title && a.body === b.body;
  };
  const changed = wanted.filter((a) => !same(a));
  const toSet = all ? [...changed, ...wanted.filter(same)] : changed;
  const toShow = all ? late.filter((a) => a.at < Date.now() - LATE_MS) : [];
  if (toSet.length === 0 && toShow.length === 0) return;
  await ensureChannel();
  await ensureCategories();
  for (const alarm of toSet) await schedule(alarm);
  for (const { id, title, body, at } of toShow) {
    await schedule({ id, title: toDateStr(new Date(at)) === toDateStr(new Date()) ? title : 'Missed reminder', body });
    await Notifications.cancelScheduledNotificationAsync(id);
  }
}

/** Takes away shown reminders whose task or bill is done, paid, moved or deleted, or has a newer one showing. */
export async function clearShownReminders(findOpen: FindOpen): Promise<void> {
  const shown = await Notifications.getPresentedNotificationsAsync();
  const outdated = outdatedReminders(shown.map((n) => ({ id: n.request.identifier, at: n.date })), findOpen);
  for (const id of outdated) await dismissReminder(id);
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
  const key = notificationReminderKey(id);
  if (!key) return null;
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
  await schedule({ ...snooze, id: SNOOZE_PREFIX + snooze.key });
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

// Only a browser has tabs, asks from the page itself or can be held back by the computer's own settings.
export function onReminderPermissionChange(_handle: () => void): () => void {
  return () => {};
}

export function onOtherTabSave(_handle: () => void): () => void {
  return () => {};
}

export async function tryReminderNotification(): Promise<boolean> {
  return true;
}
