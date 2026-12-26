import { computeGroupedMonthSheet } from './cycle';
import { addDays, addMonths, compareStr, isValidDateStr, toDateStr, toLocalStamp, type DateStr } from './dates';
import { formatMoney } from './money';
import { repeatOnOrAfter } from './recurrence';
import { activeTasks } from './summaries';
import type { AppData, ReminderSettings, Task } from './types';

// On unless turned off; the phone asks for notification permission the first time there is something to remind.
export const DEFAULT_REMINDERS: ReminderSettings = { enabled: true, when: 'same_day', time: '09:00' };

// Android keeps a few hundred alarms per app; the nearest ones are enough because the list is
// rebuilt every time the data changes or the app opens.
const MAX_SCHEDULED = 60;
// A repeating task left undone rings again on its next dates too, even if the app is not opened.
const REPEATS_AHEAD = 14;

export interface Reminder {
  /** Stable per item, so the same reminder is not shown twice. */
  key: string;
  title: string;
  body: string;
  /** The end of `body`, a time or an amount, that stays readable when a long name is cut. */
  ending?: string;
  dueDate: DateStr;
  /** Day and "HH:mm" time the reminder fires. */
  date: DateStr;
  time: string;
}

export function reminderSettings(data: AppData): ReminderSettings {
  return data.settings.reminders ?? DEFAULT_REMINDERS;
}

function fireTime(settings: ReminderSettings, dueDate: DateStr, dueTime: string | null): { date: DateStr; time: string } {
  if (settings.when === 'day_before') return { date: addDays(dueDate, -1), time: settings.time };
  // A task with its own time rings at that time; the reminder time is for things due "some time today".
  return { date: dueDate, time: dueTime ?? settings.time };
}

interface DueItem {
  key: string;
  kind: 'Task' | 'Bill';
  text: string;
  ending?: string;
  dueDate: DateStr;
  dueTime: string | null;
  task?: Task;
}

function taskDue(task: Task, dueDate: DateStr): DueItem {
  const ending = task.dueTime ? `at ${task.dueTime}` : undefined;
  const text = ending ? `${task.title} ${ending}` : task.title;
  return { key: `task:${task.id}:${dueDate}`, kind: 'Task', text, ending, dueDate, dueTime: task.dueTime, task };
}

function toReminder(item: DueItem, settings: ReminderSettings): Reminder {
  const label = settings.when === 'day_before' ? 'due tomorrow' : 'due today';
  return { key: item.key, title: `${item.kind} ${label}`, body: item.text, ending: item.ending, dueDate: item.dueDate, ...fireTime(settings, item.dueDate, item.dueTime) };
}

function byTime(a: Reminder, b: Reminder): number {
  return compareStr(`${a.date} ${a.time}`, `${b.date} ${b.time}`) || compareStr(a.key, b.key);
}

/** Open tasks and unpaid Cycle bills due from `today` on. A late repeating task counts from its next date. */
function dueItems(data: AppData, today: DateStr): DueItem[] {
  const out: DueItem[] = [];

  for (const task of activeTasks(data.tasks)) {
    if (task.done || !task.dueDate) continue;
    const dueDate = task.dueDate >= today ? task.dueDate : repeatOnOrAfter(task, today);
    if (dueDate) out.push(taskDue(task, dueDate));
  }

  for (const monthKey of [today.slice(0, 7), addMonths(today, 1).slice(0, 7)]) {
    const sheet = computeGroupedMonthSheet(monthKey, 'default_user', data.cycleBills ?? [], data.cycleGroups ?? [], data.cyclePayments ?? [], data.cycleMonths ?? [], today, data.cycleBillOverrides ?? []);
    for (const state of sheet.groups.flatMap((group) => group.billStates)) {
      const { bill } = state;
      if (state.status === 'paid' || state.status === 'paused' || state.remainingMinor <= 0 || state.computedDueDate < today) continue;
      const ending = `${formatMoney(state.remainingMinor, bill.currency)} left to pay`;
      out.push({
        key: `bill:${bill.id}:${state.computedDueDate}`,
        kind: 'Bill',
        text: `${bill.name}: ${ending}`,
        ending,
        dueDate: state.computedDueDate,
        dueTime: null,
      });
    }
  }

  return out;
}

/** Every open task and unpaid Cycle bill due from `today` on, with the time its reminder fires. */
export function allReminders(data: AppData, today: DateStr): Reminder[] {
  const settings = reminderSettings(data);
  return dueItems(data, today).map((item) => toReminder(item, settings)).sort(byTime);
}

/** When each "1 day before" reminder was set to ring, in ms by key; kept on the device only. */
export type EarlyTimes = Record<string, number>;

/**
 * Reminders to hand to the phone's alarm system: only those still in the future. An item added or
 * moved after its day-before time has passed rings on the due day instead.
 */
export function remindersToSchedule(data: AppData, now: Date, early: EarlyTimes = {}): Reminder[] {
  const settings = reminderSettings(data);
  if (!settings.enabled) return [];
  const stamp = toLocalStamp(now);
  const ahead = (r: Reminder) => `${r.date} ${r.time}` > stamp;
  const plan = (item: DueItem) => {
    const r = toReminder(item, settings);
    const rang = early[item.key] <= now.getTime();
    return ahead(r) || rang || settings.when === 'same_day' ? r : toReminder(item, { ...settings, when: 'same_day' });
  };
  const items = dueItems(data, toDateStr(now));
  const first = items.map(plan).filter(ahead).sort(byTime).slice(0, MAX_SCHEDULED);
  const repeats = items
    .filter((item) => item.task && item.task.recurrence !== 'none')
    .sort((a, b) => compareStr(a.dueDate, b.dueDate))
    .slice(0, MAX_SCHEDULED)
    .flatMap(({ task, dueDate }) => laterDates(task as Task, dueDate).map((day) => plan(taskDue(task as Task, day))))
    .filter(ahead)
    .sort(byTime)
    .slice(0, MAX_SCHEDULED);
  return [...first, ...repeats].sort(byTime);
}

function laterDates(task: Task, from: DateStr): DateStr[] {
  const out: DateStr[] = [];
  let day = repeatOnOrAfter(task, addDays(from, 1));
  while (day && out.length < REPEATS_AHEAD) {
    out.push(day);
    day = repeatOnOrAfter(task, addDays(day, 1));
  }
  return out;
}

/** What to remember once `plan` is set: day-before times still ahead, and those that rang for days not yet over. */
export function earlyTimesAfter(plan: readonly Reminder[], early: EarlyTimes, now: Date): EarlyTimes {
  const today = toDateStr(now);
  const rang = Object.entries(early).filter(([key, at]) => at <= now.getTime() && (keyDueDate(key) ?? '') >= today);
  const waiting = plan.filter((r) => r.date < r.dueDate).map((r) => [r.key, reminderFireDate(r).getTime()] as const);
  return Object.fromEntries([...rang, ...waiting]);
}

export function parseEarlyTimes(raw: string | null): EarlyTimes {
  try {
    const saved: unknown = JSON.parse(raw ?? '{}');
    if (typeof saved !== 'object' || saved === null) return {};
    return Object.fromEntries(Object.entries(saved).filter(([key, at]) => keyDueDate(key) !== null && Number.isFinite(at)));
  } catch {
    return {};
  }
}

/** Reminders whose time has come and whose item is not yet overdue, for showing inside the app. */
export function remindersShowingNow(data: AppData, now: Date): Reminder[] {
  if (!reminderSettings(data).enabled) return [];
  const stamp = toLocalStamp(now);
  const today = toDateStr(now);
  return allReminders(data, today)
    .filter((r) => `${r.date} ${r.time}` <= stamp)
    .map((r) => (r.dueDate === today ? { ...r, title: r.title.replace('due tomorrow', 'due today') } : r));
}

export function reminderFireDate(reminder: Reminder): Date {
  const [y, m, d] = reminder.date.split('-').map(Number);
  const [hh, mm] = reminder.time.split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm);
}

export const SNOOZE_MINUTES = 10;
const MAX_SNOOZES = 20;

/** A reminder put off from its notification; kept on the device only, outside the backup. */
export interface SnoozedReminder {
  key: string;
  title: string;
  body: string;
  /** When it rings again, in ms. */
  at: number;
}

/** The key without its date, so reminders of the same task or bill can be told apart from others. */
export function reminderItem(key: string): string {
  return key.slice(0, key.lastIndexOf(':'));
}

/** The key's last part is the due date: `task:<id>:<date>` or `bill:<id>:<date>`. */
export function keyDueDate(key: string): DateStr | null {
  const date = key.slice(key.lastIndexOf(':') + 1);
  return /^(task|bill):/.test(key) && isValidDateStr(date) ? date : null;
}

export const SNOOZE_PREFIX = 'snooze:';

/** The task or bill a notification is about, or null when it is not a reminder. */
export function notificationReminderKey(notificationId: string): string | null {
  const key = notificationId.startsWith(SNOOZE_PREFIX) ? notificationId.slice(SNOOZE_PREFIX.length) : notificationId;
  return keyDueDate(key) ? key : null;
}

/** A reminder or a snoozed one, waiting to ring. */
export interface ReminderAlarm {
  id: string;
  title: string;
  body: string;
  /** In ms. */
  at: number;
}

export type FindOpen = (keys: string[]) => Set<string>;

/** Alarms whose time has passed but that have not rung, for things still open; the last one of each task or bill. */
export function lastPassedAlarms(alarms: ReminderAlarm[], findOpen: FindOpen): ReminderAlarm[] {
  const passed = alarms.filter((a) => a.at <= Date.now() && notificationReminderKey(a.id));
  if (passed.length === 0) return [];
  const open = findOpen(passed.map((a) => notificationReminderKey(a.id) as string));
  const last = new Map<string, ReminderAlarm>();
  for (const alarm of passed.sort((a, b) => a.at - b.at)) {
    const key = notificationReminderKey(alarm.id) as string;
    if (open.has(key)) last.set(reminderItem(key), alarm);
  }
  return [...last.values()];
}

/** Of the shown notifications, those whose task or bill is done, paid, moved or deleted, or has a newer one showing. */
export function outdatedReminders(notifications: readonly { id: string; at: number }[], findOpen: FindOpen): string[] {
  const shown = notifications
    .map(({ id, at }) => ({ id, key: notificationReminderKey(id) ?? '', at }))
    .filter((n) => n.key !== '');
  if (shown.length === 0) return [];
  const open = findOpen(shown.map((n) => n.key));
  const newest = new Map<string, number>();
  for (const { key, at } of shown) {
    if (open.has(key)) newest.set(reminderItem(key), Math.max(at, newest.get(reminderItem(key)) ?? 0));
  }
  return shown.filter(({ key, at }) => !open.has(key) || at < (newest.get(reminderItem(key)) ?? 0)).map((n) => n.id);
}

export function parseSnoozes(raw: string | null): SnoozedReminder[] {
  if (!raw) return [];
  try {
    const list: unknown = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return list.filter((s): s is SnoozedReminder =>
      typeof s === 'object' && s !== null && typeof s.key === 'string' && keyDueDate(s.key) !== null
      && typeof s.title === 'string' && typeof s.body === 'string' && Number.isFinite(s.at));
  } catch {
    return [];
  }
}

/** Adds or moves the snooze for one reminder; a second snooze of the same one replaces the first. */
export function withSnooze(list: SnoozedReminder[], snooze: SnoozedReminder): SnoozedReminder[] {
  return [...list.filter((s) => s.key !== snooze.key), snooze].sort((a, b) => a.at - b.at).slice(-MAX_SNOOZES);
}

/** Snoozes still to ring whose task or bill is still open; done, paid and deleted ones drop out. */
export function liveSnoozes(list: SnoozedReminder[], data: AppData, now: Date): SnoozedReminder[] {
  if (!reminderSettings(data).enabled) return [];
  const ahead = list.filter((s) => s.at > now.getTime());
  const open = openReminderKeys(ahead.map((s) => s.key), data);
  return ahead.filter((s) => open.has(s.key));
}

/** Of these reminders, the ones whose task or bill is still open and still falls on that day. */
export function openReminderKeys(keys: readonly string[], data: AppData): Set<string> {
  const asked = new Set(keys);
  const days = new Set(keys.map(keyDueDate).filter((day) => day !== null));
  return new Set([...days].flatMap((day) => dueItems(data, day).map((item) => item.key)).filter((key) => asked.has(key)));
}

/**
 * The task "Mark done" on a reminder should finish: only the open task it was about, still due that
 * day or late and repeating on it. Done, moved or deleted since means there is nothing left to do.
 */
export function taskToFinish(key: string, tasks: readonly Task[]): string | null {
  const day = keyDueDate(key);
  if (!key.startsWith('task:') || day === null) return null;
  const task = tasks.find((t) => t.id === reminderItem(key).slice(5));
  if (!task || task.done || task.deletedAt) return null;
  return day === task.dueDate || day === repeatOnOrAfter(task, day) ? task.id : null;
}
