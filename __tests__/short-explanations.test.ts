import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (file: string) => readFileSync(join(__dirname, '../src', file), 'utf8');
const mess = read('ui/Mess.tsx');

describe('explanations on Money, Mess and Cycle', () => {
  it('says that shares are fixed once, above the list', () => {
    expect(mess.match(/Each share is fixed when an expense is saved\./g)).toHaveLength(1);
    expect(mess).not.toContain('shares are fixed');
  });

  it('gives the note of a mess expense its own row', () => {
    expect(mess).toMatch(/\{expense\.note \? <Text [^\n]*>\{expense\.note\}<\/Text> : null\}/);
    expect(mess).not.toContain('` · ${expense.note}`');
  });

  it('keeps the facts about money and receipts', () => {
    expect(read('app/money.tsx')).toContain('>Different currencies are never added together.<');
    expect(read('ui/Wallets.tsx')).toContain('>Transfers use one currency; balances can go below zero.<');
    expect(mess).toContain('>Nothing is paid or settled by itself. ');
    for (const file of ['app/money.tsx', 'app/cycle.tsx']) expect(read(file)).toMatch(/^\s+Excel and PDF include receipt photos\.$/m);
  });
});
