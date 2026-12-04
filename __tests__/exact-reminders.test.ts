import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const mockGetExact = jest.fn();
const mockRequestExact = jest.fn();
jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  AndroidImportance: { HIGH: 4 },
  getExactAlarmPermissionsAsync: () => mockGetExact(),
  requestExactAlarmPermissionsAsync: () => mockRequestExact(),
}));

// eslint-disable-next-line import/first
import { allowExactReminders, exactRemindersAllowed } from '../src/services/reminders';

describe('On-time reminders on Android', () => {
  it('declares the exact alarm permission, so Android can offer the setting', () => {
    const config = JSON.parse(readFileSync(join(process.cwd(), 'app.json'), 'utf8'));
    expect(config.expo.android.permissions).toContain('android.permission.SCHEDULE_EXACT_ALARM');
    expect(config.expo.android.permissions).not.toContain('android.permission.USE_EXACT_ALARM');
  });

  it('reports what Android allows', async () => {
    mockGetExact.mockResolvedValueOnce({ granted: false });
    await expect(exactRemindersAllowed()).resolves.toBe(false);
    mockRequestExact.mockResolvedValueOnce({ granted: true });
    await expect(allowExactReminders()).resolves.toBe(true);
  });

  it('passes on a failure to open the setting', async () => {
    mockRequestExact.mockRejectedValueOnce(new Error('not declared'));
    await expect(allowExactReminders()).rejects.toThrow('not declared');
  });
});
