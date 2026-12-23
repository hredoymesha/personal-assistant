import * as Notifications from 'expo-notifications';
import { AndroidAudioContentType, AndroidAudioUsage, AndroidImportance } from 'expo-notifications';
import { Platform } from 'react-native';
import { toDateStr } from '../domain/dates';
import {
  keyDueDate,
  parseEarlyTimes,
  parseSnoozes,
  reminderFireDate,
  reminderItem,
  SNOOZE_MINUTES,
  withSnooze,
  type EarlyTimes,
  type Reminder,
  type SnoozedReminder,
} from '../domain/reminders';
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
// Device-local too: which "1 day before" reminders this phone has already set.
export const EARLY_KEY = 'aio.reminders.early';
// A reminder this late is not coming by itself any more, or is held back by battery saving.
const LATE_MS = 60_000;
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

/** The task or bill a notification is about, or null when it is not a reminder. */
function reminderKey(notificationId: string): string | null {
  const key = notificationId.startsWith(SNOOZE_PREFIX) ? notificationId.slice(SNOOZE_PREFIX.length) : notificationId;
  return keyDueDate(key) ? key : null;
}

/** One alarm on the phone: a reminder or a snoozed one. */
interface Alarm {
  id: string;
  title: string;
  body: string;
  at: number;
}

/** Without a time it shows at once. */
function schedule({ id, title, body, at }: Omit<Alarm, 'at'> & { at?: number }) {
  return Notifications.scheduleNotificationAsync({
    identifier: id,
    content: { title, body, sound: SOUND, priority: Notifications.AndroidNotificationPriority.MAX, categoryIdentifier: categoryFor(reminderKey(id) ?? id) },
    trigger: at === undefined
      ? { channelId: CHANNEL_ID }
      : { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(at), channelId: CHANNEL_ID },
  });
}

/** What the phone has waiting now, or null when it cannot say. */
async function waitingAlarms(): Promise<Alarm[] | null> {
  try {
    return (await Notifications.getAllScheduledNotificationsAsync()).map(({ identifier, content, trigger }) => {
      const at = (trigger as { value?: unknown } | null)?.value;
      return { id: identifier, title: content.title ?? '', body: content.body ?? '', at: typeof at === 'number' ? at : NaN };
    });
  } catch {
    return null;
  }
}

type FindOpen = (keys: string[]) => Set<string>;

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
  const wanted: Alarm[] = [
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
  const late = lateAlarms(old, findOpen);
  for (const alarm of old) {
    if (!late.includes(alarm)) await Notifications.cancelScheduledNotificationAsync(alarm.id);
  }
  setInCallReminderTimes(wanted.map((a) => a.at));

  const now = new Map((waiting ?? []).map((a) => [a.id, a]));
  const same = (a: Alarm) => {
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

/** Alarms whose time has passed but that have not rung, for things still open; the last one of each task or bill. */
function lateAlarms(alarms: Alarm[], findOpen: FindOpen): Alarm[] {
  const passed = alarms.filter((a) => a.at <= Date.now() && reminderKey(a.id));
  if (passed.length === 0) return [];
  const open = findOpen(passed.map((a) => reminderKey(a.id) as string));
  const last = new Map<string, Alarm>();
  for (const alarm of passed.sort((a, b) => a.at - b.at)) {
    const key = reminderKey(alarm.id) as string;
    if (open.has(key)) last.set(reminderItem(key), alarm);
  }
  return [...last.values()];
}

/** Takes away shown reminders whose task or bill is done, paid, moved or deleted, or has a newer one showing. */
export async function clearShownReminders(findOpen: FindOpen): Promise<void> {
  const shown = (await Notifications.getPresentedNotificationsAsync())
    .map((n) => ({ id: n.request.identifier, key: reminderKey(n.request.identifier) ?? '', at: n.date }))
    .filter((n) => n.key !== '');
  if (shown.length === 0) return;
  const open = findOpen(shown.map((n) => n.key));
  const newest = new Map<string, number>();
  for (const { key, at } of shown) {
    if (open.has(key)) newest.set(reminderItem(key), Math.max(at, newest.get(reminderItem(key)) ?? 0));
  }
  for (const { id, key, at } of shown) {
    if (!open.has(key) || at < (newest.get(reminderItem(key)) ?? 0)) await dismissReminder(id);
  }
}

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
  const key = reminderKey(id);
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
