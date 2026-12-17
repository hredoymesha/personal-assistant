import { readFileSync } from 'fs';
import { join } from 'path';
import { parseCommand, SUPPORTED_HELP } from '../src/domain/parser/parse';
import { countOf } from '../src/domain/plural';

const draftOf = (text: string) => {
  const r = parseCommand(text, '2026-12-11');
  if (!r.ok) throw new Error('parse failed');
  return r.draft;
};

describe('Quick command times written with a dot', () => {
  it.each([
    ['meeting at 10.30 am', '10:30'],
    ['meeting tomorrow at 17.45', '17:45'],
    ['call at 5.30 pm', '17:30'],
    ['বিকাল ৫.৩০টায় মিটিং', '17:30'],
  ])('%s', (text, time) => {
    const d = draftOf(text);
    expect(d.time).toBe(time);
    expect(d.title).not.toContain('.30');
  });

  it('asks am or pm for "at 10.30"', () => {
    const d = draftOf('meeting at 10.30');
    expect(d).toMatchObject({ title: 'Meeting', time: null, timeChoices: ['10:30', '22:30'] });
    expect(d.questions.time).toMatch(/am or pm/);
  });

  it('keeps a plain "10.30" as an amount, and reads the time beside an amount', () => {
    expect(draftOf('spent 10.30 taka on tea')).toMatchObject({ amountText: '10.30', time: null });
    expect(draftOf('spent 200 at 10.30')).toMatchObject({ amountText: '200', time: '10:30' });
  });

  it('says an impossible time is not a real time', () => {
    const d = draftOf('meeting at 25.30');
    expect(d.time).toBeNull();
    expect(d.questions.time).toBe('"at 25.30" is not a real time. Use 24-hour time like 17:00, or add am or pm.');
    expect(d.title).toBe('Meeting');
  });
});

describe('Wording', () => {
  it('counts one and many', () => {
    expect(countOf(1, 'goal')).toBe('1 goal');
    expect(countOf(0, 'goal')).toBe('0 goals');
    expect(countOf(1, 'entry', 'entries')).toBe('1 entry');
    expect(countOf(3, 'entry', 'entries')).toBe('3 entries');
  });

  it('shows the Quick command help sentence only once', () => {
    const r = parseCommand('hello world', '2026-12-11');
    expect(r.ok).toBe(false);
    const error = r.ok ? '' : r.error;
    expect(error.split(SUPPORTED_HELP).length - 1).toBe(1);
    const entry = readFileSync(join(__dirname, '../src/ui/CommandEntry.tsx'), 'utf8');
    expect(entry).toContain('rejected.includes(SUPPORTED_HELP) ? rejected');
  });

  it('lists the same items, bills included, for the backup and this device', () => {
    const settings = readFileSync(join(__dirname, '../src/app/settings.tsx'), 'utf8');
    expect(settings).toContain('In the backup: {dataCounts(pendingJson)}.');
    expect(settings).toContain('Now on this device: {dataCounts(data)}.');
  });
});
