import { addDays, addMonths, dayOf, toDateStr, toLocalStamp, withDay } from './dates';
import type { Recurrence, Task } from './types';

export const RECURRENCES: readonly Recurrence[] = ['none', 'daily', 'weekly', 'monthly'];
export const RECURRENCE_LABELS: Record<Recurrence, string> = { none: 'None', daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly' };

type Repeating = Pick<Task, 'dueDate' | 'recurrence' | 'repeatDay'>;

/** Next due date for a recurring task, or null when it does not recur. */
export function nextDueDate(task: Repeating): string | null {
  if (!task.dueDate) return null;
  switch (task.recurrence) {
    case 'daily': return addDays(task.dueDate, 1);
    case 'weekly': return addDays(task.dueDate, 7);
    case 'monthly': return withDay(addMonths(task.dueDate, 1), task.repeatDay ?? dayOf(task.dueDate));
    default: return null;
  }
}

/**
 * Next due date once the task is done today. An overdue task skips the dates already missed,
 * so completing it never leaves it overdue.
 */
export function nextDueAfter(task: Repeating, today: string): string | null {
  const repeatDay = task.repeatDay ?? (task.dueDate ? dayOf(task.dueDate) : null);
  let next = nextDueDate({ ...task, repeatDay });
  for (let i = 0; next !== null && next <= today && i < 10_000; i++) next = nextDueDate({ ...task, dueDate: next, repeatDay });
  return next;
}

/** The first date on or after `day` that a repeating task falls on; its own date when that is not past. */
export function repeatOnOrAfter(task: Repeating, day: string): string | null {
  if (!task.dueDate || task.recurrence === 'none') return null;
  if (task.dueDate >= day) return task.dueDate;
  if (task.recurrence === 'monthly') {
    const repeatDay = task.repeatDay ?? dayOf(task.dueDate);
    const sameMonth = withDay(day, repeatDay);
    return sameMonth >= day ? sameMonth : withDay(addMonths(`${day.slice(0, 7)}-01`, 1), repeatDay);
  }
  const step = task.recurrence === 'weekly' ? 7 : 1;
  const late = Math.round((Date.parse(day) - Date.parse(task.dueDate)) / 86_400_000);
  return addDays(task.dueDate, Math.ceil(late / step) * step);
}

/**
 * Next due date for a repeating task ticked at `now`. A late one is still due today when today's time
 * is ahead. `finished` is the day that was done, when a reminder says so.
 */
export function dueAfterTick(task: Repeating & Pick<Task, 'dueTime'>, now: Date, finished: string | null = task.dueDate): string | null {
  const today = toDateStr(now);
  if (!task.dueDate || !finished) return null;
  if (finished >= today) return nextDueAfter({ ...task, dueDate: finished, repeatDay: task.repeatDay ?? dayOf(task.dueDate) }, today);
  const laterToday = task.dueTime !== null && `${today} ${task.dueTime}` > toLocalStamp(now) && repeatOnOrAfter(task, today) === today;
  return laterToday ? today : nextDueAfter(task, today);
}

/** Day to remember for a task; a later day is kept only when this month is too short for it. */
export function repeatDayFor(dueDate: string | null, recurrence: Recurrence, chosen?: number | null): number | null {
  if (recurrence !== 'monthly' || !dueDate) return null;
  return chosen && withDay(dueDate, chosen) === dueDate ? chosen : dayOf(dueDate);
}

/** An older monthly task on the 28th to 30th may have been moved there by a short month. */
export function repeatDayUnsure(task: Repeating): boolean {
  return task.recurrence === 'monthly' && task.dueDate !== null && task.repeatDay == null && dayOf(task.dueDate) >= 28 && dayOf(task.dueDate) <= 30;
}

/** The days a monthly task due on this date could stand for: its own day up to the 31st. */
export function repeatDayOptions(dueDate: string): number[] {
  return [28, 29, 30, 31].filter((day) => day >= dayOf(dueDate));
}

/** Moves a repeating task to its next date, remembering the day a monthly one was set for. */
export function movedTo(task: Repeating, next: string): Pick<Task, 'dueDate' | 'repeatDay'> {
  if (task.recurrence !== 'monthly' || !task.dueDate) return { dueDate: next };
  // Still unanswered, so keep asking, unless a short month would lose the day it has now.
  if (repeatDayUnsure(task) && dayOf(next) === dayOf(task.dueDate)) return { dueDate: next };
  return { dueDate: next, repeatDay: task.repeatDay ?? dayOf(task.dueDate) };
}
