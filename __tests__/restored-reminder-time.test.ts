import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('reminder time after a restore', () => {
  const card = readFileSync(join(__dirname, '../src/ui/Reminders.tsx'), 'utf8').split('export function ReminderSettingsCard()')[1];

  it('takes over a time that was changed outside the field, before the autosave looks at it', () => {
    const follow = card.indexOf('if (savedTime !== current.time) {');
    expect(follow).toBeGreaterThan(-1);
    expect(follow).toBeLessThan(card.indexOf('pendingTime.current = parsedTime'));
    expect(card).toContain('if (parsedTime !== current.time) setTime(current.time);');
  });
});
