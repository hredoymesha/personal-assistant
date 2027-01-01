import { act, createElement, useEffect, type ReactElement } from 'react';
import { sampleData, withSampleData, withoutSampleData } from '../src/domain/sample';
import { createTrashRecord } from '../src/domain/trash';
import { emptyData, type AppData, type TrashItemType } from '../src/domain/types';
import { validateAppData } from '../src/domain/validation';
import { AppProvider, useApp } from '../src/state/AppProvider';

const { JSDOM } = jest.requireActual<{ JSDOM: new () => { window: { document: Document } } }>('jsdom');
globalThis.document = new JSDOM().window.document;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { createRoot } = jest.requireActual<{ createRoot: (el: Element) => { render: (page: ReactElement) => void; unmount: () => void } }>('react-dom/client');

const mockKept = new Map<string, string>();
jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: async (key: string) => mockKept.get(key) ?? null,
  setItem: async (key: string, value: string) => { mockKept.set(key, value); },
  removeItem: async (key: string) => { mockKept.delete(key); },
  getAllKeys: async () => [...mockKept.keys()],
}));
jest.mock('expo-secure-store', () => ({}));
jest.mock('../src/services/files', () => ({ cleanOrphanedTempFiles: () => {} }));

const TODAY = '2026-12-21';
const sample = sampleData(TODAY);
const load = (d: AppData) => withSampleData(d, sampleData(TODAY));
const idsIn = (d: AppData) => Object.values({ ...d, trash: [], receiptAttachments: [] }).filter(Array.isArray).flat().map((x) => (x as { id: string }).id);

const KINDS: Record<TrashItemType, { id: string }[]> = {
  task: sample.tasks, expense: sample.expenses, goal: sample.goals, debt: sample.debts,
  wallet: sample.wallets, wallet_entry: sample.walletEntries, wallet_transfer: sample.walletTransfers,
  mess_group: sample.messGroups, mess_member: sample.messMembers, mess_meal: sample.messMeals, mess_expense: sample.messExpenses,
  daily_expense_field: sample.dailyExpenseFields, daily_expense_sheet: sample.dailyExpenseSheets, daily_expense: sample.dailyExpenseEntries,
  cycle_group: sample.cycleGroups!, cycle_bill: sample.cycleBills!, cycle_income: sample.cycleIncomes!, cycle_payment: sample.cyclePayments!,
};

describe('loading the sample while Trash still holds one of its records', () => {
  const inTrash = (kind: TrashItemType, own: boolean): AppData => {
    const record = KINDS[kind][0];
    return { ...emptyData(), trash: [createTrashRecord(kind, { ...record, sample: !own }, record.id, 'Kept')] };
  };

  it.each(Object.keys(KINDS) as TrashItemType[])('leaves the id of a deleted %s free', (kind) => {
    for (const own of [true, false]) {
      const before = inTrash(kind, own);
      const d = load(before);
      expect(validateAppData(d)).toMatchObject({ ok: true });
      expect(idsIn(d)).toHaveLength(idsIn(sample).length);
      expect(idsIn(d)).not.toContain(before.trash[0].originalId);
      expect(d.trash[0]).toBe(before.trash[0]);
      expect(withoutSampleData(d)).toEqual(own ? before : emptyData());
    }
  });

  it('takes the records that point at it along', () => {
    const d = load(inTrash('wallet', true));
    const old = sample.wallets[0].id;
    const wallet = d.wallets[0].id;
    expect(wallet).toMatch(/^sample_/);
    const linked = (x: AppData, id: string) => [
      x.expenses.filter((e) => e.walletId === id), x.walletEntries.filter((e) => e.walletId === id),
      x.walletTransfers.filter((t) => t.fromWalletId === id || t.toWalletId === id), x.messExpenses.filter((e) => e.walletId === id),
    ].map((list) => list.length);
    expect(linked(d, wallet)).toEqual(linked(sample, old));
    expect(linked(d, old)).toEqual([0, 0, 0, 0]);
  });

  it('keeps the columns of sheet entries, and receipts with their records', () => {
    const field = load(inTrash('daily_expense_field', true));
    const values = (d: AppData) => d.dailyExpenseEntries.map((e) => d.dailyExpenseFields.map((f) => e.customValues[f.id]));
    expect(values(field)).toEqual(values(sample));
    expect(field.dailyExpenseSheets[0].fieldIds).toEqual(field.dailyExpenseFields.map((f) => f.id));
    const expense = load(inTrash('expense', true));
    const receipt = expense.receiptAttachments.find((r) => r.id === 'sample_receipt_grocery')!;
    expect(expense.expenses.map((e) => e.id)).toContain(receipt.recordId);
  });

  it('gives a new id only to what is in Trash itself', () => {
    const last = sample.tasks.find((t) => t.id === 'sample_t10')!;
    const d = load({ ...emptyData(), trash: [createTrashRecord('task', last, last.id, last.title)] });
    expect(idsIn(d).filter((id) => !idsIn(sample).includes(id))).toEqual(['sample_t10_2']);
  });

  it('keeps a wallet that is still in use, also when Trash names it', () => {
    const wallet = { ...sample.wallets[0], sample: false };
    const expense = { ...sample.expenses[0], id: 'exp_1', walletId: wallet.id, sample: false };
    const before = { ...emptyData(), wallets: [wallet], trash: [createTrashRecord('expense', expense, expense.id, 'Food')] };
    const d = load(before);
    expect(d.wallets.map((w) => w.id)).toEqual(sample.wallets.map((w) => w.id));
    expect(withoutSampleData(d)).toEqual(before);
  });

  it('leaves the photo of a deleted sample record with it', () => {
    const photo = sample.receiptAttachments.find((r) => r.recordId === sample.expenses[0].id)!;
    const before = { ...inTrash('expense', false), receiptAttachments: [photo] };
    const d = load(before);
    expect(d.receiptAttachments).toContainEqual(photo);
    expect(d.receiptAttachments).toHaveLength(sample.receiptAttachments.length + 1);
    expect(d.receiptAttachments.filter((r) => r.recordId === d.expenses[0].id)).toHaveLength(1);
    expect(load(d)).toEqual(d);
    expect(withoutSampleData(d)).toEqual(emptyData());
  });

  it('finds a free id again the next time, and adds nothing twice', () => {
    const once = load(inTrash('wallet', true));
    expect(load(once)).toEqual(once);
    const second = { ...once.wallets[0], sample: false };
    const both = { ...emptyData(), trash: [...inTrash('wallet', true).trash, createTrashRecord('wallet', second, second.id, 'Second')] };
    const d = load(both);
    expect(d.wallets).toHaveLength(sample.wallets.length);
    expect(d.wallets.map((w) => w.id)).not.toContain(second.id);
    expect(withoutSampleData(d)).toEqual(both);
  });
});

describe('Restore in Trash', () => {
  let live: ReturnType<typeof useApp>;
  let root: ReturnType<typeof createRoot>;
  function Live() {
    const app = useApp();
    useEffect(() => { live = app; });
    return null;
  }
  const rest = () => act(async () => { await new Promise((done) => setTimeout(done, 20)); });
  const run = async <T,>(fn: () => T | Promise<T>) => {
    let result!: T;
    await act(async () => { result = await fn(); });
    await rest();
    return result;
  };
  const open = async () => {
    root = createRoot(document.createElement('div'));
    await act(async () => root.render(createElement(AppProvider, null, createElement(Live))));
    await rest();
  };
  const keptWalletInTrash = async () => {
    await run(() => live.loadSample());
    const wallet = live.data.wallets[0];
    await run(() => live.addExpense({ amountMinor: 5000, currency: wallet.currency, category: 'Food', note: 'mine', date: TODAY, walletId: wallet.id }));
    await run(() => live.removeSample());
    expect(live.data.wallets).toEqual([{ ...wallet, sample: false }]);
    await run(() => live.deleteExpense(live.data.expenses[0].id));
    await run(() => live.deleteWallet(wallet.id));
    expect(live.data.wallets).toEqual([]);
    return wallet;
  };

  beforeEach(async () => { mockKept.clear(); await open(); });
  afterEach(() => act(async () => root.unmount()));

  it('brings a kept sample wallet back after the sample was loaded again, and it stays when the sample goes', async () => {
    const wallet = await keptWalletInTrash();
    await run(() => live.loadSample());
    const item = live.data.trash.find((x) => x.originalId === wallet.id)!;
    expect(await run(() => live.restoreTrash(item.id))).toBeNull();
    expect(live.data.wallets).toContainEqual({ ...wallet, sample: false });
    expect(live.data.trash).not.toContainEqual(item);
    await run(() => live.removeSample());
    expect(live.data.wallets).toEqual([{ ...wallet, sample: false }]);
  });

  it('leaves no sample wallet behind when the sample goes first', async () => {
    const wallet = await keptWalletInTrash();
    await run(() => live.loadSample());
    await run(() => live.removeSample());
    expect(live.data.wallets).toEqual([]);
    expect(await run(() => live.restoreTrash(live.data.trash.find((x) => x.originalId === wallet.id)!.id))).toBeNull();
    expect(live.data.wallets).toEqual([{ ...wallet, sample: false }]);
  });

  it.each(Object.keys(KINDS) as TrashItemType[])('does not call a %s restored that is already in use', async (kind) => {
    const record = KINDS[kind][0];
    await act(async () => root.unmount());
    const both = { ...sampleData(TODAY), trash: [createTrashRecord(kind, { ...record, sample: false }, record.id, 'Kept')] };
    mockKept.set('aio.data', JSON.stringify({ ...both, receiptAttachments: [] }));
    await open();
    const before = live.data;
    expect(before.trash).toHaveLength(1);
    expect(await run(() => live.restoreTrash(before.trash[0].id))).toBe('Already in use. Nothing was restored.');
    expect(live.data).toBe(before);
    expect(live.toast).toBeNull();
  });
});
