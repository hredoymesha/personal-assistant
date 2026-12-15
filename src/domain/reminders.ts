import { billStartMonth, computeGroupedMonthSheet } from './cycle';
import { addDays, addMonths, isValidDateStr, toDateStr, type DateStr } from './dates';
import { formatMoney } from './money';
import { activeTasks } from './summaries';
import type { AppData, ReminderSettings, Task } from './types';

// On unless turned off; the phone asks for notification permission the first time there is something to remind.
export const DEFAULT_REMINDERS: ReminderSettings = { enabled: true, when: 'same_day', time: '09:00' };

// Android keeps a few hundred alarms per app; the nearest ones are enough because the list is
// rebuilt every time the data changes or the app opens.
const MAX_SCHEDULED = 60;

export interface Reminder {
  /** Stable per item, so the same reminder is not shown twice. */
  key: string;
  title: string;
  body: string;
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

function dueLabel(settings: ReminderSettings): string {
  return settings.when === 'day_before' ? 'due tomorrow' : 'due today';
}

/** Every open task and unpaid Cycle bill due from `today` on, with the time its reminder fires. */
export function allReminders(data: AppData, today: DateStr): Reminder[] {
  const settings = reminderSettings(data);
  const out: Reminder[] = [];

  for (const task of activeTasks(data.tasks)) {
    if (task.done || !task.dueDate || task.dueDate < today) continue;
    const at = fireTime(settings, task.dueDate, task.dueTime);
    out.push({
      key: `task:${task.id}:${task.dueDate}`,
      title: `Task ${dueLabel(settings)}`,
      body: task.dueTime ? `${task.title} at ${task.dueTime}` : task.title,
      dueDate: task.dueDate,
      ...at,
    });
  }

  for (const monthKey of [today.slice(0, 7), addMonths(today, 1).slice(0, 7)]) {
    const sheet = computeGroupedMonthSheet(monthKey, 'default_user', data.cycleBills ?? [], data.cycleGroups ?? [], data.cyclePayments ?? [], data.cycleMonths ?? [], today, data.cycleBillOverrides ?? []);
    for (const state of sheet.groups.flatMap((group) => group.billStates)) {
      const { bill } = state;
      if (bill.createdAt && monthKey < billStartMonth(bill)) continue;
      if (state.status === 'paid' || state.status === 'paused' || state.remainingMinor <= 0 || state.computedDueDate < today) continue;
      const at = fireTime(settings, state.computedDueDate, null);
      out.push({
        key: `bill:${bill.id}:${state.computedDueDate}`,
        title: `Bill ${dueLabel(settings)}`,
        body: `${bill.name}: ${formatMoney(state.remainingMinor, bill.currency)} left to pay`,
        dueDate: state.computedDueDate,
        ...at,
      });
    }
  }

  return out.sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`) || a.key.localeCompare(b.key));
}

function localStamp(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${toDateStr(now)} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

/** Reminders to hand to the phone's alarm system: only those still in the future. */
export function remindersToSchedule(data: AppData, now: Date): Reminder[] {
  if (!reminderSettings(data).enabled) return [];
  const stamp = localStamp(now);
  return allReminders(data, toDateStr(now)).filter((r) => `${r.date} ${r.time}` > stamp).slice(0, MAX_SCHEDULED);
}

/** Reminders whose time has come and whose item is not yet overdue, for showing inside the app. */
export function remindersShowingNow(data: AppData, now: Date): Reminder[] {
  if (!reminderSettings(data).enabled) return [];
  const stamp = localStamp(now);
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

/** The key's last part is the due date: `task:<id>:<date>` or `bill:<id>:<date>`. */
function keyDueDate(key: string): DateStr | null {
  const date = key.slice(key.lastIndexOf(':') + 1);
  return /^(task|bill):/.test(key) && isValidDateStr(date) ? date : null;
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
  if (ahead.length === 0) return [];
  const earliest = ahead.map((s) => keyDueDate(s.key) as DateStr).sort()[0];
  const open = new Set(allReminders(data, earliest).map((r) => r.key));
  return ahead.filter((s) => open.has(s.key));
}

/**
 * The task "Mark done" on a reminder should finish: only the open task it was about, still due that
 * day. Done, moved or deleted since means there is nothing left to do.
 */
export function taskToFinish(key: string, tasks: readonly Task[]): string | null {
  if (!key.startsWith('task:') || keyDueDate(key) === null) return null;
  const id = key.slice(5, key.lastIndexOf(':'));
  const task = tasks.find((t) => t.id === id);
  return task && !task.done && !task.deletedAt && key === `task:${task.id}:${task.dueDate}` ? task.id : null;
}
