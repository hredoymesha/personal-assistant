import { emergencyNumber } from '../src/domain/emergency';
import { allReminders, reminderFireDate, remindersShowingNow, remindersToSchedule } from '../src/domain/reminders';
import { sampleData } from '../src/domain/sample';
import type { AppData, ReminderSettings } from '../src/domain/types';
import { validateSettings } from '../src/domain/validation';

const today = '2026-11-26';

function data(reminders: Partial<ReminderSettings> = {}): AppData {
  const d = sampleData(today);
  d.settings = { ...d.settings, reminders: { enabled: true, when: 'same_day', time: '09:00', ...reminders } };
  return d;
}

const at = (time: string, day = today) => {
  const [y, m, dd] = day.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  return new Date(y, m - 1, dd, hh, mm);
};

describe('Reminders', () => {
  it('schedules nothing while reminders are off', () => {
    const d = data();
    d.settings.reminders!.enabled = false;
    expect(remindersToSchedule(d, at('08:00'))).toEqual([]);
  });

  it('is on for data that never chose, so new users get reminders', () => {
    const plain = sampleData(today);
    expect(plain.settings.reminders).toBeUndefined();
    expect(remindersToSchedule(plain, at('08:00')).length).toBeGreaterThan(0);
  });

  it('skips done, deleted and overdue tasks', () => {
    const d = data();
    d.tasks.find((t) => t.id === 'sample_t2')!.deletedAt = '2026-11-25T00:00:00Z';
    d.tasks.find((t) => t.id === 'sample_t4')!.dueDate = '2026-11-25';
    const keys = allReminders(d, today).map((r) => r.key);
    expect(keys).toContain(`task:sample_t1:${today}`);
    expect(keys.some((k) => k.startsWith('task:sample_t2'))).toBe(false);
    expect(keys.some((k) => k.startsWith('task:sample_t4'))).toBe(false);
    expect(keys.some((k) => k.startsWith('task:sample_t5'))).toBe(false);
  });

  it('only schedules reminders that are still ahead', () => {
    const before = remindersToSchedule(data(), at('08:00')).map((r) => r.key);
    const after = remindersToSchedule(data(), at('09:30')).map((r) => r.key);
    expect(before).toContain(`task:sample_t1:${today}`);
    expect(after).not.toContain(`task:sample_t1:${today}`);
    expect(after).toContain('task:sample_t3:2026-12-01');
  });

  it('fires one day early when asked, and never after a task\'s own time', () => {
    const early = allReminders(data({ when: 'day_before', time: '20:00' }), today).find((r) => r.key === 'task:sample_t3:2026-12-01')!;
    expect([early.date, early.time, early.title]).toEqual(['2026-11-30', '20:00', 'Task due tomorrow']);
    expect(reminderFireDate(early)).toEqual(new Date(2026, 10, 30, 20, 0));

    const d = data({ time: '09:00' });
    d.tasks.find((t) => t.id === 'sample_t3')!.dueTime = '07:30';
    const own = allReminders(d, today).find((r) => r.key === 'task:sample_t3:2026-12-01')!;
    expect([own.date, own.time, own.body]).toEqual(['2026-12-01', '07:30', 'Sample: Weekly review at 07:30']);
  });

  it('rings at a task\'s own time, even late in the day', () => {
    const d = data({ time: '09:00' });
    d.tasks.find((t) => t.id === 'sample_t1')!.dueTime = '16:15';
    const r = allReminders(d, today).find((x) => x.key === `task:sample_t1:${today}`)!;
    expect([r.date, r.time]).toEqual([today, '16:15']);
    // Created at 10:00 for 16:15 the same day: still ahead, so it is scheduled.
    expect(remindersToSchedule(d, at('10:00')).map((x) => x.key)).toContain(`task:sample_t1:${today}`);
  });

  it('reminds about unpaid bills only, this month and next', () => {
    const bills = allReminders(data(), today).filter((r) => r.key.startsWith('bill:'));
    expect(bills.length).toBeGreaterThan(0);
    for (const bill of bills) {
      expect(bill.dueDate >= today).toBe(true);
      expect(bill.dueDate.slice(0, 7) <= '2026-12').toBe(true);
      expect(bill.body).toMatch(/left to pay$/);
    }
    const d = data();
    d.cycleBills = [];
    expect(allReminders(d, today).some((r) => r.key.startsWith('bill:'))).toBe(false);
  });

  it('lists reminders whose time has come for the web', () => {
    expect(remindersShowingNow(data(), at('08:59')).map((r) => r.key)).not.toContain(`task:sample_t1:${today}`);
    expect(remindersShowingNow(data(), at('09:00')).map((r) => r.key)).toContain(`task:sample_t1:${today}`);
    const early = remindersShowingNow(data({ when: 'day_before' }), at('09:00'));
    expect(early.find((r) => r.key === `task:sample_t1:${today}`)!.title).toBe('Task due today');
    expect(early.find((r) => r.key === 'task:sample_t6:2026-11-29')).toBeUndefined();
    expect(remindersShowingNow(data({ when: 'day_before' }), at('09:00', '2026-11-28')).find((r) => r.key === 'task:sample_t6:2026-11-29')!.title).toBe('Task due tomorrow');
  });
});

describe('Reminder and SOS settings', () => {
  const base = { currency: 'BDT', theme: 'system', language: 'en' };

  it('still accepts settings saved before these fields existed', () => {
    expect(validateSettings(base).ok).toBe(true);
    expect(emergencyNumber(base as AppData['settings'])).toBe('999');
  });

  it('rejects broken reminder settings and emergency numbers', () => {
    expect(validateSettings({ ...base, reminders: { enabled: true, when: 'same_day', time: '9am' } }).ok).toBe(false);
    expect(validateSettings({ ...base, reminders: { enabled: 'yes', when: 'same_day', time: '09:00' } }).ok).toBe(false);
    expect(validateSettings({ ...base, reminders: { enabled: true, when: 'weekly', time: '09:00' } }).ok).toBe(false);
    expect(validateSettings({ ...base, emergencyNumber: '9' }).ok).toBe(false);
    expect(validateSettings({ ...base, emergencyNumber: '999; rm' }).ok).toBe(false);
    expect(validateSettings({ ...base, reminders: { enabled: false, when: 'day_before', time: '18:30' }, emergencyNumber: '112' }).ok).toBe(true);
  });

  it('uses the chosen emergency number', () => {
    expect(emergencyNumber({ ...base, emergencyNumber: '911' } as AppData['settings'])).toBe('911');
  });
});
