import { act, createElement, type ReactElement } from 'react';
import CycleScreen from '../src/app/cycle';
import { sumCurrency, type CycleBill, type CycleIncome, type CyclePayment } from '../src/domain/cycle';
import { emptyData, type AppData } from '../src/domain/types';

const { JSDOM } = jest.requireActual<{ JSDOM: new () => { window: { document: Document } } }>('jsdom');
globalThis.document = new JSDOM().window.document;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { createRoot } = jest.requireActual<{ createRoot: (el: Element) => { render: (page: ReactElement) => void; unmount: () => void } }>('react-dom/client');

type ChipsProps = { label?: string; options: readonly string[]; onChange: (option: string) => void };
const mockChips = new Map<string, () => void>();
const mockApp: { status: string; today: string; data?: AppData } = { status: 'ready', today: '2026-12-31' };

jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: ({ children }: { children: unknown }) => children, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('../src/state/AppProvider', () => ({ useApp: () => mockApp }));
jest.mock('../src/services/files', () => ({}));
jest.mock('../src/services/reminders', () => ({}));
jest.mock('../src/services/cycleExport', () => ({}));
jest.mock('../src/services/expenseSheetFiles', () => ({}));
jest.mock('../src/ui/ReceiptAttachments', () => ({ ReceiptAttachments: () => null, ReceiptButton: () => null }));
jest.mock('../src/ui/components', () => ({
  ...jest.requireActual('../src/ui/components'),
  Screen: ({ children }: { children: unknown }) => children,
  Chips: ({ label, options, onChange }: ChipsProps) => {
    for (const option of options) mockChips.set(`${label}: ${option}`, () => onChange(option));
    return null;
  },
}));

const MONTH = '2026-12', MIXED = 'Mixed currencies';
const at = (month: string) => `${month}-02T04:00:00.000Z`;
const bill = (id: string, currency: string, more: Partial<CycleBill> = {}): CycleBill => ({
  id, userId: 'default_user', name: id, expectedAmountMinor: 100000, currency, dueDay: 10, payee: '', isVariable: false, isPaused: false, autopay: false, completedInstallments: 0, paidBy: 'self', createdAt: at(MONTH), ...more,
});
const income = (id: string, currency: string, monthKey = MONTH): CycleIncome => ({
  id, userId: 'default_user', source: 'Salary', amountMinor: 50000, currency, monthKey, receivedAt: `${monthKey}-05`, isReceived: true, createdAt: at(monthKey),
});
const payment = (billId: string, currency: string, monthKey: string): CyclePayment => ({
  id: `${billId}-${monthKey}`, userId: 'default_user', billId, monthKey, amountMinor: 100000, currency, paidAt: at(monthKey), createdAt: at(monthKey),
});

let root: ReturnType<typeof createRoot>;
let box: HTMLElement;

/** What the Bills, Income and Month pages say. */
async function pages(more: Partial<AppData>, currency = 'BDT') {
  const empty = emptyData();
  mockApp.data = { ...empty, ...more, settings: { ...empty.settings, currency } };
  box = document.createElement('div');
  root = createRoot(box);
  await act(async () => root.render(createElement(CycleScreen)));
  const shown: Record<string, string> = {};
  for (const name of ['Bills', 'Income', 'Month']) {
    await act(async () => mockChips.get(`Section: ${name}`)!());
    shown[name] = (box.textContent ?? '').replace(/\u00a0/g, ' ');
  }
  await act(async () => root.unmount());
  return shown;
}

describe('The currency of a sum', () => {
  test.each([
    [[], 'BDT'],
    [[['USD', 5]], 'USD'],
    [[['USD', 5], ['USD', 0]], 'USD'],
    [[['USD', 0], ['EUR', 5]], 'EUR'],
    [[['USD', 0], ['USD', 0]], 'USD'],
    [[['USD', 0], ['EUR', 0]], 'BDT'],
    [[['USD', 5], ['EUR', 1]], null],
  ] as [[string, number][], string | null][])('%j is shown in %s', (parts, currency) => {
    expect(sumCurrency(parts.map(([code, amountMinor]) => ({ currency: code, amountMinor })), 'BDT')).toBe(currency);
  });
});

describe('Mixed currencies on the Cycle pages', () => {
  const rent = bill('Rent', 'BDT');
  const pay = [income('i1', 'BDT')];

  test('a month without income shows zero', async () => {
    const taka = await pages({ cycleBills: [rent] });
    expect(taka.Income).toContain('Income recorded৳0.00');
    expect(taka.Month).toContain('Shortfall after this month\'s bills · BDT৳1,000.00');
    expect((await pages({}, 'USD')).Income).toContain('Income recorded$0.00');
    expect((await pages({ cycleIncomes: [income('i2', 'USD', '2026-11')] })).Income).toContain('Income recorded৳0.00');
  });

  test.each([
    ['starts later', { createdAt: at('2027-01') }, []],
    ['is paid off', { createdAt: at('2026-06'), installmentCount: 2, completedInstallments: 2 }, ['2026-06', '2026-07']],
    ['is paused', { isPaused: true, pausedFrom: MONTH }, []],
    ['is skipped', { skippedMonths: [MONTH] }, []],
    ['has ended', { createdAt: at('2026-06'), endDate: '2026-08-31' }, []],
  ])('a bill in another currency that %s changes nothing', async (_, more, paid) => {
    const shown = await pages({ cycleBills: [rent, bill('Hosting', 'USD', more)], cycleIncomes: pay, cyclePayments: paid.map((month) => payment('Hosting', 'USD', month)) });
    expect(Object.values(shown).join()).not.toContain(MIXED);
    expect(shown.Bills).toContain('Due ৳1,000.00 · Paid ৳0.00 · Left ৳1,000.00');
    expect(shown.Bills).toContain('Total due৳1,000.00');
    expect(shown.Month).toContain('Total due this month৳1,000.00');
    expect(shown.Month).not.toContain('Different currencies');
  });

  test.each([
    ['is due', {}, []],
    ['is still owed from before', { createdAt: at('2026-10'), isPaused: true, pausedFrom: '2026-11' }, []],
    ['was paid in a month off', { skippedMonths: [MONTH] }, [MONTH]],
    ['is paid by someone else', { paidBy: 'person' as const }, []],
  ])('a bill in another currency that %s still counts as mixed', async (_, more, paid) => {
    const shown = await pages({ cycleBills: [rent, bill('Hosting', 'USD', more)], cycleIncomes: pay, cyclePayments: paid.map((month) => payment('Hosting', 'USD', month)) });
    expect(shown.Bills).toContain(`Total due${MIXED}`);
    expect(shown.Income).toContain('Income recorded৳500.00');
    expect(shown.Month).toContain('Different currencies');
  });

  test('income in two currencies stays mixed', async () => {
    const shown = await pages({ cycleBills: [rent], cycleIncomes: [...pay, income('i2', 'USD')] });
    expect(shown.Income).toContain(`Income recorded${MIXED}`);
    expect(shown.Month).toContain('Different currencies');
    expect(shown.Bills).toContain('Total due৳1,000.00');
  });

  test('a month whose bills add nothing keeps their currency', async () => {
    const shown = await pages({ cycleBills: [bill('Hosting', 'USD', { isPaused: true, pausedFrom: MONTH })] });
    expect(shown.Bills).toContain('Due $0.00 · Paid $0.00 · Left $0.00');
    expect(shown.Bills).toContain('Total due$0.00');
    expect(shown.Month).toContain('Safe to spend · USD$0.00');
  });
});
