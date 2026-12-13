import { readFileSync } from 'fs';
import { join } from 'path';
import { MemoryStore } from '../src/storage/store';

const mockCalls: { scheduled: number[]; inCall: (number[] | number)[]; granted: boolean } = { scheduled: [], inCall: [], granted: true };

jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  AndroidImportance: { MAX: 5 },
  AndroidAudioUsage: { ALARM: 4 },
  AndroidAudioContentType: { SONIFICATION: 4 },
  AndroidNotificationPriority: { MAX: 'max' },
  SchedulableTriggerInputTypes: { DATE: 'date' },
  getPermissionsAsync: async () => ({ granted: mockCalls.granted }),
  cancelAllScheduledNotificationsAsync: async () => undefined,
  setNotificationChannelAsync: async () => null,
  deleteNotificationChannelAsync: async () => undefined,
  setNotificationCategoryAsync: async () => undefined,
  scheduleNotificationAsync: async (req: { trigger: { date: Date } }) => { mockCalls.scheduled.push(req.trigger.date.getTime()); return 'id'; },
  dismissNotificationAsync: async () => undefined,
}));
jest.mock('../modules/reminder-alarm', () => ({
  setInCallReminderTimes: (times: number[]) => { mockCalls.inCall.push(times); },
  addInCallReminderTime: (time: number) => { mockCalls.inCall.push(time); },
}));

// eslint-disable-next-line import/first
import { scheduleReminders, snoozeReminder } from '../src/services/reminders';

const today = '2026-11-26';
const task = { key: `task:t1:${today}`, title: 'Task due today', body: 'Pay rent', dueDate: today, date: today, time: '09:00' };
const bill = { key: `bill:b1:${today}`, title: 'Bill due today', body: 'Internet', dueDate: today, date: today, time: '18:30' };

beforeEach(() => {
  mockCalls.scheduled = [];
  mockCalls.inCall = [];
  mockCalls.granted = true;
});

describe('Reminders ring during phone calls', () => {
  it('gives the call alarm exactly the times the notifications ring, snoozes included', async () => {
    const snoozeAt = new Date(2026, 10, 26, 10, 15).getTime();
    await scheduleReminders([task, bill], [{ key: task.key, title: task.title, body: task.body, at: snoozeAt }]);
    expect(mockCalls.inCall.at(-1)).toEqual(mockCalls.scheduled);
    expect(mockCalls.scheduled).toHaveLength(3);
    expect(mockCalls.scheduled).toContain(snoozeAt);
  });

  it('clears old call alarms before scheduling, so a removed reminder never rings during a call', async () => {
    await scheduleReminders([task]);
    expect(mockCalls.inCall[0]).toEqual([]);
  });

  it('leaves no call alarm when nothing is due or notifications are not allowed', async () => {
    await scheduleReminders([]);
    expect(mockCalls.inCall).toEqual([[]]);
    mockCalls.inCall = [];
    mockCalls.granted = false;
    await scheduleReminders([task]);
    expect(mockCalls.inCall).toEqual([[]]);
    expect(mockCalls.scheduled).toEqual([]);
  });

  it('adds a snoozed reminder to the call alarm', async () => {
    const now = new Date(2026, 10, 26, 9, 0).getTime();
    const press = { action: 'snooze', key: task.key, notificationId: task.key, title: task.title, body: task.body };
    await snoozeReminder(press, new MemoryStore(), now);
    expect(mockCalls.inCall).toEqual([mockCalls.scheduled[0]]);
    expect(mockCalls.scheduled[0]).toBeGreaterThan(now);
  });
});

describe('Call alarm module', () => {
  afterEach(() => jest.resetModules());

  it('does nothing where the native part is missing (web, tests, old builds)', () => {
    jest.isolateModules(() => {
      jest.doMock('expo', () => ({ requireOptionalNativeModule: () => null }));
      const alarm = jest.requireActual('../modules/reminder-alarm');
      expect(() => alarm.setInCallReminderTimes([1])).not.toThrow();
      expect(() => alarm.addInCallReminderTime(1)).not.toThrow();
    });
  });

  it('never lets a native failure stop reminders from being scheduled', () => {
    jest.isolateModules(() => {
      const fail = () => { throw new Error('no context'); };
      jest.doMock('expo', () => ({ requireOptionalNativeModule: () => ({ setTimes: fail, addTime: fail }) }));
      const alarm = jest.requireActual('../modules/reminder-alarm');
      expect(() => alarm.setInCallReminderTimes([1])).not.toThrow();
      expect(() => alarm.addInCallReminderTime(1)).not.toThrow();
    });
  });

  it('passes the times through to Android', () => {
    jest.isolateModules(() => {
      const setTimes = jest.fn();
      const addTime = jest.fn();
      jest.doMock('expo', () => ({ requireOptionalNativeModule: (name: string) => (name === 'ReminderAlarm' ? { setTimes, addTime } : null) }));
      const alarm = jest.requireActual('../modules/reminder-alarm');
      alarm.setInCallReminderTimes([5, 6]);
      alarm.addInCallReminderTime(7);
      expect(setTimes).toHaveBeenCalledWith([5, 6]);
      expect(addTime).toHaveBeenCalledWith(7);
    });
  });

  it('rings only during a call, only when the notification would have made a sound, quietly', () => {
    const kt = readFileSync(join(__dirname, '../modules/reminder-alarm/android/src/main/java/com/assistant/personal/reminderalarm/InCallReminders.kt'), 'utf8');
    expect(kt).toContain('AudioManager.MODE_IN_CALL || audio.mode == AudioManager.MODE_IN_COMMUNICATION');
    expect(kt).toContain('audio.ringerMode != AudioManager.RINGER_MODE_NORMAL');
    expect(kt).toContain('currentInterruptionFilter > NotificationManager.INTERRUPTION_FILTER_ALL');
    expect(kt).toContain('channel.sound == null');
    expect(kt).toContain('const val IN_CALL_VOLUME = 0.125f');
    // Must match the channel and sound the reminders use.
    const ts = readFileSync(join(__dirname, '../src/services/reminders.ts'), 'utf8');
    expect(ts).toContain("const CHANNEL_ID = 'due-reminders-chime';");
    expect(kt).toContain('private const val CHANNEL_ID = "due-reminders-chime"');
    expect(ts).toContain("const SOUND = 'reminder_chime.wav';");
    expect(kt).toContain('getIdentifier("reminder_chime", "raw"');
  });
});
