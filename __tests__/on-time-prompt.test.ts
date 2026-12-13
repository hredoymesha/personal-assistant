import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const mockAlert = jest.fn();
const mockPermission = jest.fn();
const mockExact = jest.fn();
const mockAllowExact = jest.fn();
const mockStore = new Map<string, string>();

jest.mock('react-native', () => ({ Alert: { alert: (...args: unknown[]) => mockAlert(...args) } }));
jest.mock('../src/services/reminders', () => ({
  reminderPermission: () => mockPermission(),
  exactRemindersAllowed: () => mockExact(),
  allowExactReminders: () => mockAllowExact(),
}));
jest.mock('../src/storage/asyncStorageStore', () => ({
  asyncStorageStore: {
    getItem: async (key: string) => mockStore.get(key) ?? null,
    setItem: async (key: string, value: string) => { mockStore.set(key, value); },
  },
}));

// eslint-disable-next-line import/first
import { askForOnTimeRemindersOnce, ON_TIME_ASKED_KEY } from '../src/ui/onTimePrompt';

type Buttons = { text: string; onPress?: () => void }[];

beforeEach(() => {
  mockAlert.mockReset();
  mockStore.clear();
  mockPermission.mockResolvedValue('granted');
  mockExact.mockResolvedValue(false);
  mockAllowExact.mockReset().mockResolvedValue(true);
});

describe('Asking once for on-time reminders', () => {
  it('explains first and opens the Android setting only when the user agrees', async () => {
    await askForOnTimeRemindersOnce();
    expect(mockAlert).toHaveBeenCalledTimes(1);
    const [title, message, buttons] = mockAlert.mock.calls[0] as [string, string, Buttons];
    expect(title).toBe('Get reminders on time');
    expect(message).toContain('Alarms & reminders');
    expect(buttons.map((b) => b.text)).toEqual(['Not now', 'Turn on']);
    expect(mockAllowExact).not.toHaveBeenCalled();
    buttons[1].onPress?.();
    expect(mockAllowExact).toHaveBeenCalledTimes(1);
  });

  it('asks only once, even after Not now', async () => {
    await askForOnTimeRemindersOnce();
    await askForOnTimeRemindersOnce();
    expect(mockAlert).toHaveBeenCalledTimes(1);
    expect(mockStore.has(ON_TIME_ASKED_KEY)).toBe(true);
  });

  it('does not ask when reminders are already on time', async () => {
    mockExact.mockResolvedValue(true);
    await askForOnTimeRemindersOnce();
    expect(mockAlert).not.toHaveBeenCalled();
    expect(mockStore.has(ON_TIME_ASKED_KEY)).toBe(false);
  });

  it('waits until notifications are allowed, since nothing could ring before that', async () => {
    for (const p of ['ask', 'blocked']) {
      mockPermission.mockResolvedValue(p);
      await askForOnTimeRemindersOnce();
    }
    expect(mockAlert).not.toHaveBeenCalled();
    expect(mockStore.has(ON_TIME_ASKED_KEY)).toBe(false);
  });

  it('keeps quiet if the setting cannot be opened', async () => {
    mockAllowExact.mockRejectedValue(new Error('no activity'));
    await askForOnTimeRemindersOnce();
    const buttons = mockAlert.mock.calls[0][2] as Buttons;
    expect(() => buttons[1].onPress?.()).not.toThrow();
    await Promise.resolve();
  });

  it('is asked from reminder sync when there is something to remind and timing is not exact', () => {
    const source = readFileSync(join(process.cwd(), 'src/ui/Reminders.tsx'), 'utf8');
    expect(source).toContain('plan.length && !exact ? askForOnTimeRemindersOnce().catch(() => {})');
  });
});
