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
import { DATA_KEY } from '../storage/repository';
import type { KeyValueStore } from '../storage/store';
import { loadSnoozes, saveSnoozes } from './reminderStorage';

export { loadEarlyTimes, loadSnoozes, saveEarlyTimes, saveSnoozes } from './reminderStorage';

export const SNOOZE_ACTION = 'snooze';
export const DONE_ACTION = 'done';

// A browser cannot wake a closed tab at a set time, so reminders ring only while the app is open.
export const remindersUseSystemNotifications = false;
export const remindersCanNotify =
  typeof window !== 'undefined' && window.isSecureContext && 'Notification' in window && 'serviceWorker' in navigator;

const RUNG_KEY = 'aio.reminders.rung';
const MAX_RUNG = 200;
// Browsers stop timers while the computer sleeps, so the clock is looked at this often.
const CHECK_MS = 30_000;
const ICON = '/favicon.ico';

export interface ReminderAction {
  action: string;
  key: string;
  notificationId: string;
  title: string;
  body: string;
  /** When the button was pressed, the same in every tab. */
  at: number;
}

export async function reminderPermission(): Promise<'granted' | 'ask' | 'blocked'> {
  if (!remindersCanNotify) return 'blocked';
  const { permission } = Notification;
  return permission === 'granted' ? 'granted' : permission === 'denied' ? 'blocked' : 'ask';
}

/** Browsers show the question only right after a tap. */
export async function allowReminderNotifications(): Promise<boolean> {
  return remindersCanNotify && (await Notification.requestPermission()) === 'granted';
}

export function onReminderPermissionChange(handle: () => void): () => void {
  if (!remindersCanNotify || !navigator.permissions) return () => {};
  let status: PermissionStatus | null = null;
  let stopped = false;
  navigator.permissions.query({ name: 'notifications' }).then((found) => {
    if (stopped) return;
    status = found;
    status.addEventListener('change', handle);
  }, () => {});
  return () => {
    stopped = true;
    status?.removeEventListener('change', handle);
  };
}

export async function exactRemindersAllowed(): Promise<boolean> {
  return true;
}

export async function allowExactReminders(): Promise<boolean> {
  return true;
}

async function worker(): Promise<ServiceWorkerRegistration> {
  await navigator.serviceWorker.register('/sw.js');
  return navigator.serviceWorker.ready;
}

async function show(id: string, title: string, body: string, at: number): Promise<void> {
  const snooze = { action: SNOOZE_ACTION, title: `Snooze ${SNOOZE_MINUTES} min` };
  const actions = notificationReminderKey(id)?.startsWith('task:') ? [snooze, { action: DONE_ACTION, title: 'Mark done' }] : [snooze];
  await (await worker()).showNotification(title, { body, tag: id, icon: ICON, data: at, actions } as NotificationOptions);
}

/** Shows one notification and says whether the computer let it through. */
export async function tryReminderNotification(): Promise<boolean> {
  const tag = 'reminders-on';
  const registration = await worker();
  await registration.showNotification('Reminders', { body: 'Notifications are on.', tag, icon: ICON });
  return (await registration.getNotifications({ tag })).length > 0;
}

let alarms: ReminderAlarm[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;

function setTimer(): void {
  clearTimeout(timer);
  if (alarms.length === 0) return;
  const next = Math.min(...alarms.map((a) => a.at)) - Date.now();
  timer = setTimeout(() => { void ring().catch(() => {}).then(setTimer); }, Math.min(Math.max(next, 0), CHECK_MS));
}

/** Shows what has come due in this tab, unless another tab already did. */
async function ring(findOpen: FindOpen = (keys) => new Set(keys)): Promise<void> {
  const passed = alarms.filter((a) => a.at <= Date.now());
  alarms = alarms.filter((a) => !passed.includes(a));
  for (const { id, title, body, at } of lastPassedAlarms(passed, findOpen)) {
    if (!(await firstToRing(id, at))) continue;
    const heading = toDateStr(new Date(at)) === toDateStr(new Date()) ? title : 'Missed reminder';
    await show(id, heading, body, at).catch(() => {});
  }
}

/** True in one tab only. That tab keeps the lock, because the others see its note of what rang a moment later. */
function firstToRing(id: string, at: number): Promise<boolean> {
  const take = () => {
    const rung = readRung();
    if (rung.some((r) => r.id === id && r.at >= at)) return false;
    const next = [...rung.filter((r) => r.id !== id), { id, at }].slice(-MAX_RUNG);
    try { localStorage.setItem(RUNG_KEY, JSON.stringify(next)); } catch { /* storage is full: better twice than not at all */ }
    return true;
  };
  if (!navigator.locks) return Promise.resolve(take());
  return new Promise((resolve, reject) => {
    navigator.locks.request(`${RUNG_KEY}.${id}.${at}`, { ifAvailable: true }, async (lock) => {
      const first = lock !== null && take();
      resolve(first);
      if (first) await new Promise(() => {});
    }).catch(reject);
  });
}

function readRung(): { id: string; at: number }[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(RUNG_KEY) ?? '[]');
    return Array.isArray(saved) ? saved.filter((r) => typeof r?.id === 'string' && Number.isFinite(r.at)) : [];
  } catch {
    return [];
  }
}

export async function scheduleReminders(reminders: Reminder[], snoozes: SnoozedReminder[] = [], { findOpen = () => new Set() }: { all?: boolean; findOpen?: FindOpen } = {}): Promise<void> {
  const allowed = (await reminderPermission()) === 'granted';
  // The new list holds only what is still ahead, so what came due since the last look rings first.
  if (allowed) await ring(findOpen).catch(() => {});
  alarms = !allowed ? [] : [
    ...reminders.map((r) => ({ id: r.key, title: r.title, body: r.body, at: reminderFireDate(r).getTime() })),
    ...snoozes.map(({ key, title, body, at }) => ({ id: SNOOZE_PREFIX + key, title, body, at })),
  ];
  setTimer();
}

export async function clearShownReminders(findOpen: FindOpen): Promise<void> {
  if ((await reminderPermission()) !== 'granted') return;
  const registration = await navigator.serviceWorker.getRegistration();
  const shown = (await registration?.getNotifications()) ?? [];
  const outdated = outdatedReminders(shown.map((n) => ({ id: n.tag, at: Number(n.data) })), findOpen);
  for (const notification of shown) {
    if (outdated.includes(notification.tag)) notification.close();
  }
}

export async function snoozeReminder(press: ReminderAction, store: KeyValueStore): Promise<void> {
  const { key, title, body } = press;
  const snooze: SnoozedReminder = { key, title, body, at: press.at + SNOOZE_MINUTES * 60_000 };
  await saveSnoozes(withSnooze(await loadSnoozes(store), snooze), store);
  const id = SNOOZE_PREFIX + key;
  alarms = [...alarms.filter((a) => a.id !== id), { id, title, body, at: snooze.at }];
  setTimer();
}

export async function dismissReminder(_notificationId: string): Promise<void> {}

function readPress(data: unknown): ReminderAction | null {
  const press = (data as { reminder?: Record<string, unknown> } | null)?.reminder;
  if (!press || (press.action !== SNOOZE_ACTION && press.action !== DONE_ACTION)) return null;
  const { id, title, body, at } = press;
  if (typeof id !== 'string' || typeof title !== 'string' || typeof body !== 'string' || typeof at !== 'number') return null;
  const key = notificationReminderKey(id);
  return key ? { action: press.action, key, notificationId: id, title, body, at } : null;
}

// A press can open the app, so it may arrive before the saved data is loaded.
const waiting: ReminderAction[] = [];
let handler: ((press: ReminderAction) => void) | null = null;
if (remindersCanNotify) {
  navigator.serviceWorker.addEventListener('message', ({ data }) => {
    const press = readPress(data);
    if (press && handler) handler(press);
    else if (press) waiting.push(press);
  });
}

export function onReminderAction(handle: (press: ReminderAction) => void): () => void {
  handler = handle;
  for (const press of waiting.splice(0)) handle(press);
  return () => { if (handler === handle) handler = null; };
}

/** Another tab saved or erased the data, so what this tab holds is out of date. */
export function onOtherTabSave(handle: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const listen = (event: StorageEvent) => { if (event.key === DATA_KEY || event.key === null) handle(); };
  window.addEventListener('storage', listen);
  return () => window.removeEventListener('storage', listen);
}
