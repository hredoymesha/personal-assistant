import {
  allReminders,
  earlyTimesAfter,
  liveSnoozes,
  openReminderKeys,
  parseEarlyTimes,
  remindersShowingNow,
  remindersToSchedule,
  taskToFinish,
} from '../src/domain/reminders';
import { nextDueDate, repeatOnOrAfter } from '../src/domain/recurrence';
import { sampleData } from '../src/domain/sample';
import type { AppData, Recurrence, ReminderSettings, Task } from '../src/domain/types';

const today = '2026-12-23';

const at = (time: string, day = today) => {
  const [y, m, d] = day.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm);
};

function task(id: string, dueDate: string, recurrence: Recurrence = 'none', dueTime: string | null = null): Task {
  return { id, title: id, notes: '', dueDate, dueTime, priority: 'medium', category: 'Personal', recurrence, done: false, deletedAt: null, originalText: null, sample: false, createdAt: '2026-12-01T03:00:00.000Z' };
}

function withTasks(tasks: Task[], reminders: Partial<ReminderSettings> = {}): AppData {
  const data = sampleData(today);
  return { ...data, tasks, cycleBills: [], settings: { ...data.settings, reminders: { enabled: true, when: 'same_day', time: '09:00', ...reminders } } };
}

const times = (data: AppData, now: Date, early = {}) => remindersToSchedule(data, now, early).map((r) => `${r.date} ${r.time}`);

describe('repeatOnOrAfter', () => {
  it('lands on the same dates as stepping one repeat at a time', () => {
    const starts = ['2026-01-31', '2026-02-28', '2024-02-29', '2026-10-30', '2026-12-23'];
    for (const recurrence of ['daily', 'weekly', 'monthly'] as const) {
      for (const dueDate of starts) {
        for (const day of ['2026-02-28', '2026-03-01', '2026-12-22', '2026-12-31', '2027-01-01', '2027-02-28', '2028-02-29']) {
          const repeatDay = Number(dueDate.slice(8));
          let stepped = dueDate;
          while (stepped < day) stepped = nextDueDate({ dueDate: stepped, recurrence, repeatDay })!;
          expect([recurrence, dueDate, day, repeatOnOrAfter({ dueDate, recurrence }, day)]).toEqual([recurrence, dueDate, day, stepped]);
        }
      }
    }
  });

  it('has no date for a task that does not repeat', () => {
    expect(repeatOnOrAfter({ dueDate: today, recurrence: 'none' }, today)).toBeNull();
    expect(repeatOnOrAfter({ dueDate: null, recurrence: 'daily' }, today)).toBeNull();
  });
});

describe('Repeating tasks keep ringing until ticked', () => {
  it('sets the coming days of a daily task, not only the first', () => {
    expect(times(withTasks([task('medicine', today, 'daily', '22:00')]), at('10:00')).slice(0, 3)).toEqual(['2026-12-23 22:00', '2026-12-24 22:00', '2026-12-25 22:00']);
  });

  it('still rings a task missed yesterday, last week or last month', () => {
    expect(times(withTasks([task('a', '2026-12-22', 'daily', '22:00')]), at('10:00'))[0]).toBe('2026-12-23 22:00');
    expect(times(withTasks([task('a', '2026-12-22', 'weekly')]), at('10:00'))[0]).toBe('2026-12-29 09:00');
    expect(times(withTasks([task('a', '2026-11-30', 'monthly')]), at('10:00')).slice(0, 3)).toEqual(['2026-12-30 09:00', '2027-01-30 09:00', '2027-02-28 09:00']);
  });

  it('leaves a missed task that does not repeat to the overdue list', () => {
    expect(times(withTasks([task('a', '2026-12-22')]), at('08:00'))).toEqual([]);
  });

  it('adds repeats on top of the nearest 60, so no other reminder gives up its place', () => {
    const jobs = Array.from({ length: 90 }, (_, i) => task(`job${i}`, `2027-0${1 + Math.floor(i / 28)}-${String(1 + (i % 28)).padStart(2, '0')}`));
    const alone = remindersToSchedule(withTasks(jobs), at('10:00')).map((r) => r.key);
    const daily = Array.from({ length: 20 }, (_, i) => task(`daily${i}`, today, 'daily', '09:30'));
    const all = remindersToSchedule(withTasks([...jobs, ...daily]), at('10:00')).map((r) => r.key);
    expect(alone).toHaveLength(60);
    expect(all).toHaveLength(120);
    expect(all).toEqual(expect.arrayContaining(alone));
    expect(new Set(all).size).toBe(120);
  });

  it('shows the web one line per task, on the day it falls', () => {
    const data = withTasks([task('medicine', '2026-12-22', 'daily', '22:00')]);
    expect(remindersShowingNow(data, at('21:59'))).toEqual([]);
    expect(remindersShowingNow(data, at('22:00')).map((r) => [r.key, r.title])).toEqual([[`task:medicine:${today}`, 'Task due today']]);
    expect(remindersShowingNow({ ...data, settings: { ...data.settings, reminders: { enabled: true, when: 'day_before', time: '09:00' } } }, at('10:00'))).toHaveLength(1);
  });

  it('"Mark done" on a later day finishes the late task, but not one already moved on', () => {
    const late = task('medicine', '2026-12-21', 'daily', '22:00');
    expect(taskToFinish(`task:medicine:${today}`, [late])).toBe('medicine');
    expect(taskToFinish(`task:medicine:${today}`, [{ ...late, dueDate: '2026-12-24' }])).toBeNull();
    expect(taskToFinish(`task:medicine:${today}`, [{ ...late, recurrence: 'none' }])).toBeNull();
    expect(taskToFinish(`task:medicine:${today}`, [{ ...late, recurrence: 'weekly' }])).toBeNull();
  });

  it('keeps the snooze of a later day while an older one is snoozed too', () => {
    const data = withTasks([task('medicine', '2026-12-21', 'daily'), task('call', '2026-12-22')]);
    const later = at('10:10').getTime();
    const list = [`task:call:2026-12-22`, `task:medicine:${today}`].map((key) => ({ key, title: 't', body: 'b', at: later }));
    expect(liveSnoozes(list, data, at('10:00'))).toEqual(list);
  });
});

describe('openReminderKeys', () => {
  it('names only reminders whose item is open and still falls on that day', () => {
    const data = withTasks([task('open', '2026-12-20'), { ...task('done', today), done: true }, task('moved', '2026-12-30'), { ...task('gone', today), deletedAt: today }, task('daily', '2026-12-20', 'daily')]);
    const keys = ['task:open:2026-12-20', `task:done:${today}`, `task:moved:${today}`, `task:gone:${today}`, `task:daily:${today}`, 'task:daily:2026-12-19', 'task:missing:2026-12-20'];
    expect([...openReminderKeys(keys, data)].sort()).toEqual([`task:daily:${today}`, 'task:open:2026-12-20']);
    expect(openReminderKeys([], data).size).toBe(0);
  });

  it('finds unpaid bills of any month', () => {
    const data = sampleData(today);
    const bills = ['2026-10-01', '2026-12-01', '2027-02-01'].flatMap((day) => allReminders(data, day)).map((r) => r.key).filter((key) => key.startsWith('bill:'));
    expect(bills.length).toBeGreaterThan(2);
    expect([...openReminderKeys(bills, data)].sort()).toEqual([...new Set(bills)].sort());
    expect(openReminderKeys(bills, { ...data, cycleBills: [] }).size).toBe(0);
  });
});

describe('"1 day before" for something added late', () => {
  const settings = { when: 'day_before', time: '09:00' } as const;
  const data = withTasks([task('call', today, 'none', '17:00'), task('exam', '2026-12-24', 'none', '10:00'), task('later', '2026-12-25', 'none', '10:00')], settings);

  it('rings on the due day when the day before has already passed', () => {
    const plan = remindersToSchedule(data, at('10:00'));
    expect(plan.map((r) => [r.key.split(':')[1], r.date, r.time, r.title])).toEqual([
      ['call', today, '17:00', 'Task due today'],
      ['exam', '2026-12-24', '10:00', 'Task due today'],
      ['later', '2026-12-24', '09:00', 'Task due tomorrow'],
    ].sort((a, b) => `${a[1]} ${a[2]}`.localeCompare(`${b[1]} ${b[2]}`)));
  });

  it('does not ring a second time when the day-before reminder did ring', () => {
    const early = earlyTimesAfter(remindersToSchedule(data, at('08:00', '2026-12-22')), {}, at('08:00', '2026-12-22'));
    expect(Object.keys(early).sort()).toEqual(['task:call:2026-12-23', 'task:exam:2026-12-24', 'task:later:2026-12-25']);
    expect(times(data, at('10:00', '2026-12-22'), early)).toEqual(['2026-12-23 09:00', '2026-12-24 09:00']);
    const next = earlyTimesAfter(remindersToSchedule(data, at('10:00'), early), early, at('10:00'));
    expect(times(data, at('10:01'), next)).toEqual(['2026-12-24 09:00']);
    expect(times(data, at('10:00', '2026-12-24'), next)).toEqual([]);
  });

  it('forgets a day-before reminder that was moved before it rang, and days that are over', () => {
    const morning = at('08:00', '2026-12-22');
    const early = earlyTimesAfter(remindersToSchedule(data, morning), {}, morning);
    const moved = { ...data, tasks: data.tasks.map((t) => (t.id === 'call' ? { ...t, dueDate: '2026-12-31' } : t)) };
    expect(Object.keys(earlyTimesAfter(remindersToSchedule(moved, morning, early), early, morning)).sort()).toEqual(['task:call:2026-12-31', 'task:exam:2026-12-24', 'task:later:2026-12-25']);
    expect(earlyTimesAfter([], early, at('12:00', '2027-01-05'))).toEqual({});
  });

  it('survives damaged storage', () => {
    for (const raw of [null, '', '{broken', '[]', '5', 'null', '{"x":1}', '{"task:a:2026-12-24":"soon"}']) expect(parseEarlyTimes(raw)).toEqual({});
    expect(parseEarlyTimes('{"task:a:2026-12-24":5}')).toEqual({ 'task:a:2026-12-24': 5 });
  });
});
