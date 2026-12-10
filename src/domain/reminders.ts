import { computeGroupedMonthSheet } from './cycle';
import { addDays, addMonths, toDateStr, type DateStr } from './dates';
import { formatMoney } from './money';
import { activeTasks } from './summaries';
import type { AppData, ReminderSettings } from './types';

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
      if (bill.createdAt && monthKey < bill.createdAt.slice(0, 7)) continue;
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
