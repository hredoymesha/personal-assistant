import { sampleData } from '../src/domain/sample';
import { emptyData, type AppData } from '../src/domain/types';
import { hasOwnRecords } from '../src/services/autoBackup';

jest.mock('@react-native-async-storage/async-storage', () => ({ getItem: jest.fn(), setItem: jest.fn(), removeItem: jest.fn() }));

type List = Exclude<{ [K in keyof AppData]-?: NonNullable<AppData[K]> extends unknown[] ? K : never }[keyof AppData], undefined>;
const LISTS = (Object.keys(emptyData()) as (keyof AppData)[]).filter((key): key is List => Array.isArray(emptyData()[key]));
/** These can be left over once the user's own records are gone. */
const NOT_COUNTED: List[] = [
  'dailyExpenseFields', 'cycleGroups', 'cycleBillOverrides', 'cycleMonths', 'cycleMonthLockEvents', 'trash', 'receiptAttachments',
];

const sample = sampleData('2026-12-30');
const withOne = (key: List, record: object): AppData => ({ ...sample, [key]: [...(sample[key] ?? []), record] });

describe('own records for the automatic backup', () => {
  it.each(LISTS)('counts an own record in %s next to sample data', (key) => {
    expect(hasOwnRecords(withOne(key, { id: 'own_1' }))).toBe(!NOT_COUNTED.includes(key));
  });

  it.each(LISTS)('does not take a sample record in %s for an own one', (key) => {
    expect(hasOwnRecords({ ...emptyData(), [key]: [{ id: 'sample_1', sample: true }] })).toBe(false);
  });

  it('leaves out everything that can stay behind, all of it at once', () => {
    const left = NOT_COUNTED.reduce<AppData>((d, key) => ({ ...d, [key]: [{ id: `left_${key}` }] }), emptyData());
    expect(hasOwnRecords(left)).toBe(false);
  });
});

describe('own photos on sample records', () => {
  const photos = sample.receiptAttachments.map((receipt) => ({ ...receipt, id: 'receipt_1' }));
  const attached = (photo: (typeof photos)[number]) => ({ ...sample, receiptAttachments: [...sample.receiptAttachments, photo] });

  it.each(photos.map((photo) => [photo.recordType, photo] as const))('counts one on a %s', (_type, photo) => {
    expect(hasOwnRecords(attached(photo))).toBe(true);
  });

  it('does not count the photos of the sample itself', () => {
    expect(photos).toHaveLength(10);
    expect(hasOwnRecords(sample)).toBe(false);
  });

  it('does not count one whose record is in Trash or gone', () => {
    const photo = photos.find((p) => p.recordType === 'expense')!;
    const expense = sample.expenses.find((e) => e.id === photo.recordId)!;
    const gone = { ...attached(photo), expenses: sample.expenses.filter((e) => e !== expense) };
    const inTrash: AppData = {
      ...gone,
      trash: [{ id: 'trash_1', itemType: 'expense', originalId: expense.id, title: 'Food', data: expense, deletedAt: '2026-12-30T10:00:00.000Z' }],
    };
    expect(hasOwnRecords(gone)).toBe(false);
    expect(hasOwnRecords(inTrash)).toBe(false);
  });
});
