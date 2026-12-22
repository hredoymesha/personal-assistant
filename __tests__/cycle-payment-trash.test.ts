import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sampleData } from '../src/domain/sample';
import { guardedUpdate } from '../src/state/guard';
import { cyclePaymentRestoreBlocker, moveCyclePaymentToTrash, restoreCyclePayment } from '../src/domain/cycleBillTrash';
import { withoutOrphanReceipts } from '../src/domain/receiptOwners';
import type { AppData } from '../src/domain/types';

const today = '2026-11-26';

function sample(): AppData {
  const v = guardedUpdate(sampleData(today), (d) => d);
  if (!v.ok) throw new Error(v.error);
  return v.data;
}

function apply(d: AppData, fn: (x: AppData) => AppData): AppData {
  const v = guardedUpdate(d, (x) => withoutOrphanReceipts(fn(x)));
  if (!v.ok) throw new Error(v.error);
  return v.data;
}

function withInstallments(d: AppData, completed: number): AppData {
  return { ...d, cycleBills: d.cycleBills!.map((b) => b.id === 'sample_cbill1' ? { ...b, installmentCount: 6, completedInstallments: completed } : b) };
}

const bill = (d: AppData) => d.cycleBills!.find((b) => b.id === 'sample_cbill1')!;
const paymentItem = (d: AppData) => d.trash.find((t) => t.originalId === 'sample_cpay1')!;

describe('Undo Paid on a Cycle payment', () => {
  it('moves the payment to Trash and keeps its receipt', () => {
    const d = apply(sample(), (x) => moveCyclePaymentToTrash(x, 'sample_cpay1'));
    expect(d.cyclePayments!.some((p) => p.id === 'sample_cpay1')).toBe(false);
    const item = d.trash.find((t) => t.originalId === 'sample_cpay1')!;
    expect(item.itemType).toBe('cycle_payment');
    expect(item.title).toBe('Sample: Electricity Bill - ৳500.00, 2026-11');
    expect(d.receiptAttachments.some((r) => r.recordId === 'sample_cpay1')).toBe(true);
  });

  it('brings the payment and its receipt back on restore', () => {
    const before = sample();
    const deleted = apply(before, (x) => moveCyclePaymentToTrash(x, 'sample_cpay1'));
    const item = deleted.trash.find((t) => t.originalId === 'sample_cpay1')!;
    expect(cyclePaymentRestoreBlocker(deleted, item)).toBeNull();
    const restored = apply(deleted, (x) => restoreCyclePayment(x, item));
    expect(restored.cyclePayments!.find((p) => p.id === 'sample_cpay1')).toEqual(before.cyclePayments!.find((p) => p.id === 'sample_cpay1'));
    expect(restored.trash).toEqual(before.trash);
    expect(restored.receiptAttachments.some((r) => r.recordId === 'sample_cpay1')).toBe(true);
  });

  it('takes the installment off and counts it again on restore', () => {
    const deleted = apply(withInstallments(sample(), 3), (x) => moveCyclePaymentToTrash(x, 'sample_cpay1'));
    expect(bill(deleted).completedInstallments).toBe(2);
    const restored = apply(deleted, (x) => restoreCyclePayment(x, paymentItem(deleted)));
    expect(bill(restored).completedInstallments).toBe(3);
  });

  it('leaves bills without installments alone', () => {
    const deleted = apply(sample(), (x) => moveCyclePaymentToTrash(x, 'sample_cpay1'));
    expect(bill(deleted).completedInstallments).toBe(0);
    expect(bill(apply(deleted, (x) => restoreCyclePayment(x, paymentItem(deleted)))).completedInstallments).toBe(0);
  });

  it('drops the receipt only when the payment is deleted from Trash for good', () => {
    const deleted = apply(sample(), (x) => moveCyclePaymentToTrash(x, 'sample_cpay1'));
    const emptied = apply(deleted, (x) => ({ ...x, trash: [] }));
    expect(emptied.receiptAttachments.some((r) => r.recordId === 'sample_cpay1')).toBe(false);
  });

  it('refuses to restore into a closed month', () => {
    const deleted = apply(sample(), (x) => moveCyclePaymentToTrash(x, 'sample_cpay1'));
    const closed = { ...deleted, cycleMonths: [...deleted.cycleMonths!, { id: 'm2', userId: 'default_user', monthKey: '2026-11', isClosed: true, closedAt: today }] };
    expect(cyclePaymentRestoreBlocker(closed, paymentItem(deleted))).toBe('2026-11 is closed. Reopen it first to restore this payment.');
  });

  it('refuses to restore when the bill is gone or uses another currency', () => {
    const deleted = apply(sample(), (x) => moveCyclePaymentToTrash(x, 'sample_cpay1'));
    const item = paymentItem(deleted);
    const noBill = { ...deleted, cycleBills: deleted.cycleBills!.filter((b) => b.id !== 'sample_cbill1') };
    expect(cyclePaymentRestoreBlocker(noBill, item)).toBe('Restore the bill first; this payment belongs to it.');
    const usd = { ...deleted, cycleBills: deleted.cycleBills!.map((b) => b.id === 'sample_cbill1' ? { ...b, currency: 'USD' } : b) };
    expect(cyclePaymentRestoreBlocker(usd, item)).toBe('This payment is in BDT, but its bill now uses USD.');
  });

  it('is wired into the app', () => {
    const source = readFileSync(join(process.cwd(), 'src/state/AppProvider.tsx'), 'utf8');
    expect(source).toContain("mutate((curr) => moveCyclePaymentToTrash(curr, paymentId), 'Payment moved to Trash', true)");
    expect(source).toContain("case 'cycle_payment': return restoreCyclePayment(d, item);");
    expect(source).toContain('cyclePaymentRestoreBlocker(current, item)');
  });
});

describe('Trash restore errors', () => {
  it('show inside the Trash card, next to the Restore button', () => {
    const settings = readFileSync(join(process.cwd(), 'src/app/settings.tsx'), 'utf8');
    expect(settings).toContain('app.restoreTrash(item.id).then((error) => setTrashError(error ? { itemId: item.id, text: error } : null))');
    expect(settings).toContain('{trashErrorText ? <View style={{ marginBottom: 10 }}><Banner tone="danger" text={trashErrorText} /></View> : null}');
  });
});
