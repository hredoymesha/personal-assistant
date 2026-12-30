import { createElement } from 'react';
import Home from '../src/app/index';
import { hasRecords, hasSampleData, sampleData, withoutSampleData, withSampleData } from '../src/domain/sample';
import { emptyData, type AppData } from '../src/domain/types';

const { renderToStaticMarkup } = jest.requireActual<{ renderToStaticMarkup: (page: unknown) => string }>('react-dom/server');
const TODAY = '2026-12-27';
let mockData = emptyData();
jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual('react-native-web').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('../src/state/AppProvider', () => ({ useApp: () => ({ status: 'ready', today: '2026-12-27', data: mockData }) }));
jest.mock('../src/ui/AutoBackup', () => ({ BackupWarning: () => null }));
jest.mock('../src/ui/CommandEntry', () => ({ CommandEntry: () => null }));
jest.mock('../src/ui/EmergencySOS', () => ({ EmergencySOSButton: () => null, EmergencySOSRow: () => null }));
jest.mock('../src/ui/Reminders', () => ({ InAppReminders: () => null }));

type List = Exclude<{ [K in keyof AppData]-?: NonNullable<AppData[K]> extends unknown[] ? K : never }[keyof AppData], undefined>;
const LISTS = (Object.keys(emptyData()) as (keyof AppData)[]).filter((key): key is List => Array.isArray(emptyData()[key]));
/** Lists that alone leave Home without anything to show. */
const NOTHING_TO_SHOW: List[] = ['syncedContacts', 'dailyExpenseFields', 'cycleMonthLockEvents', 'trash', 'receiptAttachments'];

const only = (key: List, record: object = { id: 'own_1' }): AppData => ({ ...emptyData(), [key]: [record] });
function home(data: AppData) {
  mockData = data;
  const page = renderToStaticMarkup(createElement(Home));
  return { empty: page.includes('Nothing here yet'), sample: page.includes('You are viewing sample data') };
}

describe('Home without records', () => {
  it('says so to a new user, with the button for sample data', () => {
    expect(home(emptyData())).toEqual({ empty: true, sample: false });
    expect(renderToStaticMarkup(createElement(Home))).toContain('Load sample data');
  });

  it.each(LISTS)('knows what to say with only %s', (key) => {
    expect(hasRecords(only(key))).toBe(!NOTHING_TO_SHOW.includes(key));
  });

  const sample = sampleData(TODAY);
  it.each(['wallets', 'messGroups', 'cycleBills', 'cycleIncomes', 'dailyExpenseEntries', 'tasks', 'debts'] as const)('does not say so with only %s', (key) => {
    expect(home(only(key, { ...sample[key]![0], sample: false }))).toEqual({ empty: false, sample: false });
  });

  it('says so with only contacts', () => {
    expect(home(only('syncedContacts', { ...sample.syncedContacts[0], sample: false }))).toEqual({ empty: true, sample: false });
  });
});

describe('the sample banner on Home', () => {
  const loaded = (own = emptyData()) => withSampleData(own, sampleData(TODAY));

  it('stays while any sample record is left', () => {
    const rest = { ...loaded(), tasks: [], expenses: [], goals: [], debts: [] };
    expect(home(loaded())).toEqual({ empty: false, sample: true });
    expect(home(rest)).toEqual({ empty: false, sample: true });
    expect(home(withoutSampleData(rest))).toEqual({ empty: true, sample: false });
  });

  it('is not shown together with "Nothing here yet"', () => {
    expect(home(only('syncedContacts', sampleData(TODAY).syncedContacts[0]))).toEqual({ empty: false, sample: true });
  });

  it.each(LISTS.filter((key) => key !== 'trash' && key !== 'receiptAttachments'))('sees a sample record in %s', (key) => {
    expect(hasSampleData(only(key, { id: 'sample_1', sample: true }))).toBe(true);
    expect(hasSampleData(only(key))).toBe(false);
  });

  it('goes when the sample is removed, and own records still count', () => {
    const own = only('wallets', { ...sampleData(TODAY).wallets[0], id: 'wallet_1', sample: false });
    expect(home(withoutSampleData(loaded(own)))).toEqual({ empty: false, sample: false });
  });
});
