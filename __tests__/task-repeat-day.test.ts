import { withDay } from '../src/domain/dates';
import { movedTo, nextDueAfter, repeatDayFor, repeatDayOptions, repeatDayUnsure } from '../src/domain/recurrence';
import type { Task } from '../src/domain/types';
import { validateTask } from '../src/domain/validation';

type Repeating = Pick<Task, 'dueDate' | 'recurrence' | 'repeatDay'>;

/** Completes the task on its due date, over and over. */
function run(task: Repeating, times: number): (string | null)[] {
  const dates: (string | null)[] = [];
  for (let i = 0; i < times; i++) {
    task = { ...task, ...movedTo(task, nextDueAfter(task, task.dueDate!)!) };
    dates.push(task.dueDate);
  }
  return dates;
}

describe('the day a monthly task repeats on', () => {
  it('comes back to the 31st after every short month', () => {
    expect(run({ dueDate: '2027-01-31', recurrence: 'monthly', repeatDay: 31 }, 13)).toEqual([
      '2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31', '2027-06-30', '2027-07-31', '2027-08-31',
      '2027-09-30', '2027-10-31', '2027-11-30', '2027-12-31', '2028-01-31', '2028-02-29',
    ]);
  });

  it('keeps 29 and 30 too, and leaves earlier days alone', () => {
    expect(run({ dueDate: '2027-01-30', recurrence: 'monthly', repeatDay: 30 }, 2)).toEqual(['2027-02-28', '2027-03-30']);
    expect(run({ dueDate: '2027-01-29', recurrence: 'monthly', repeatDay: 29 }, 2)).toEqual(['2027-02-28', '2027-03-29']);
    expect(run({ dueDate: '2027-01-15', recurrence: 'monthly', repeatDay: 15 }, 2)).toEqual(['2027-02-15', '2027-03-15']);
  });

  it('holds while an overdue task skips missed months', () => {
    expect(nextDueAfter({ dueDate: '2026-10-31', recurrence: 'monthly' }, '2026-12-15')).toBe('2026-12-31');
  });

  it('holds for older tasks that have no day saved', () => {
    expect(run({ dueDate: '2027-01-31', recurrence: 'monthly' }, 2)).toEqual(['2027-02-28', '2027-03-31']);
    expect(run({ dueDate: '2027-01-30', recurrence: 'monthly' }, 2)).toEqual(['2027-02-28', '2027-03-30']);
  });

  it('asks only about older monthly tasks on the 28th to 30th, until answered', () => {
    const slid: Repeating = { dueDate: '2027-03-28', recurrence: 'monthly' };
    expect(repeatDayUnsure(slid)).toBe(true);
    expect(repeatDayUnsure({ ...slid, ...movedTo(slid, '2027-04-28') })).toBe(true);
    expect(repeatDayUnsure({ ...slid, repeatDay: 28 })).toBe(false);
    expect(repeatDayUnsure({ ...slid, dueDate: '2027-03-31' })).toBe(false);
    expect(repeatDayUnsure({ ...slid, dueDate: '2027-03-27' })).toBe(false);
    expect(repeatDayUnsure({ ...slid, recurrence: 'weekly' })).toBe(false);
    expect(repeatDayOptions('2027-03-28')).toEqual([28, 29, 30, 31]);
    expect(repeatDayOptions('2026-11-30')).toEqual([30, 31]);
    expect(withDay('2027-03-28', 31)).toBe('2027-03-31');
    expect(withDay('2026-11-30', 31)).toBe('2026-11-30');
  });

  it('remembers a later day only where the month is too short for it', () => {
    expect(repeatDayFor('2027-01-31', 'monthly')).toBe(31);
    expect(repeatDayFor('2027-02-28', 'monthly', 31)).toBe(31);
    expect(repeatDayFor('2027-03-15', 'monthly', 31)).toBe(15);
    expect(repeatDayFor('2027-01-31', 'weekly', 31)).toBeNull();
    expect(repeatDayFor(null, 'monthly', 31)).toBeNull();
    expect(movedTo({ dueDate: '2027-01-31', recurrence: 'daily' }, '2027-02-01')).toEqual({ dueDate: '2027-02-01' });
  });

  it('accepts older tasks and refuses a day outside 1 to 31', () => {
    const task = {
      id: 'task_1', title: 'Rent', notes: '', dueDate: '2027-01-31', dueTime: null, priority: 'medium', category: 'Personal',
      recurrence: 'monthly', done: false, deletedAt: null, originalText: null, sample: false, createdAt: '2026-12-15T05:00:00.000Z',
    };
    expect(validateTask(task).ok).toBe(true);
    expect(validateTask({ ...task, repeatDay: null }).ok).toBe(true);
    expect(validateTask({ ...task, repeatDay: 31 }).ok).toBe(true);
    for (const repeatDay of [0, 32, 1.5, '31']) expect(validateTask({ ...task, repeatDay }).ok).toBe(false);
  });
});
