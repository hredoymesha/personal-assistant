import { readFileSync } from 'fs';
import { join } from 'path';
import { allReminders, liveSnoozes, parseSnoozes, SNOOZE_MINUTES, taskToFinish, withSnooze, type SnoozedReminder } from '../src/domain/reminders';
import { sampleData } from '../src/domain/sample';
import { MemoryStore } from '../src/storage/store';

const mockCalls: { schedule: { identifier: string; content: Record<string, unknown>; trigger: { date: Date } }[]; categories: Record<string, unknown[]>; dismissed: string[]; cancelAll: number } =
  { schedule: [], categories: {}, dismissed: [], cancelAll: 0 };
const mockListeners: ((r: unknown) => void)[] = [];
let mockLaunch: unknown = null;
const mockTasks: Record<string, (body: { data: unknown; error: unknown }) => Promise<void>> = {};
const mockRegistered: string[] = [];

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(),
  setItem: jest.fn(),
  removeItem: jest.fn(),
  getAllKeys: jest.fn(() => Promise.resolve([])),
}));
jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  AndroidImportance: { MAX: 5 },
  AndroidAudioUsage: { ALARM: 4 },
  AndroidAudioContentType: { SONIFICATION: 4 },
  AndroidNotificationPriority: { MAX: 'max' },
  SchedulableTriggerInputTypes: { DATE: 'date' },
  getPermissionsAsync: async () => ({ granted: true }),
  cancelAllScheduledNotificationsAsync: async () => { mockCalls.cancelAll++; },
  setNotificationChannelAsync: async () => null,
  deleteNotificationChannelAsync: async () => undefined,
  setNotificationCategoryAsync: async (id: string, actions: unknown[]) => { mockCalls.categories[id] = actions; },
  scheduleNotificationAsync: async (req: { identifier: string; content: Record<string, unknown>; trigger: { date: Date } }) => { mockCalls.schedule.push(req); return req.identifier; },
  dismissNotificationAsync: async (id: string) => { mockCalls.dismissed.push(id); },
  addNotificationResponseReceivedListener: (fn: (r: unknown) => void) => { mockListeners.push(fn); return { remove: () => mockListeners.splice(mockListeners.indexOf(fn), 1) }; },
  getLastNotificationResponse: () => mockLaunch,
  clearLastNotificationResponse: () => { mockLaunch = null; },
  registerTaskAsync: async (name: string) => { mockRegistered.push(name); return null; },
}));
jest.mock('expo-task-manager', () => ({
  defineTask: (name: string, fn: (body: { data: unknown; error: unknown }) => Promise<void>) => { mockTasks[name] = fn; },
}));

// eslint-disable-next-line import/first
import { onReminderAction, readReminderAction, scheduleReminders, snoozeReminder, SNOOZES_KEY } from '../src/services/reminders';

const today = '2026-11-26';
const at = (time: string, day = today) => {
  const [y, m, d] = day.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm);
};
const taskKey = `task:sample_t1:${today}`;

/** What Android hands both the app listener and the background task for a button press. */
function press(action: string, identifier: string, date = 1000) {
  return { actionIdentifier: action, notification: { date, request: { identifier, content: { title: 'Task due today', body: 'Pay rent' } } } };
}

beforeEach(() => {
  mockCalls.schedule = []; mockCalls.categories = {}; mockCalls.dismissed = []; mockCalls.cancelAll = 0;
  mockListeners.length = 0; mockLaunch = null;
});

describe('Snoozed reminders (pure rules)', () => {
  const snooze = (key: string, at: number): SnoozedReminder => ({ key, title: 't', body: 'b', at });

  it('reads only well-formed snoozes and survives damaged storage', () => {
    expect(parseSnoozes(null)).toEqual([]);
    expect(parseSnoozes('{not json')).toEqual([]);
    expect(parseSnoozes('{"key":"x"}')).toEqual([]);
    const good = snooze(taskKey, 5);
    expect(parseSnoozes(JSON.stringify([good, { ...good, key: 'other:1:2026-11-26' }, { ...good, at: 'soon' }, null]))).toEqual([good]);
  });

  it('keeps one snooze per reminder: snoozing again moves it', () => {
    const list = withSnooze(withSnooze([], snooze(taskKey, 10)), snooze('bill:b1:2026-11-26', 5));
    expect(withSnooze(list, snooze(taskKey, 20)).map((s) => [s.key, s.at])).toEqual([['bill:b1:2026-11-26', 5], [taskKey, 20]]);
  });

  it('drops snoozes that already rang, and those whose task was finished or deleted', () => {
    const data = sampleData(today);
    const now = at('10:00');
    const later = now.getTime() + 60_000;
    const list = [snooze(taskKey, later), snooze(`task:sample_t2:${today}`, later), snooze(`task:sample_t1:${today}`, now.getTime() - 1)];
    data.tasks.find((t) => t.id === 'sample_t2')!.done = true;
    expect(liveSnoozes(list, data, now).map((s) => s.at)).toEqual([later]);
    data.tasks = data.tasks.filter((t) => t.id !== 'sample_t1');
    expect(liveSnoozes(list, data, now)).toEqual([]);
  });

  it('still rings a snooze that crosses midnight', () => {
    const data = sampleData(today);
    const tomorrow = at('00:05', '2026-11-27');
    expect(liveSnoozes([snooze(taskKey, tomorrow.getTime())], data, at('00:01', '2026-11-27'))).toHaveLength(1);
  });

  it('keeps nothing while reminders are turned off', () => {
    const data = sampleData(today);
    data.settings = { ...data.settings, reminders: { enabled: false, when: 'same_day', time: '09:00' } };
    expect(liveSnoozes([snooze(taskKey, Date.now() + 60_000)], data, new Date())).toEqual([]);
  });

  it('"Mark done" finishes only the open task the reminder was about', () => {
    const data = sampleData(today);
    expect(taskToFinish(taskKey, data.tasks)).toBe('sample_t1');
    expect(taskToFinish('task:sample_t1:2026-11-20', data.tasks)).toBeNull();
    expect(taskToFinish('task:missing:2026-11-26', data.tasks)).toBeNull();
    expect(taskToFinish('bill:sample_t1:2026-11-26', data.tasks)).toBeNull();
    expect(taskToFinish('task:sample_t1', data.tasks)).toBeNull();
    const deleted = data.tasks.map((t) => (t.id === 'sample_t1' ? { ...t, deletedAt: '2026-11-26T08:00:00Z' } : t));
    expect(taskToFinish(taskKey, deleted)).toBeNull();
    data.tasks.find((t) => t.id === 'sample_t1')!.done = true;
    expect(taskToFinish(taskKey, data.tasks)).toBeNull();
  });
});

describe('Notification buttons', () => {
  it('gives task reminders Snooze and Mark done, bills Snooze only; only Mark done opens the app', async () => {
    const bill = allReminders(sampleData(today), today).find((r) => r.key.startsWith('bill:'))!;
    await scheduleReminders([{ key: taskKey, title: 'Task due today', body: 'x', dueDate: today, date: today, time: '09:00' }, bill]);
    expect(mockCalls.categories['task-due']).toEqual([
      { identifier: 'snooze', buttonTitle: `Snooze ${SNOOZE_MINUTES} min`, options: { opensAppToForeground: false } },
      { identifier: 'done', buttonTitle: 'Mark done', options: { opensAppToForeground: true } },
    ]);
    expect(mockCalls.categories['bill-due']).toEqual([mockCalls.categories['task-due'][0]]);
    expect(mockCalls.schedule.map((s) => [s.identifier, s.content.categoryIdentifier])).toEqual([[taskKey, 'task-due'], [bill.key, 'bill-due']]);
  });

  it('puts snoozes back after every rebuild, which clears all scheduled reminders first', async () => {
    const when = Date.now() + 5 * 60_000;
    await scheduleReminders([], [{ key: taskKey, title: 'Task due today', body: 'Pay rent', at: when }]);
    expect(mockCalls.cancelAll).toBe(1);
    expect(mockCalls.schedule).toHaveLength(1);
    expect(mockCalls.schedule[0].identifier).toBe(`snooze:${taskKey}`);
    expect(mockCalls.schedule[0].trigger.date.getTime()).toBe(when);
  });

  it('reads a press the same way from the app listener and from the background task', () => {
    expect(readReminderAction(press('snooze', taskKey))).toEqual({ action: 'snooze', key: taskKey, notificationId: taskKey, title: 'Task due today', body: 'Pay rent' });
    expect(readReminderAction(press('done', `snooze:${taskKey}`))?.key).toBe(taskKey);
    expect(readReminderAction(press('expo.modules.notifications.actions.DEFAULT', taskKey))).toBeNull();
    expect(readReminderAction(press('snooze', 'someone-else'))).toBeNull();
    expect(readReminderAction(null)).toBeNull();
    expect(readReminderAction({ actionIdentifier: 'snooze' })).toBeNull();
  });

  it('Snooze hides the notification, remembers it and rings again in 10 minutes', async () => {
    const store = new MemoryStore();
    const now = at('09:00').getTime();
    await snoozeReminder(readReminderAction(press('snooze', taskKey))!, store, now);
    expect(mockCalls.dismissed).toEqual([taskKey]);
    expect(mockCalls.schedule.map((s) => [s.identifier, s.trigger.date.getTime()])).toEqual([[`snooze:${taskKey}`, now + 10 * 60_000]]);
    expect(parseSnoozes(await store.getItem(SNOOZES_KEY))).toEqual([{ key: taskKey, title: 'Task due today', body: 'Pay rent', at: now + 10 * 60_000 }]);

    await snoozeReminder(readReminderAction(press('snooze', `snooze:${taskKey}`))!, store, now + 10 * 60_000);
    expect(parseSnoozes(await store.getItem(SNOOZES_KEY)).map((s) => s.at)).toEqual([now + 20 * 60_000]);
  });

  it('handles the press that opened the app once, even when it also arrives through the listener', () => {
    const handled: string[] = [];
    mockLaunch = press('done', taskKey, 111);
    const stop = onReminderAction((p) => handled.push(p.action));
    mockListeners.forEach((l) => l(press('done', taskKey, 111)));
    expect(handled).toEqual(['done']);
    mockListeners.forEach((l) => l(press('snooze', `snooze:${taskKey}`, 222)));
    mockListeners.forEach((l) => l(press('snooze', `snooze:${taskKey}`, 333)));
    expect(handled).toEqual(['done', 'snooze', 'snooze']);
    stop();
    expect(mockListeners).toHaveLength(0);
  });
});

describe('Background task (app closed)', () => {
  beforeAll(() => {
    // Loaded here, after the mocks, the way the app's entry file loads it.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('../src/services/reminderActions');
  });

  it('is defined and registered when the app code loads', () => {
    expect(Object.keys(mockTasks)).toEqual(['reminder-action']);
    expect(mockRegistered).toEqual(['reminder-action']);
  });

  it('is loaded before the app itself, so Android finds it when the app is closed', () => {
    const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8'));
    expect(pkg.main).toBe('index.ts');
    const lines = readFileSync(join(process.cwd(), 'index.ts'), 'utf8').trim().split(/\r?\n/);
    expect(lines).toEqual(["import './src/services/reminderActions';", "import 'expo-router/entry';"]);
  });

  it('snoozes from the closed app, and leaves Mark done to the app it opens', async () => {
    await mockTasks['reminder-action']({ data: press('done', taskKey), error: null });
    expect(mockCalls.schedule).toEqual([]);
    await mockTasks['reminder-action']({ data: press('snooze', taskKey), error: null });
    expect(mockCalls.schedule.map((s) => s.identifier)).toEqual([`snooze:${taskKey}`]);
    await mockTasks['reminder-action']({ data: null, error: new Error('x') });
    expect(mockCalls.schedule).toHaveLength(1);
  });
});
