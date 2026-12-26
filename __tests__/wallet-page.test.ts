import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const source = (file: string) => readFileSync(join(process.cwd(), file), 'utf8').replace(/\r\n/g, '\n');
const page = source('src/ui/Wallets.tsx');
const row = page.slice(page.indexOf('function MovementRow('), page.indexOf('export default function Wallets('));

describe('Wallets page', () => {
  it('puts the add buttons above the wallets', () => {
    const list = page.indexOf('app.data.wallets.map((wallet) => {');
    for (const label of ['＋ Add funds or withdrawal', '＋ Transfer', '＋ Add wallet']) {
      expect(page.indexOf(`label="${label}"`)).toBeGreaterThan(0);
      expect(page.indexOf(`label="${label}"`)).toBeLessThan(list);
    }
  });

  it('shows the name field only for the wallet being renamed', () => {
    expect(page).toMatch(/\{renaming === wallet\.id \? \(\n\s+<View>\n\s+<Field label="Rename wallet"/);
  });

  it('keeps Edit, Delete and the receipts of a line behind a tap', () => {
    const opened = row.slice(row.indexOf('{open ? ('));
    for (const part of ['label="Edit"', 'label="Delete"', 'label="Delete transfer"', '<AttachButtons', 'part="files"']) {
      expect(opened).toContain(part);
      expect(row.split(part)).toHaveLength(2);
    }
    expect(row).toContain('aria-expanded={open}');
    expect(row).toContain("countOf(receipts, 'receipt')");
  });

  it('gives lines from Expenses and Mess no button', () => {
    expect(row).toContain('if (!deleteId) return <View style={row}>{line}</View>;');
  });
});

describe('Overview tile', () => {
  it('is wide enough for its number at any text size', () => {
    expect(source('src/ui/components.tsx')).toMatch(/flexBasis = Math\.max\(132, value\.length \* \d+ \+ 2 \* space\.md\) \* fontScale/);
  });
});
