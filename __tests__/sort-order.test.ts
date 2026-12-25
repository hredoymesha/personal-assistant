import { mergeSelectedContacts, sortedByName } from '../src/domain/contacts';
import { newestDayFirst, sortEntriesForExport } from '../src/domain/expenseSheet';
import type { DailyExpenseEntry, SyncedContact } from '../src/domain/types';

const NAMES = ['করিম', 'কামাল', 'রহিম', 'আয়েশা', 'আয়েশা', 'Émile', 'emile', 'Emile', 'Zara', 'zara', 'Al-Amin', 'Alamin', 'Al Amin', '3 Star Shop', '10 Star Shop', "O'Neil", 'ONeil', '', ' Rafi', 'Rafi', '😀 Shop', '@office'];
const contact = (fullName: string, i: number): SyncedContact => ({ id: `contact_${i}`, fullName, phones: [], emails: [], photoUri: null, syncedAt: '2026-12-26T00:00:00Z' });
const entry = (id: string, date: string): DailyExpenseEntry => ({ id, sheetId: 's', date, amountMinor: 100, currency: 'BDT', category: 'Lunch', note: '', customValues: {} });

const contacts = [...NAMES, ...NAMES].map((name, i) => contact(name, (i * 17) % 44));
const DATES = ['2026-12-26', '2025-01-31', '2026-02-28', '2026-12-26', '1999-12-31', '2026-10-01', '2026-09-30'];
const IDS = ['daily_mj1a', 'daily_MJ1B', 'daily_mj1b', 'daily-9', 'daily_9', 'daily_10', 'x'];
const entries = Array.from({ length: 49 }, (_, i) => entry(`${IDS[i % 7]}${i % 3}`, DATES[(i * 5) % 7]));

describe('Lists sorted by name or date', () => {
  it('keeps contacts in the order localeCompare gives, equal names as they came', () => {
    const before = [...contacts];
    expect(sortedByName(contacts)).toEqual([...contacts].sort((a, b) => a.fullName.localeCompare(b.fullName)));
    expect(contacts).toEqual(before);
  });

  it('keeps an import in the same order', () => {
    expect(mergeSelectedContacts(contacts.slice(0, 22), []).merged).toEqual(sortedByName(contacts.slice(0, 22)));
  });

  it('keeps the Daily sheet and its exports in the same order', () => {
    expect(newestDayFirst(entries)).toEqual([...entries].sort((a, b) => b.date.localeCompare(a.date)));
    expect(sortEntriesForExport(entries)).toEqual([...entries].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)));
  });

  it('works on empty and single lists', () => {
    expect(sortedByName([])).toEqual([]);
    expect(newestDayFirst([])).toEqual([]);
    expect(sortEntriesForExport([entries[0]])).toEqual([entries[0]]);
  });

  it('does not compare pair by pair with localeCompare', () => {
    const spy = jest.spyOn(String.prototype, 'localeCompare');
    sortedByName(contacts);
    newestDayFirst(entries);
    sortEntriesForExport(entries);
    const calls = spy.mock.calls.length;
    spy.mockRestore();
    expect(calls).toBe(0);
  });
});
