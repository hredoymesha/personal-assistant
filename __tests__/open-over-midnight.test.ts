import { act, createElement, type FunctionComponent, type ReactElement } from 'react';
import CycleScreen from '../src/app/cycle';
import { chooseMessRange, messRangeOn } from '../src/domain/mess';
import { emptyData, type AppData } from '../src/domain/types';
import DailyExpenseSheet from '../src/ui/DailyExpenseSheet';
import Mess from '../src/ui/Mess';

const { JSDOM } = jest.requireActual<{ JSDOM: new () => { window: { document: Document } } }>('jsdom');
globalThis.document = new JSDOM().window.document;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { createRoot } = jest.requireActual<{ createRoot: (el: Element) => { render: (page: ReactElement) => void; unmount: () => void } }>('react-dom/client');

type FieldProps = { label: string; value: string; onChangeText: (text: string) => void };
type ChipsProps = { label?: string; options: readonly string[]; onChange: (option: string) => void };
type ButtonProps = { label: string; accessibilityLabel?: string; onPress: (e: object) => void };
const mockFields = new Map<string, FieldProps>();
const mockButtons = new Map<string, ButtonProps>();
const mockApp: Record<string, unknown> = {};

jest.mock('react-native', () => ({
  ...jest.requireActual('react-native-web'),
  Pressable: (props: ButtonProps) => { mockButtons.set(props.accessibilityLabel ?? '', props); return null; },
}));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: ({ children }: { children: unknown }) => children, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('../src/state/AppProvider', () => ({ useApp: () => mockApp }));
jest.mock('../src/services/files', () => ({}));
jest.mock('../src/services/reminders', () => ({}));
jest.mock('../src/services/cycleExport', () => ({}));
jest.mock('../src/services/expenseSheetFiles', () => ({}));
jest.mock('../src/ui/ReceiptAttachments', () => ({ ReceiptAttachments: () => null }));
jest.mock('../src/ui/components', () => ({
  ...jest.requireActual('../src/ui/components'),
  Screen: ({ children }: { children: unknown }) => children,
  Field: (props: FieldProps) => { mockFields.set(props.label, props); return null; },
  Button: (props: ButtonProps) => { mockButtons.set(props.accessibilityLabel ?? props.label, props); return null; },
  Chips: ({ label, options, onChange }: ChipsProps) => {
    for (const option of options) mockButtons.set(`${label}: ${option}`, { label: option, onPress: () => onChange(option) });
    return null;
  },
}));

const at = '2026-10-02T04:00:00.000Z';
const own: AppData = {
  ...emptyData(),
  messGroups: [{ id: 'g', name: 'Home', currency: 'BDT', createdAt: at }],
  messMembers: [{ id: 'm1', groupId: 'g', name: 'Me', isSelf: true, contactId: null, createdAt: at }],
  messMeals: [{ id: 'old', groupId: 'g', memberId: 'm1', date: '2026-12-30', halfMealUnits: 2, createdAt: at }],
  messExpenses: [{ id: 'nov', groupId: 'g', amountMinor: 100, date: '2026-11-05', category: 'Food', note: '', payerMemberId: 'm1', walletId: 'w', allocationMode: 'equal', mealRangeStart: null, mealRangeEnd: null, allocations: [{ memberId: 'm1', amountMinor: 100 }], createdAt: at }],
  wallets: [{ id: 'w', name: 'Cash', currency: 'BDT', openingBalanceMinor: 0, createdAt: at }],
  cycleBills: [{ id: 'b', userId: 'default_user', name: 'Rent', expectedAmountMinor: 100000, currency: 'BDT', dueDay: 10, payee: '', isVariable: false, isPaused: false, autopay: false, completedInstallments: 0, paidBy: 'self', createdAt: at }],
  dailyExpenseSheets: [{ id: 's', name: 'Daily', currency: 'BDT', fieldIds: [], createdAt: at }],
} as unknown as AppData;

let root: ReturnType<typeof createRoot>;
let box: HTMLElement;
let page: [FunctionComponent<any>, object?];
const draw = () => act(async () => { mockFields.clear(); mockButtons.clear(); root.render(createElement(...page)); });
const open = (day: string, ...shown: typeof page) => { mockApp.today = day; page = shown; return draw(); };
const day = (today: string) => { mockApp.today = today; return draw(); };
const value = (label: string) => mockFields.get(label)?.value;
const type = async (label: string, text: string) => { await act(async () => mockFields.get(label)!.onChangeText(text)); await draw(); };
const press = async (label: string) => { await act(async () => mockButtons.get(label)!.onPress({ nativeEvent: {} })); await draw(); };

const MEALS = 'Meals - whole or half, e.g. 2.5', DATE = 'Date - YYYY-MM-DD', AMOUNT = 'Amount - BDT', FROM = 'From - YYYY-MM-DD', THROUGH = 'Through - YYYY-MM-DD', RECEIVED = 'Received date - YYYY-MM-DD';

beforeEach(() => {
  for (const key of Object.keys(mockApp)) delete mockApp[key];
  Object.assign(mockApp, { status: 'ready', data: own, addMessMeal: jest.fn(async () => null), addMessExpense: jest.fn(async () => null), addCycleIncome: jest.fn(async () => null), addCyclePayment: jest.fn(async () => null), addDailyExpenseEntry: jest.fn(async () => null) });
  box = document.createElement('div');
  root = createRoot(box);
});
afterEach(() => act(async () => root.unmount()));

describe('Mess left open over midnight', () => {
  const none = { openExpenseId: null };
  const saved = () => (mockApp.addMessMeal as jest.Mock).mock.calls.at(-1)[0];

  test('a new meal gets the new day and the report reaches it', async () => {
    await open('2026-12-30', Mess, none);
    await day('2026-12-31');
    expect([value(DATE), value(FROM), value(THROUGH)]).toEqual(['2026-12-31', '2026-12-01', '2026-12-31']);
    await day('2027-01-01');
    expect([value(DATE), value(FROM), value(THROUGH)]).toEqual(['2027-01-01', '2027-01-01', '2027-01-01']);
    await type(MEALS, '1');
    await press('Record meals');
    expect(saved().date).toBe('2027-01-01');
  });

  test('a meal being typed keeps its day until it is saved', async () => {
    await open('2026-12-30', Mess, none);
    await type(MEALS, '1');
    await day('2026-12-31');
    await type(MEALS, '1.5');
    expect(value(DATE)).toBe('2026-12-30');
    await press('Record meals');
    expect(saved().date).toBe('2026-12-30');
    expect(value(DATE)).toBe('2026-12-31');
  });

  test('Today moves a meal being typed to the new day', async () => {
    await open('2026-12-30', Mess, none);
    await type(MEALS, '1');
    await day('2026-12-31');
    await press('Today');
    expect(value(DATE)).toBe('2026-12-31');
    await type(MEALS, '');
    await day('2027-01-01');
    expect(value(DATE)).toBe('2027-01-01');
  });

  test('chosen dates stay', async () => {
    await open('2026-12-30', Mess, none);
    await type(DATE, '2026-12-05');
    await type(THROUGH, '2026-12-20');
    await day('2027-01-01');
    expect([value(DATE), value(FROM), value(THROUGH)]).toEqual(['2026-12-05', '2026-12-01', '2026-12-20']);
  });

  test('the month of an older expense stays', async () => {
    await open('2026-12-31', Mess, { openExpenseId: 'nov' });
    await day('2027-01-01');
    expect([value(FROM), value(THROUGH)]).toEqual(['2026-11-01', '2026-11-30']);
  });

  test('an open expense form is split by the days it was opened with', async () => {
    await open('2026-12-31', Mess, none);
    await press('＋ Add mess expense');
    await type(AMOUNT, '10');
    await day('2027-01-01');
    expect(box.textContent).toContain('Uses meal counts from 2026-12-01 to 2026-12-31.');
    await press('Save expense');
    expect((mockApp.addMessExpense as jest.Mock).mock.calls[0][0]).toMatchObject({ mealRangeStart: '2026-12-01', mealRangeEnd: '2026-12-31', allocations: [{ memberId: 'm1', amountMinor: 1000 }] });
  });

  test('an expense form opened later, or a range changed in it, goes by the new day', async () => {
    await open('2026-12-30', Mess, none);
    await day('2026-12-31');
    await press('＋ Add mess expense');
    expect(box.textContent).toContain('Uses meal counts from 2026-12-01 to 2026-12-31.');
    await day('2027-01-01');
    await type(FROM, '2026-12-15');
    expect(box.textContent).toContain('Uses meal counts from 2026-12-15 to 2027-01-01.');
  });

  test('a start chosen by hand lets the end move on', () => {
    const chosen = chooseMessRange('2026-12-30', { start: '2026-12-15', end: '2026-12-30' });
    expect(messRangeOn('2027-01-02', chosen)).toEqual({ start: '2026-12-15', end: '2027-01-02' });
    expect(chooseMessRange('2026-12-30', { start: '2026-12-01', end: '2026-12-30' })).toEqual({ start: null, end: null });
  });
});

describe('Cycle left open over midnight', () => {
  const section = (name: string) => press(`Section: ${name}`);

  test('goes to the new month, where a bill is then paid', async () => {
    await open('2026-12-31', CycleScreen);
    expect(box.textContent).toContain('Bills for 2026-12');
    await day('2027-01-01');
    expect(box.textContent).toContain('Bills for 2027-01');
    await press('Pay Rent');
    await press('Confirm Payment');
    expect((mockApp.addCyclePayment as jest.Mock).mock.calls[0][0]).toMatchObject({ monthKey: '2027-01' });
  });

  test('stays on a month that was chosen', async () => {
    await open('2026-12-31', CycleScreen);
    await press('← Prev');
    await day('2027-01-01');
    expect(box.textContent).toContain('Bills for 2026-11');
    await press('Next →');
    await press('Next →');
    expect(box.textContent).toContain('Bills for 2027-01');
    await day('2027-02-01');
    expect(box.textContent).toContain('Bills for 2027-02');
  });

  test('a payment of the old month is not carried into the new one', async () => {
    await open('2026-12-31', CycleScreen);
    await press('Pay Rent');
    expect(box.textContent).toContain('Pay: Rent');
    await day('2027-01-01');
    expect(box.textContent).not.toContain('Pay: Rent');
  });

  test('a first tap on Close month does not count for the new month', async () => {
    await open('2026-12-31', CycleScreen);
    await section('Month');
    await press('Close month - lock');
    expect(mockButtons.has('Tap again to lock')).toBe(true);
    await day('2027-01-01');
    expect(mockButtons.has('Tap again to lock')).toBe(false);
  });

  test('income starts with today each time and keeps the day while it is typed', async () => {
    await open('2026-12-29', CycleScreen);
    await section('Income');
    await day('2026-12-30');
    await press('＋ Add income');
    expect(value(RECEIVED)).toBe('2026-12-30');
    await type(RECEIVED, '2026-12-05');
    await press('＋ Add income');
    await day('2026-12-31');
    expect(value(RECEIVED)).toBe('2026-12-05');
    await type(AMOUNT, '100');
    await press('Save Income');
    await press('＋ Add income');
    expect(value(RECEIVED)).toBe('2026-12-31');
  });

  test('an income form of the old month closes with it, one of a chosen month stays', async () => {
    await open('2026-12-31', CycleScreen);
    await section('Income');
    await press('＋ Add income');
    await day('2027-01-01');
    expect(value(RECEIVED)).toBeUndefined();
    await press('← Prev');
    await press('＋ Add income');
    await day('2027-02-01');
    expect(value(RECEIVED)).toBe('2027-01-01');
  });

  test('income being typed for the coming month stays when that month begins', async () => {
    await open('2026-12-31', CycleScreen);
    await section('Income');
    await press('Next →');
    await press('＋ Add income');
    await type(AMOUNT, '100');
    await day('2027-01-01');
    expect(value(AMOUNT)).toBe('100');
    expect(box.textContent).toContain('Income for 2027-01');
  });
});

describe('Daily sheet left open over midnight', () => {
  test('a marked range moves on, typed dates stay', async () => {
    await open('2026-12-31', DailyExpenseSheet);
    await press('Filter Last 7 days');
    await day('2027-01-01');
    expect([value('From'), value('To')]).toEqual(['2026-12-26', '2027-01-01']);
    await press('Filter This month');
    await day('2027-01-02');
    expect([value('From'), value('To')]).toEqual(['2027-01-01', '2027-01-02']);
    await type('From', '2026-12-10');
    await day('2027-01-03');
    expect([value('From'), value('To')]).toEqual(['2026-12-10', '2027-01-02']);
    await press('Filter All dates');
    await day('2027-01-04');
    expect([value('From'), value('To')]).toEqual(['', '']);
  });

  test('a new entry gets the new day, one being typed keeps its own', async () => {
    const DAY = 'Date - YYYY-MM-DD or Bengali digits';
    const saved = () => (mockApp.addDailyExpenseEntry as jest.Mock).mock.calls.at(-1)[0].date;
    await open('2026-12-31', DailyExpenseSheet);
    await day('2027-01-01');
    expect(value(DAY)).toBe('2027-01-01');
    await type(AMOUNT, '50');
    await day('2027-01-02');
    await press('Add entry');
    expect([saved(), value(DAY)]).toEqual(['2027-01-01', '2027-01-02']);
    await type(DAY, '2026-12-05');
    await day('2027-01-03');
    expect(value(DAY)).toBe('2026-12-05');
  });
});
