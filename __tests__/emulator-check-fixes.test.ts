import { readFileSync } from 'fs';
import { join } from 'path';
import { parseCommand } from '../src/domain/parser/parse';

const source = (file: string) => readFileSync(join(__dirname, '..', file), 'utf8');
const draftOf = (text: string) => {
  const r = parseCommand(text, '2026-12-11');
  if (!r.ok) throw new Error('parse failed');
  return r.draft;
};

describe('Quick command reads ".5" as half', () => {
  it.each([
    ['spent .5 taka on tea', '0.5', 'BDT'],
    ['tea .5 tk', '0.5', 'BDT'],
    ['spent ৳.5 on tea', '0.5', 'BDT'],
    ['spent $.5 on gum', '0.5', 'USD'],
    ['খরচ .৫ টাকা চা', '0.5', 'BDT'],
    ['spent 5. taka on tea', '5', 'BDT'],
  ])('%s', (text, amount, currency) => {
    const d = draftOf(text);
    expect(d.amountText).toBe(amount);
    expect(d.currency).toBe(currency);
  });

  it('does not take the tail of a version number or a time as an amount', () => {
    expect(draftOf('v1.5 update cost 200 taka').amountText).toBe('200');
    expect(draftOf('meeting at 10.30').amountText).toBe('');
    expect(draftOf('spent ..5 taka').amountText).toBe('');
  });
});

describe('Trash', () => {
  const settings = source('src/app/settings.tsx');

  it('asks for a second tap before deleting forever', () => {
    expect(settings).toMatch(/<ConfirmButton[^>]*label="Delete permanently"[^>]*onConfirm=\{\(\) => \{ void app\.deleteTrashItem/s);
    expect(settings).toMatch(/<ConfirmButton[^>]*label=\{`Empty Trash[^>]*onConfirm=\{\(\) => \{ void app\.emptyTrash/s);
    expect(settings).not.toMatch(/onPress=\{\(\) => \{ void app\.(deleteTrashItem|emptyTrash)/);
  });

  it('shows readable item types, not internal names', () => {
    expect(settings).toContain('{TRASH_TYPE_LABELS[item.itemType]}');
    expect(settings).not.toContain('{item.itemType} ·');
  });
});

describe('Cycle bill payment', () => {
  const cycle = source('src/app/cycle.tsx');

  it('refuses more than is still due, and pays in the bill currency', () => {
    expect(cycle).toContain('if (parsed > remainingMinor)');
    expect(cycle).toContain('parseMoney(payAmountStr, bill.currency)');
    expect(cycle).toMatch(/amountMinor: parsed,\s*currency: bill\.currency,/);
  });

  it('describes Safe to spend the way it is worked out', () => {
    expect(cycle).not.toContain("After reserving this month's unpaid bills.");
    expect(cycle).toContain('paid or not, including ones you owe someone for');
  });
});

describe('Forms', () => {
  it('shows the task form error next to Save, not under the bar', () => {
    const tasks = source('src/app/tasks.tsx');
    const footer = tasks.slice(tasks.indexOf('footer={editing'), tasks.indexOf('{editing ? (\n        <Card>'));
    expect(footer).toContain('{error ?');
    expect(footer.indexOf('{error ?')).toBeLessThan(footer.indexOf("label={saving ? 'Saving…' : 'Save'}"));
  });

  it('refuses a future expense date in the Money form, like Quick command', () => {
    expect(source('src/app/money.tsx')).toContain("if (date > today && date !== initial.date) return setError('An expense cannot be dated in the future.');");
  });

  it('saves a typed reminder time without needing Enter', () => {
    const reminders = source('src/ui/Reminders.tsx');
    expect(reminders).toMatch(/setTimeout\(\(\) => \{ pendingTime\.current = null; saveRef\.current\(\{ time: parsedTime \}\); \}, 1500\)/);
    expect(reminders).toContain('useEffect(() => () => { if (pendingTime.current) saveRef.current({ time: pendingTime.current }); }, []);');
  });
});
