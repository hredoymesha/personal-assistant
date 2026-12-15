import { readFileSync } from 'fs';
import { join } from 'path';
import { localStampOf, toLocalStamp } from '../src/domain/dates';

// Lock history printed the stored UTC time, six hours behind in Bangladesh.
// Times are built on the local clock, so the checks hold in any timezone.
describe('timestamps shown on the phone clock', () => {
  test('a stored UTC time reads back as the local time it was made', () => {
    const lockedAt = new Date(2026, 11, 15, 7, 10).toISOString();
    expect(localStampOf(lockedAt)).toBe('2026-12-15 07:10');
    expect(localStampOf(new Date(2026, 11, 1, 2, 5).toISOString())).toBe('2026-12-01 02:05');
    expect(toLocalStamp(new Date(2026, 0, 9, 23, 59))).toBe('2026-01-09 23:59');
  });

  test('an unreadable value is shown as stored', () => {
    expect(localStampOf('not a time')).toBe('not a time');
  });

  test('Lock history uses it', () => {
    const screen = readFileSync(join(__dirname, '../src/app/cycle.tsx'), 'utf8');
    expect(screen).toContain('{localStampOf(event.createdAt)}');
    expect(screen).not.toContain("event.createdAt.replace('T', ' ')");
  });
});
