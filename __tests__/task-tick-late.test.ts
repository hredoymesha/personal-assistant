import { readFileSync } from 'fs';
import { join } from 'path';
import { dueAfterTick } from '../src/domain/recurrence';
import type { Task } from '../src/domain/types';

const daily = { dueDate: '2026-12-22', dueTime: '22:00', recurrence: 'daily' } as const;
const at = (day: string, time: string) => new Date(`${day}T${time}:00`);

describe('Ticking a late repeating task', () => {
  it('leaves it due today while the time of today is still ahead', () => {
    expect(dueAfterTick(daily, at('2026-12-23', '08:00'))).toBe('2026-12-23');
    expect(dueAfterTick(daily, at('2026-12-23', '21:59'))).toBe('2026-12-23');
    expect(dueAfterTick({ ...daily, dueDate: '2026-11-02' }, at('2026-12-23', '00:00'))).toBe('2026-12-23');
  });

  it('moves past today once that time has come', () => {
    expect(dueAfterTick(daily, at('2026-12-23', '22:00'))).toBe('2026-12-24');
    expect(dueAfterTick(daily, at('2026-12-23', '23:59'))).toBe('2026-12-24');
  });

  it('moves past today when the task has no time', () => {
    expect(dueAfterTick({ ...daily, dueTime: null }, at('2026-12-23', '08:00'))).toBe('2026-12-24');
  });

  it('a second tick finishes today as well', () => {
    expect(dueAfterTick({ ...daily, dueDate: '2026-12-23' }, at('2026-12-23', '08:01'))).toBe('2026-12-24');
  });

  it('done on time or early keeps its rhythm', () => {
    expect(dueAfterTick(daily, at('2026-12-22', '08:00'))).toBe('2026-12-23');
    expect(dueAfterTick({ ...daily, dueDate: '2026-12-25' }, at('2026-12-23', '08:00'))).toBe('2026-12-26');
  });

  it('weekly and monthly ones stay today only on their own day', () => {
    const weekly = { ...daily, recurrence: 'weekly' } as const;
    expect(dueAfterTick({ ...weekly, dueDate: '2026-12-16' }, at('2026-12-23', '08:00'))).toBe('2026-12-23');
    expect(dueAfterTick({ ...weekly, dueDate: '2026-12-15' }, at('2026-12-23', '08:00'))).toBe('2026-12-29');
    const monthly = { ...daily, recurrence: 'monthly', dueDate: '2027-01-31' } as const;
    expect(dueAfterTick(monthly, at('2027-02-28', '08:00'))).toBe('2027-02-28');
    expect(dueAfterTick(monthly, at('2027-02-28', '22:30'))).toBe('2027-03-31');
    expect(dueAfterTick(monthly, at('2027-03-28', '08:00'))).toBe('2027-03-31');
  });

  it('has no next date for a task that does not repeat or has no date', () => {
    expect(dueAfterTick({ ...daily, recurrence: 'none' }, at('2026-12-23', '08:00'))).toBeNull();
    expect(dueAfterTick({ ...daily, dueDate: null }, at('2026-12-23', '08:00'))).toBeNull();
  });
});

describe('"Mark done" on a reminder of a late repeating task', () => {
  it('finishes the day the reminder was about', () => {
    // "Due tomorrow" from last evening, pressed this morning: today is what was done.
    expect(dueAfterTick(daily, at('2026-12-23', '08:00'), '2026-12-23')).toBe('2026-12-24');
    expect(dueAfterTick(daily, at('2026-12-23', '22:01'), '2026-12-24')).toBe('2026-12-25');
    // Yesterday's own reminder says nothing about today.
    expect(dueAfterTick(daily, at('2026-12-23', '08:00'), '2026-12-22')).toBe('2026-12-23');
  });

  it('keeps the 31st after a short month', () => {
    const monthly: Pick<Task, 'dueDate' | 'dueTime' | 'recurrence'> = { dueDate: '2027-01-31', dueTime: '22:00', recurrence: 'monthly' };
    expect(dueAfterTick(monthly, at('2027-02-28', '22:01'), '2027-02-28')).toBe('2027-03-31');
  });

  it('hands over the day of the reminder', () => {
    const sync = readFileSync(join(__dirname, '../src/ui/Reminders.tsx'), 'utf8');
    expect(sync).toContain('toggleTask(id, keyDueDate(press.key))');
  });
});
