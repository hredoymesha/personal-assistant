import { createElement } from 'react';
import { Dimensions } from 'react-native';
import Tasks from '../src/app/tasks';
import { filterTasks, TASK_FILTERS, tasksDueOn } from '../src/domain/summaries';
import type { Task } from '../src/domain/types';

const { renderToStaticMarkup } = jest.requireActual<{ renderToStaticMarkup: (page: unknown) => string }>('react-dom/server');
const { StyleSheet } = jest.requireActual('react-native-web');
jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual('react-native-web').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
let mockTasks: Task[] = [];
jest.mock('../src/state/AppProvider', () => ({
  useApp: () => ({ status: 'ready', today: '2026-12-27', data: { tasks: mockTasks, settings: { theme: 'light' } } }),
}));

const TODAY = '2026-12-27';
const task = (id: string, dueDate: string | null, more: Partial<Task> = {}): Task => ({
  id, title: id, notes: '', dueDate, dueTime: null, priority: 'medium', category: 'Personal', recurrence: 'none',
  done: false, deletedAt: null, originalText: null, sample: false, createdAt: '2026-01-01T00:00:00.000Z', ...more,
});

const tasks = [
  task('later', '2027-03-01'),
  task('evening', TODAY, { dueTime: '18:00' }),
  task('no-date', null),
  task('old', '2024-01-05'),
  task('done-old', '2024-02-01', { done: true }),
  task('yesterday', '2026-12-26'),
  task('morning', TODAY, { dueTime: '08:30' }),
  task('done-new', '2026-12-20', { done: true }),
  task('tomorrow-late', '2026-12-28', { dueTime: '21:00' }),
  task('tomorrow-early', '2026-12-28', { dueTime: '07:00' }),
  task('sample-past', '2026-12-25', { sample: true }),
  task('in-trash', '2026-12-26', { deletedAt: '2026-12-26T10:00:00.000Z' }),
  task('done-no-date', null, { done: true }),
];
const ids = (list: Task[]) => list.map((t) => t.id);

describe('The lists of the Tasks page', () => {
  it('keeps All as it was: open tasks by date, then the completed ones', () => {
    expect(ids(filterTasks(tasks, 'All', TODAY))).toEqual([
      'old', 'sample-past', 'yesterday', 'evening', 'morning', 'tomorrow-late', 'tomorrow-early', 'later', 'no-date',
      'done-old', 'done-new', 'done-no-date',
    ]);
  });

  it('starts Overdue with the latest one, like Home', () => {
    expect(ids(filterTasks(tasks, 'Overdue', TODAY))).toEqual(['yesterday', 'old']);
  });

  it('shows in Today what Home shows there', () => {
    expect(ids(filterTasks(tasks, 'Today', TODAY))).toEqual(['sample-past', 'morning', 'evening']);
    expect(ids(tasksDueOn(tasks, TODAY))).toEqual(['old', 'sample-past', 'yesterday', 'morning', 'evening']);
  });

  it('puts the nearest first in Upcoming and a task without a date at its end', () => {
    expect(ids(filterTasks(tasks, 'Upcoming', TODAY))).toEqual(['tomorrow-early', 'tomorrow-late', 'later', 'no-date']);
  });

  it('starts Done with the latest one', () => {
    expect(ids(filterTasks(tasks, 'Done', TODAY))).toEqual(['done-new', 'done-old', 'done-no-date']);
  });

  it('has every task in exactly one list besides All, and none from Trash', () => {
    const parts = TASK_FILTERS.slice(1).flatMap((filter) => ids(filterTasks(tasks, filter, TODAY)));
    expect([...parts].sort()).toEqual(ids(filterTasks(tasks, 'All', TODAY)).sort());
    expect(parts).not.toContain('in-trash');
  });

  it('leaves the saved order alone', () => {
    const before = ids(tasks);
    TASK_FILTERS.forEach((filter) => filterTasks(tasks, filter, TODAY));
    expect(ids(tasks)).toEqual(before);
  });
});

describe('The Tasks page in a window', () => {
  function pageAt(width: number) {
    const size = { width, height: 900, scale: 1, fontScale: 1 };
    Dimensions.set({ window: size, screen: size });
    const html = renderToStaticMarkup(createElement(Tasks));
    const sheet: string = StyleSheet.getSheet().textContent;
    const shared = [...sheet.matchAll(/\.(r-maxWidth-\w+)\{max-width:(\d+)px;\}/g)].filter(([, name]) => html.includes(name)).map((m) => Number(m[2]));
    const own = [...html.matchAll(/max-width:(\d+)px/g)].map((m) => Number(m[1]));
    return { html, widest: Math.max(...shared, ...own), cells: [...html.matchAll(/style="width:([\d.]+)%/g)].map((m) => Number(m[1])) };
  }

  beforeEach(() => { mockTasks = [1, 2, 3, 4, 5].map((n) => task(`Task ${n}`, TODAY)); });

  it.each([[412, 680, 0], [999, 680, 0], [1000, 1000, 50], [1536, 1500, 100 / 3], [1920, 1500, 100 / 3], [9500, 9500, 100 / 19]])(
    'at %i px is at most %i px wide', (width, widest, cell) => {
      const page = pageAt(width);
      expect(page.widest).toBe(widest);
      expect(page.cells.length).toBe(cell ? 5 : 0);
      page.cells.forEach((w) => expect(w).toBeCloseTo(cell, 1));
    });

  it('cuts a long title after two lines but keeps all of it for a screen reader', () => {
    const long = 'Renew the shared flat agreement with the owner '.repeat(4).trim();
    mockTasks = [task('a', TODAY, { title: long })];
    const { html } = pageAt(412);
    expect(html).toContain('-webkit-line-clamp:2');
    expect(html).toContain(`aria-label="Edit ${long}"`);
  });
});
