import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { formatMoney, labelAmount } from '../src/domain/money';

const cycle = readFileSync(join(__dirname, '../src/app/cycle.tsx'), 'utf8');

describe('totals of a bill group', () => {
  it('keeps the word and its amount on one line', () => {
    expect(labelAmount('Left', formatMoney(110000))).toBe('Left\u00a0৳1,100.00');
    expect(labelAmount('Due', formatMoney(110000, 'XAF'))).not.toContain(' ');
    expect(labelAmount('Paid', 'Mixed currencies')).toBe('Paid\u00a0Mixed\u00a0currencies');
  });

  it('changes nothing but the spaces', () => {
    for (const minor of [0, 1, 50000, 999999999999, -2500]) {
      expect(labelAmount('Expected', formatMoney(minor)).replace(/\u00a0/g, ' ')).toBe(`Expected ${formatMoney(minor)}`);
    }
  });

  it('says Left in the three short lines and joins every amount to its word', () => {
    expect(cycle.match(/labelAmount\('Left'/g)).toHaveLength(3);
    expect(cycle).not.toMatch(/· (Remaining|Paid|Others) \{/);
  });

  it('lets a long group name go to the next line', () => {
    expect(cycle).toMatch(/flexShrink: 1, minWidth: 0 \}\]\}>\{group\.groupName\}/);
  });
});
