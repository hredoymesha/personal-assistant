import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { allReminders } from '../src/domain/reminders';
import { sampleData } from '../src/domain/sample';

const today = '2026-11-26';
const read = (file: string) => readFileSync(join(__dirname, '../src', file), 'utf8');

describe('reminder box on Home', () => {
  it('knows the time or the amount a cut name must not hide', () => {
    const d = sampleData(today);
    const task = d.tasks.find((t) => t.id === 'sample_t1')!;
    Object.assign(task, { title: 'Call the landlord about the lift '.repeat(6).trim(), dueTime: '16:15' });
    const all = allReminders(d, today);
    const long = all.find((r) => r.key === `task:sample_t1:${today}`)!;
    expect([long.ending, long.body]).toEqual(['at 16:15', `${task.title} at 16:15`]);
    for (const bill of all.filter((r) => r.key.startsWith('bill:'))) expect(bill.ending).toMatch(/^৳[\d,.]+ left to pay$/);
    for (const r of all.filter((x) => x.ending)) expect(r.body.endsWith(` ${r.ending}`)).toBe(true);
  });

  it('has no ending for a task without a time', () => {
    const plain = allReminders(sampleData(today), today).find((r) => r.key === `task:sample_t1:${today}`)!;
    expect(plain.ending).toBeUndefined();
  });
});

describe('short texts that say where data goes', () => {
  it('keeps the privacy facts', () => {
    expect(read('ui/CommandEntry.tsx')).toContain("Voice goes online to your ${Platform.OS === 'web' ? 'browser' : 'phone'}'s speech service (usually Google).");
    expect(read('ui/EmergencySOS.tsx')).toContain('{number} does not get it, and the app does not save it.');
    expect(read('ui/GoogleDriveBackupModal.tsx')).toContain('Backups go only to your own Google Drive. The app has no server.');
    expect(read('app/settings.tsx')).toContain('Kept for up to 30 days, not in backups or exports.');
  });
});
