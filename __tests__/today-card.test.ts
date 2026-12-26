import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isOverdueTask, tasksDueOn, upcomingTasks } from '../src/domain/summaries';
import type { Task } from '../src/domain/types';

const task = (id: string, dueDate: string | null, dueTime: string | null = null, patch: Partial<Task> = {}): Task => ({
  id, title: id, notes: '', dueDate, dueTime, priority: 'medium', category: 'Personal', recurrence: 'none',
  done: false, deletedAt: null, originalText: null, sample: false, createdAt: '2026-01-01T00:00:00.000Z', ...patch,
});
const today = '2026-12-22';
const ids = (tasks: Task[]) => tasks.map((t) => t.id);

describe('Tasks due on a day', () => {
  it('come by date and then by time, tasks without a time first', () => {
    const tasks = [task('afternoon', today, '14:45'), task('older', '2025-03-02', '23:00'), task('morning', today, '08:15'), task('any time', today), task('yesterday', '2026-12-21', '07:00')];
    expect(ids(tasksDueOn(tasks, today))).toEqual(['older', 'yesterday', 'any time', 'morning', 'afternoon']);
  });

  it('keep the order they were added in when date and time are the same', () => {
    expect(ids(tasksDueOn([task('first', today, '09:00'), task('second', today, '09:00')], today))).toEqual(['first', 'second']);
  });

  it('leave the stored list as it was', () => {
    const tasks = [task('b', today, '10:00'), task('a', today, '09:00')];
    tasksDueOn(tasks, today);
    upcomingTasks(tasks, today);
    expect(ids(tasks)).toEqual(['b', 'a']);
  });

  it('split into today and overdue without losing one', () => {
    const tasks = [task('today', today), task('late', '2026-12-01'), task('old sample', '2026-12-01', null, { sample: true }), task('done', '2026-12-01', null, { done: true }), task('no date', null), task('tomorrow', '2026-12-23')];
    const due = tasksDueOn(tasks, today);
    expect(ids(due.filter((t) => !isOverdueTask(t, today)))).toEqual(['old sample', 'today']);
    expect(ids(due.filter((t) => isOverdueTask(t, today)))).toEqual(['late']);
  });
});

describe('Home with many tasks', () => {
  const home = readFileSync(join(process.cwd(), 'src/app/index.tsx'), 'utf8').replace(/\r\n/g, '\n');

  it('shows five of each list and counts the rest', () => {
    for (const list of ['dueToday', 'overdue', 'upcoming']) {
      expect(home).toContain(`${list}.slice(0, TASKS_SHOWN).map(`);
      expect(home).toContain(`<MoreTasks total={${list}.length} />`);
      expect(home).not.toContain(`${list}.map(`);
    }
    expect(home).toContain('total > TASKS_SHOWN ?');
  });

  it('does not stretch one card to the height of the other', () => {
    expect(home).toContain("wide ? { flexDirection: 'row', alignItems: 'flex-start', gap: 12 }");
  });
});
