import { sampleData } from '../src/domain/sample';
import { guardedUpdate } from '../src/state/guard';
import {
  billsLinkedToDebt, cycleBillDeleteBlocker, cycleBillRestoreBlocker, moveCycleBillToTrash, restoreCycleBill,
} from '../src/domain/cycleBillTrash';
import { createTrashRecord } from '../src/domain/trash';
import type { AppData } from '../src/domain/types';

const today = '2026-11-26';

function sample(): AppData {
  const v = guardedUpdate(sampleData(today), (d) => d);
  if (!v.ok) throw new Error(v.error);
  return v.data;
}

describe('deleting a Cycle bill', () => {
  it('rejects the old delete that left payments behind', () => {
    const result = guardedUpdate(sample(), (d) => ({
      ...d,
      cycleBills: d.cycleBills!.filter((b) => b.id !== 'sample_cbill1'),
      cycleBillOverrides: d.cycleBillOverrides!.filter((o) => o.billId !== 'sample_cbill1'),
    }));
    expect(result).toEqual({ ok: false, error: expect.stringContaining('sample_cpay1 refers to a missing bill') });
  });

  it('moves a bill with payments and month changes to Trash as one record', () => {
    const result = guardedUpdate(sample(), (d) => moveCycleBillToTrash(d, 'sample_cbill1', false));
    if (!result.ok) throw new Error(result.error);
    const d = result.data;
    expect(d.cycleBills!.some((b) => b.id === 'sample_cbill1')).toBe(false);
    expect(d.cyclePayments!.some((p) => p.billId === 'sample_cbill1')).toBe(false);
    expect(d.cycleBillOverrides!.some((o) => o.billId === 'sample_cbill1')).toBe(false);
    const item = d.trash.find((t) => t.originalId === 'sample_cbill1')!;
    expect(item.itemType).toBe('cycle_bill');
    expect(item.subtitle).toBe('BDT - 2 payments');
    expect(d.cyclePayments!.some((p) => p.id === 'sample_cpay2')).toBe(true);
  });

  it('brings the payments and month changes back on restore', () => {
    const before = sample();
    const deleted = guardedUpdate(before, (d) => moveCycleBillToTrash(d, 'sample_cbill1', false));
    if (!deleted.ok) throw new Error(deleted.error);
    const item = deleted.data.trash.find((t) => t.originalId === 'sample_cbill1')!;
    expect(cycleBillRestoreBlocker(deleted.data, item)).toBeNull();
    const restored = guardedUpdate(deleted.data, (d) => restoreCycleBill(d, item));
    if (!restored.ok) throw new Error(restored.error);
    expect(restored.data.cyclePayments!.map((p) => p.id).sort()).toEqual(before.cyclePayments!.map((p) => p.id).sort());
    const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);
    expect([...restored.data.cycleBillOverrides!].sort(byId)).toEqual([...before.cycleBillOverrides!].sort(byId));
    expect(restored.data.trash).toEqual(before.trash);
  });

  it('still restores an older Trash record that holds only the bill', () => {
    const d = moveCycleBillToTrash(sample(), 'sample_cbill4', false);
    const bill = sample().cycleBills!.find((b) => b.id === 'sample_cbill4')!;
    const legacy = { ...d, trash: [createTrashRecord('cycle_bill', bill, bill.id, bill.name)] };
    const restored = guardedUpdate(legacy, (x) => restoreCycleBill(x, legacy.trash[0]));
    expect(restored.ok && restored.data.cycleBills!.some((b) => b.id === 'sample_cbill4')).toBe(true);
  });

  it('refuses while a payment sits in a closed month', () => {
    const d = sample();
    const closedMonth = '2026-09';
    const withOldPayment: AppData = {
      ...d,
      cycleMonths: [{ id: 'm', userId: 'default_user', monthKey: closedMonth, isClosed: true }],
      cyclePayments: [...d.cyclePayments!, { ...d.cyclePayments![0], id: 'old_pay', monthKey: closedMonth }],
    };
    expect(cycleBillDeleteBlocker(withOldPayment, 'sample_cbill1')).toContain(`Reopen ${closedMonth}`);
    expect(cycleBillDeleteBlocker(withOldPayment, 'sample_cbill4')).toBeNull();
  });

  it('refuses to restore into a month that was closed after the delete', () => {
    const deleted = moveCycleBillToTrash(sample(), 'sample_cbill1', false);
    const item = deleted.trash.find((t) => t.originalId === 'sample_cbill1')!;
    const monthKey = today.slice(0, 7);
    const closed: AppData = {
      ...deleted,
      cycleMonths: [...deleted.cycleMonths!, { id: 'm', userId: 'default_user', monthKey, isClosed: true }],
    };
    expect(cycleBillRestoreBlocker(closed, item)).toContain(`${monthKey} is closed. Reopen it`);
  });

  it('deletes the linked debt too when asked, and restores only after the debt is back', () => {
    const result = guardedUpdate(sample(), (d) => moveCycleBillToTrash(d, 'sample_cbill2', true));
    if (!result.ok) throw new Error(result.error);
    expect(result.data.debts.some((debt) => debt.id === 'sample_d2')).toBe(false);
    const billItem = result.data.trash.find((t) => t.itemType === 'cycle_bill')!;
    expect(cycleBillRestoreBlocker(result.data, billItem)).toContain('Restore the linked debt first');
  });

  describe('when the linked debt was deleted for good', () => {
    const deleted = () => moveCycleBillToTrash(sample(), 'sample_cbill2', true);
    const billItem = (d: AppData) => d.trash.find((t) => t.itemType === 'cycle_bill')!;
    const withoutDebt = (d: AppData): AppData => ({ ...d, trash: d.trash.filter((t) => t.itemType !== 'debt') });

    it('brings the bill back without a link, with its payments', () => {
      const before = sample();
      const d = withoutDebt(deleted());
      expect(cycleBillRestoreBlocker(d, billItem(d))).toBeNull();
      const restored = guardedUpdate(d, (x) => restoreCycleBill(x, billItem(d)));
      if (!restored.ok) throw new Error(restored.error);
      const bill = before.cycleBills!.find((b) => b.id === 'sample_cbill2')!;
      expect(restored.data.cycleBills!.find((b) => b.id === bill.id)).toEqual({ ...bill, linkedDebtId: null });
      expect(restored.data.cyclePayments).toHaveLength(before.cyclePayments!.length);
      expect(restored.data.debts.some((debt) => debt.id === 'sample_d2')).toBe(false);
      expect(restored.data.trash).toEqual(before.trash);
    });

    it('treats a debt that is past its 30 days in Trash the same way', () => {
      const d = deleted();
      const old: AppData = { ...d, trash: d.trash.map((t) => (t.itemType === 'debt' ? { ...t, deletedAt: '2026-01-01T00:00:00.000Z' } : t)) };
      expect(cycleBillRestoreBlocker(old, billItem(old))).toBeNull();
      expect(guardedUpdate(old, (x) => restoreCycleBill(x, billItem(old))).ok).toBe(true);
    });

    it('keeps the link once the debt is back', () => {
      const d = deleted();
      const debt = sample().debts.find((x) => x.id === 'sample_d2')!;
      const back: AppData = { ...withoutDebt(d), debts: [...d.debts, debt] };
      expect(restoreCycleBill(back, billItem(d)).cycleBills!.find((b) => b.id === 'sample_cbill2')!.linkedDebtId).toBe('sample_d2');
    });
  });

  it('puts the bill back between the older and newer ones', () => {
    const d = sample();
    const made = (id: string, day: string) => ({ ...d.cycleBills!.find((b) => b.id === 'sample_cbill1')!, id, createdAt: `2026-11-${day}T04:00:00.000Z` });
    const three: AppData = { ...d, cyclePayments: [], cycleBillOverrides: [], cycleBills: [made('one', '01'), made('two', '02'), made('three', '03')] };
    for (const id of ['one', 'two', 'three']) {
      const deleted = moveCycleBillToTrash(three, id, false);
      const item = deleted.trash.find((t) => t.originalId === id)!;
      expect(restoreCycleBill(deleted, item).cycleBills!.map((b) => b.id)).toEqual(['one', 'two', 'three']);
    }
  });

  it('keeps the linked debt when only the bill is deleted', () => {
    const result = guardedUpdate(sample(), (d) => moveCycleBillToTrash(d, 'sample_cbill2', false));
    expect(result.ok && result.data.debts.some((debt) => debt.id === 'sample_d2')).toBe(true);
  });

  it('lists bills that still point at a debt', () => {
    expect(billsLinkedToDebt(sample(), 'sample_d2').map((b) => b.id)).toEqual(['sample_cbill2']);
    expect(billsLinkedToDebt(sample(), 'sample_d1')).toEqual([]);
  });
});
