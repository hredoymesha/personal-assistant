import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MAX_ROWS, nextLimit, PAGE_SIZE, pageOf, rowsOf } from '../src/domain/paging';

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

  it('keeps the actions of a wallet behind More, and its saved receipts in view', () => {
    const card = page.slice(page.indexOf('app.data.wallets.map((wallet) => {'));
    const more = card.slice(card.indexOf('{showMore ? ('), card.indexOf(') : null}\n            </View>'));
    for (const part of ['label="Rename"', '<AttachButtons recordType="wallet"', 'label="Delete wallet"']) {
      expect(more).toContain(part);
      expect(card.split(part)).toHaveLength(2);
    }
    expect(more).not.toContain('part="files"');
    expect(card).toContain('<ReceiptAttachments recordType="wallet" recordId={wallet.id} part="files" />');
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

  it('puts the note of a line on the second row, and says both to a screen reader', () => {
    expect(row).toContain('{movement.title}</Text>');
    expect(row).toContain('{movement.note ? `${details} · ${movement.note}` : details}</Text>');
    expect(row).toContain('accessibilityLabel={`${movement.text}, ${details}, ${amount}`}');
    expect(page).toContain('text: movement.note ? `${movement.title} · ${movement.note}` : movement.title');
  });

  it('opens the entry form as Add funds with nothing left from the last time', () => {
    const open = page.slice(page.indexOf('function openEntry()'), page.indexOf('async function saveEntry()'));
    for (const reset of ['setEntryWalletId(app.data.wallets[0].id)', "setEntryDirection('in')", "setEntryAmount('')", 'setEntryDate(app.today)', "setEntryNote('')", 'setEntryError(null)']) {
      expect(open).toContain(reset);
    }
    expect(page.split('setEntryOpen(true)')).toHaveLength(2);
    expect(page).toMatch(/label="＋ Add funds or withdrawal"[^\n]* onPress=\{openEntry\}/);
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

describe('Older wallet activity', () => {
  const movements = Array.from({ length: 742 }, (_, i) => ({ id: `m${i}` }));

  it('starts with ten, then goes on in full pages and reaches every movement', () => {
    const seen = new Set<string>();
    let limit = 10;
    const opened: number[] = [];
    for (;;) {
      const page = pageOf(movements, limit, 'movement');
      opened.push(page.visible.length);
      const rows = rowsOf(movements, page.visible.length);
      expect(rows.length).toBeLessThanOrEqual(MAX_ROWS);
      rows.forEach((row) => seen.add(row.id));
      if (!page.hidden) break;
      limit = nextLimit(page.visible.length);
      expect(limit - page.visible.length).toBeGreaterThanOrEqual(page.nextCount);
    }
    expect(opened.slice(0, 4)).toEqual([10, 50, 100, 150]);
    expect(seen.size).toBe(movements.length);
  });

  it('says how many the next press shows', () => {
    expect(pageOf(movements, 10, 'movement').nextCount).toBe(40);
    expect(pageOf(movements.slice(0, 12), 10, 'movement').nextCount).toBe(2);
    expect(pageOf(movements, PAGE_SIZE, 'movement').nextCount).toBe(PAGE_SIZE);
    expect(pageOf(movements, 700, 'movement').nextCount).toBe(42);
    expect(pageOf(movements.slice(0, 10), 10, 'movement')).toMatchObject({ hidden: 0, caption: null });
  });

  it('keeps the line being edited on the screen', () => {
    expect(page).toContain('rowsOf(movements, page.visible.length, [editingId])');
  });
});
