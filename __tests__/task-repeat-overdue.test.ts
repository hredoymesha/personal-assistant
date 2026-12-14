import { readFileSync } from 'fs';
import { join } from 'path';
import { nextDueAfter } from '../src/domain/recurrence';

describe('nextDueAfter', () => {
  test('an overdue daily task moves to tomorrow, not to the day after its old date', () => {
    expect(nextDueAfter({ dueDate: '2026-12-01', recurrence: 'daily' }, '2026-12-14')).toBe('2026-12-15');
  });

  test('a task done on its due day moves one period on', () => {
    expect(nextDueAfter({ dueDate: '2026-12-14', recurrence: 'daily' }, '2026-12-14')).toBe('2026-12-15');
    expect(nextDueAfter({ dueDate: '2026-12-14', recurrence: 'weekly' }, '2026-12-14')).toBe('2026-12-21');
  });

  test('a task done early keeps its rhythm', () => {
    expect(nextDueAfter({ dueDate: '2026-12-20', recurrence: 'weekly' }, '2026-12-14')).toBe('2026-12-27');
  });

  test('weekly and monthly tasks keep their weekday and day of month', () => {
    expect(nextDueAfter({ dueDate: '2026-11-02', recurrence: 'weekly' }, '2026-12-14')).toBe('2026-12-21');
    expect(nextDueAfter({ dueDate: '2026-09-10', recurrence: 'monthly' }, '2026-12-14')).toBe('2027-01-10');
  });

  test('non-repeating or undated tasks have no next date', () => {
    expect(nextDueAfter({ dueDate: '2026-12-01', recurrence: 'none' }, '2026-12-14')).toBeNull();
    expect(nextDueAfter({ dueDate: null, recurrence: 'daily' }, '2026-12-14')).toBeNull();
  });
});

test('completing a task uses the date it was completed on', () => {
  const source = readFileSync(join(__dirname, '../src/state/AppProvider.tsx'), 'utf8');
  expect(source).toContain('nextDueAfter(t, toDateStr(new Date()))');
});
