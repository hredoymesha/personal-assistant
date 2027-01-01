import { act, createElement, type ReactElement } from 'react';
import CycleScreen from '../src/app/cycle';
import { sumCurrencies, sumCurrency, type CycleBill, type CycleIncome, type CyclePayment } from '../src/domain/cycle';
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
async function pages(more: Partial<AppData>, currency = 'BDT', press?: string) {
  const empty = emptyData();
  mockApp.data = { ...empty, ...more, settings: { ...empty.settings, currency } };
  box = document.createElement('div');
  root = createRoot(box);
  await act(async () => root.render(createElement(CycleScreen)));
  const button = [...box.querySelectorAll('button, [role=button]')].find((el) => press && el.textContent === press);
  if (button) await act(async () => (button as HTMLElement).click());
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
    expect(shown.Month).toMatch(/bills · BDT৳500\.00.*bills · USD\$[12],000\.00/);
  });

  test('income in two currencies stays mixed', async () => {
    const shown = await pages({ cycleBills: [rent], cycleIncomes: [...pay, income('i2', 'USD')] });
    expect(shown.Income).toContain(`Income recorded${MIXED}`);
    expect(shown.Month).toMatch(/bills · BDT৳500\.00.*Safe to spend · USD\$500\.00/);
    expect(shown.Bills).toContain('Total due৳1,000.00');
  });

  test('a month whose bills add nothing keeps their currency', async () => {
    const shown = await pages({ cycleBills: [bill('Hosting', 'USD', { isPaused: true, pausedFrom: MONTH })] });
    expect(shown.Bills).toContain('Due $0.00 · Paid $0.00 · Left $0.00');
    expect(shown.Bills).toContain('Total due$0.00');
    expect(shown.Month).toContain('Safe to spend · USD$0.00');
  });
});

describe('The Month page with more than one currency', () => {
  const month = async (cycleIncomes: CycleIncome[], cycleBills: CycleBill[], more: Partial<AppData> = {}, currency = 'BDT') =>
    (await pages({ cycleIncomes, cycleBills, ...more }, currency)).Month;
  const sums = (text: string) => [...text.matchAll(/(Safe to spend|Shortfall after this month's bills) · ([A-Z]{3})(\D*[\d,]+\.\d\d)/g)].map((m) => `${m[1].split(' ')[0]} ${m[2]} ${m[3]}`);

  test('enough of one and too little of the other', async () => {
    const text = await month([income('i1', 'BDT'), income('i2', 'USD')], [bill('Rent', 'BDT', { expectedAmountMinor: 10000 }), bill('Hosting', 'USD', { expectedAmountMinor: 70000 })]);
    expect(sums(text)).toEqual(['Safe BDT ৳400.00', 'Shortfall USD $200.00']);
    expect(text).toMatch(/Income৳500\.00New bills৳100\.00Carry-in৳0\.00.*Safe to spend৳400\.00.*Income\$500\.00New bills\$700\.00.*Shortfall\$200\.00/);
    expect(text).not.toContain(MIXED);
    expect(text.match(/Month status/g)).toHaveLength(1);
  });

  test('income in one currency does not pay a bill in the other', async () => {
    expect(sums(await month([income('i1', 'USD')], [bill('Rent', 'BDT')]))).toEqual(['Shortfall BDT ৳1,000.00', 'Safe USD $500.00']);
    expect(sums(await month([income('i1', 'BDT')], [bill('Hosting', 'USD')]))).toEqual(['Safe BDT ৳500.00', 'Shortfall USD $1,000.00']);
  });

  test('money paid and money carried in stay in their own currency', async () => {
    const text = await month([income('i1', 'BDT')], [bill('Rent', 'BDT'), bill('Hosting', 'USD', { createdAt: at('2026-11') })], { cyclePayments: [payment('Hosting', 'USD', MONTH)] });
    expect(text).toMatch(/Carry-in৳0\.00Total due this month৳1,000\.00Paid this month৳0\.00.*Cash after your payments৳500\.00Unpaid bills৳1,000\.00/);
    expect(text).toMatch(/Carry-in\$1,000\.00Total due this month\$2,000\.00Paid this month\$1,000\.00.*Cash after your payments-\$1,000\.00Unpaid bills\$1,000\.00/);
  });

  test('an amount changed for one month counts in its own currency', async () => {
    const cycleBillOverrides = [{ id: 'o1', userId: 'default_user', billId: 'Hosting', monthKey: MONTH, expectedAmountMinor: 30000, createdAt: at(MONTH) }];
    expect(sums(await month([income('i1', 'BDT'), income('i2', 'USD')], [bill('Rent', 'BDT'), bill('Hosting', 'USD')], { cycleBillOverrides }))).toEqual(['Shortfall BDT ৳500.00', 'Safe USD $200.00']);
  });

  test('the month on screen is the one added up', async () => {
    const before = await pages({ cycleIncomes: [income('i1', 'BDT', '2026-11'), income('i2', 'USD', '2026-11')], cycleBills: [bill('Rent', 'BDT'), bill('Hosting', 'USD')] }, 'BDT', '← Prev');
    expect(sums(before.Month)).toEqual(['Safe BDT ৳500.00', 'Safe USD $500.00']);
  });

  test('the default currency comes first, the others by name', async () => {
    expect(sumCurrencies([{ currency: 'USD', amountMinor: 1 }, { currency: 'EUR', amountMinor: 1 }, { currency: 'GBP', amountMinor: 0 }, { currency: 'BDT', amountMinor: 1 }], 'BDT')).toEqual(['BDT', 'EUR', 'USD']);
    expect(sumCurrencies([], 'BDT')).toEqual(['BDT']);
    expect(sums(await month([income('i1', 'BDT'), income('i2', 'EUR'), income('i3', 'USD')], [], {}, 'USD'))).toEqual(['Safe USD $500.00', 'Safe BDT ৳500.00', 'Safe EUR €500.00']);
  });

  test('one currency is shown once', async () => {
    expect(sums(await month([income('i1', 'BDT')], [bill('Rent', 'BDT'), bill('Hosting', 'USD', { createdAt: at('2027-01') })]))).toEqual(['Shortfall BDT ৳500.00']);
  });
});
