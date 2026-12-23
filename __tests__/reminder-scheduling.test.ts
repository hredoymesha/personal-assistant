import { readFileSync } from 'fs';
import { join } from 'path';
import type { Reminder } from '../src/domain/reminders';

interface Waiting { title: string; body: string; at: number }
const mockPhone = {
  waiting: new Map<string, Waiting>(),
  shown: new Map<string, { title: string; date: number }>(),
  log: [] as string[],
  granted: true,
  /** The app is closed by Android after this many calls. */
  diesAfter: Infinity,
};
const mockCall = (what: string) => {
  if (mockPhone.log.length >= mockPhone.diesAfter) throw new Error('app closed');
  mockPhone.log.push(what);
};

jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  AndroidImportance: { MAX: 5 },
  AndroidAudioUsage: { ALARM: 4 },
  AndroidAudioContentType: { SONIFICATION: 4 },
  AndroidNotificationPriority: { MAX: 'max' },
  SchedulableTriggerInputTypes: { DATE: 'date' },
  getPermissionsAsync: async () => ({ granted: mockPhone.granted }),
  setNotificationChannelAsync: async () => null,
  deleteNotificationChannelAsync: async () => undefined,
  setNotificationCategoryAsync: async () => undefined,
  getAllScheduledNotificationsAsync: async () => [...mockPhone.waiting].map(([identifier, w]) => ({ identifier, content: { title: w.title, body: w.body }, trigger: { type: 'date', value: w.at } })),
  cancelAllScheduledNotificationsAsync: async () => { mockCall('cancel all'); mockPhone.waiting.clear(); },
  cancelScheduledNotificationAsync: async (id: string) => { mockCall(`cancel ${id}`); mockPhone.waiting.delete(id); },
  scheduleNotificationAsync: async (req: { identifier: string; content: { title: string; body: string }; trigger: { date?: Date } }) => {
    const { identifier, content, trigger } = req;
    if (trigger.date) { mockCall(`set ${identifier}`); mockPhone.waiting.set(identifier, { title: content.title, body: content.body, at: trigger.date.getTime() }); }
    else { mockCall(`show ${identifier}`); mockPhone.shown.set(identifier, { title: content.title, date: Date.now() }); }
    return identifier;
  },
  getPresentedNotificationsAsync: async () => [...mockPhone.shown].map(([identifier, n]) => ({ date: n.date, request: { identifier, content: {} } })),
  dismissNotificationAsync: async (id: string) => { mockPhone.shown.delete(id); },
}));
jest.mock('../modules/reminder-alarm', () => ({ setInCallReminderTimes: jest.fn(), addInCallReminderTime: jest.fn() }));

// eslint-disable-next-line import/first
import { clearShownReminders, scheduleReminders } from '../src/services/reminders';

const now = new Date(2026, 11, 23, 10, 0);
const reminder = (id: string, date: string, time = '18:00', body = id): Reminder => ({ key: `task:${id}:${date}`, title: 'Task due today', body, dueDate: date, date, time });
const ten = Array.from({ length: 10 }, (_, i) => reminder(`t${i}`, `2026-12-${24 + (i % 7)}`, `0${i}:00`));
const allOpen = (keys: string[]) => new Set(keys);

beforeEach(() => {
  jest.useFakeTimers({ now, doNotFake: ['nextTick', 'setImmediate'] });
  mockPhone.waiting.clear();
  mockPhone.shown.clear();
  mockPhone.log = [];
  mockPhone.granted = true;
  mockPhone.diesAfter = Infinity;
});
afterEach(() => jest.useRealTimers());

describe('Setting the phone alarms', () => {
  it('touches only what changed', async () => {
    await scheduleReminders(ten);
    mockPhone.log = [];
    const edited = [...ten.slice(1, 9), { ...ten[9], body: 'renamed' }, reminder('new', '2026-12-25')];
    await scheduleReminders(edited, [], { all: false });
    expect(mockPhone.log).toEqual([`cancel ${ten[0].key}`, `set ${ten[9].key}`, 'set task:new:2026-12-25']);
    expect([...mockPhone.waiting.keys()].sort()).toEqual(edited.map((r) => r.key).sort());
  });

  it('never leaves the others unset when the app is closed halfway', async () => {
    await scheduleReminders(ten);
    for (const all of [true, false]) {
      for (let calls = 0; calls <= 12; calls++) {
        await scheduleReminders(ten);
        mockPhone.log = [];
        mockPhone.diesAfter = calls;
        await scheduleReminders([...ten.slice(1), reminder('new', '2026-12-25')], [], { all }).catch(() => {});
        mockPhone.diesAfter = Infinity;
        for (const r of ten.slice(1)) expect(mockPhone.waiting.has(r.key)).toBe(true);
      }
    }
  });

  it('sets unchanged ones again after a start, changed ones first', async () => {
    await scheduleReminders(ten);
    mockPhone.log = [];
    await scheduleReminders([...ten, reminder('new', '2026-12-31')]);
    expect(mockPhone.log[0]).toBe('set task:new:2026-12-31');
    expect(mockPhone.log).toHaveLength(11);
  });

  it('clears everything when notifications are not allowed', async () => {
    await scheduleReminders(ten);
    mockPhone.granted = false;
    await scheduleReminders(ten);
    expect(mockPhone.waiting.size).toBe(0);
  });
});

describe('A reminder whose time passed without ringing', () => {
  const missed = (id: string, day: string, time: string) => {
    const [h, m] = time.split(':').map(Number);
    mockPhone.waiting.set(id, { title: 'Task due today', body: 'x', at: new Date(2026, 11, Number(day.slice(8)), h, m).getTime() });
  };

  it('is shown when the app opens, once per task, with its own words only today', async () => {
    missed('task:a:2026-12-23', '2026-12-23', '09:30');
    missed('task:b:2026-12-21', '2026-12-21', '22:00');
    missed('task:b:2026-12-22', '2026-12-22', '22:00');
    await scheduleReminders(ten, [], { findOpen: allOpen });
    expect([...mockPhone.shown].map(([id, n]) => [id, n.title])).toEqual([['task:b:2026-12-22', 'Missed reminder'], ['task:a:2026-12-23', 'Task due today']]);
    expect([...mockPhone.waiting.keys()].sort()).toEqual(ten.map((r) => r.key).sort());
  });

  it('is left to come by itself while the app stays open, and in its first minute', async () => {
    missed('task:a:2026-12-23', '2026-12-23', '09:30');
    await scheduleReminders(ten, [], { all: false, findOpen: allOpen });
    expect(mockPhone.waiting.has('task:a:2026-12-23')).toBe(true);
    mockPhone.waiting.clear();
    missed('task:a:2026-12-23', '2026-12-23', '10:00');
    await scheduleReminders(ten, [], { findOpen: allOpen });
    expect(mockPhone.waiting.has('task:a:2026-12-23')).toBe(true);
    expect(mockPhone.shown.size).toBe(0);
  });

  it('is dropped when its task is no longer open', async () => {
    missed('task:a:2026-12-23', '2026-12-23', '09:30');
    await scheduleReminders(ten, [], { findOpen: () => new Set() });
    expect(mockPhone.shown.size).toBe(0);
    expect(mockPhone.waiting.has('task:a:2026-12-23')).toBe(false);
  });
});

describe('Reminders already in the shade', () => {
  const show = (id: string, date: number) => mockPhone.shown.set(id, { title: 't', date });

  it('go once their task is finished, and older days of the same task give way to the newest', async () => {
    show('task:open:2026-12-23', 1);
    show('task:done:2026-12-23', 1);
    show('snooze:task:done:2026-12-22', 1);
    show('task:daily:2026-12-21', 1);
    show('task:daily:2026-12-22', 2);
    show('bill:gas:2026-12-23', 1);
    show('something-else', 1);
    await clearShownReminders((keys) => new Set(keys.filter((key) => !key.includes('done'))));
    expect([...mockPhone.shown.keys()].sort()).toEqual(['bill:gas:2026-12-23', 'something-else', 'task:daily:2026-12-22', 'task:open:2026-12-23']);
  });
});

describe('After a restart (Android side)', () => {
  const kotlin = (name: string) => readFileSync(join(__dirname, `../modules/reminder-alarm/android/src/main/java/com/assistant/personal/reminderalarm/${name}.kt`), 'utf8');

  it('shows reminders missed while the phone was off, after a restart or an app update', () => {
    expect(kotlin('RescheduleReceiver')).toContain('MissedReminders.show(context)');
    expect(kotlin('MissedReminders')).toContain('NotificationsService.present(');
    expect(kotlin('RescheduleReceiver')).toContain('Intent.ACTION_BOOT_COMPLETED || intent.action == Intent.ACTION_MY_PACKAGE_REPLACED');
  });

  it('names a reminder from another day the way the app does', () => {
    expect(kotlin('MissedReminders')).toContain('.setTitle("Missed reminder")');
    expect(readFileSync(join(__dirname, '../src/services/reminders.ts'), 'utf8')).toContain("'Missed reminder'");
  });
});

it('a snooze counts as a change, so ticking a snoozed task takes its alarm away', () => {
  const sync = readFileSync(join(__dirname, '../src/ui/Reminders.tsx'), 'utf8');
  expect(sync).toContain('const signature = JSON.stringify([allowed, plan, live]);');
});
