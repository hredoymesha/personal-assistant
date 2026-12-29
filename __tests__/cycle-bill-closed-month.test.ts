import { computeMonthSummary, type CycleBill, type CyclePayment } from '../src/domain/cycle';
import { cycleBillDeleteBlocker, cycleBillRestoreBlocker, moveCycleBillToTrash, restoreCycleBill } from '../src/domain/cycleBillTrash';
import { emptyData, type AppData } from '../src/domain/types';

const userId = 'default_user';
const bill = (id: string, more: Partial<CycleBill> = {}): CycleBill => ({
  id, userId, name: id, expectedAmountMinor: 5000, currency: 'BDT', dueDay: 10, isPaused: false, completedInstallments: 0,
  createdAt: '2026-10-02T04:00:00.000Z', ...more,
} as CycleBill);
const payment = (billId: string, monthKey: string): CyclePayment => ({
  id: `${billId}-${monthKey}`, userId, billId, monthKey, amountMinor: 5000, currency: 'BDT', paidAt: `${monthKey}-05T04:00:00.000Z`, createdAt: `${monthKey}-05T04:00:00.000Z`,
});
const withClosed = (months: string[], more: Partial<AppData>): AppData => ({
  ...emptyData(), ...more, cycleMonths: months.map((monthKey) => ({ id: monthKey, userId, monthKey, isClosed: true })),
});
const dueIn = (d: AppData, monthKey: string) => computeMonthSummary(
  monthKey, userId, d.cycleBills ?? [], d.cyclePayments ?? [], [], d.cycleMonths ?? [], null, '2026-12-29', d.cycleBillOverrides,
).totalDueBillsMinor;

describe('a bill that counts in a closed month', () => {
  it.each<[string, Partial<CycleBill>]>([
    ['is unpaid', {}],
    ['was paid by someone else', { paidBy: 'person', payerName: 'Karim' }],
    ['carries an older unpaid month into a skipped one', { skippedMonths: ['2026-11'] }],
    ['is paused after that month', { isPaused: true, pausedFrom: '2026-12' }],
  ])('cannot be deleted when it %s', (_name, more) => {
    const d = withClosed(['2026-11'], { cycleBills: [bill('rent', more)] });
    expect(cycleBillDeleteBlocker(d, 'rent')).toBe('This bill counts in 2026-11, which is closed. Reopen 2026-11 before deleting the bill.');
  });

  it('names every closed month at once, oldest first', () => {
    const d = withClosed(['2026-12', '2026-10', '2026-11'], { cycleBills: [bill('rent')] });
    expect(cycleBillDeleteBlocker(d, 'rent')).toBe('This bill counts in 2026-10, 2026-11 and 2026-12, which are closed. Reopen them before deleting the bill.');
    expect(cycleBillRestoreBlocker(d, moveCycleBillToTrash(d, 'rent', false).trash[0])).toBe('2026-10, 2026-11 and 2026-12 are closed. Reopen them first to restore this bill.');
  });

  it('gives the number of months when there are more than three', () => {
    const months = ['2026-10', '2026-11', '2026-12', '2027-01', '2027-03'];
    const d = withClosed(months, { cycleBills: [bill('rent')] });
    expect(cycleBillDeleteBlocker(d, 'rent')).toBe('This bill counts in 5 months from 2026-10 to 2027-03, which are closed. Reopen them before deleting the bill.');
    expect(cycleBillRestoreBlocker(d, moveCycleBillToTrash(d, 'rent', false).trash[0])).toBe('5 months from 2026-10 to 2027-03 are closed. Reopen them first to restore this bill.');
  });

  it('can be deleted once the month is open again', () => {
    const d = withClosed(['2026-11'], { cycleBills: [bill('rent')] });
    expect(cycleBillDeleteBlocker({ ...d, cycleMonths: [] }, 'rent')).toBeNull();
    expect(cycleBillDeleteBlocker({ ...d, cycleMonths: [{ ...d.cycleMonths![0], isClosed: false }] }, 'rent')).toBeNull();
  });

  it('cannot come back from Trash into a month closed since', () => {
    const open = withClosed([], { cycleBills: [bill('rent')] });
    const deleted = moveCycleBillToTrash(open, 'rent', false);
    expect(cycleBillRestoreBlocker(deleted, deleted.trash[0])).toBeNull();
    const closed = { ...deleted, cycleMonths: withClosed(['2026-11'], {}).cycleMonths };
    expect(cycleBillRestoreBlocker(closed, closed.trash[0])).toBe('2026-11 is closed. Reopen it first to restore this bill.');
  });
});

describe('a bill that a closed month does not count', () => {
  const free: [string, CycleBill, CyclePayment[]][] = [
    ['added later', bill('gym', { createdAt: '2026-12-02T04:00:00.000Z' }), []],
    ['skipped in every month so far', bill('club', { skippedMonths: ['2026-10', '2026-11'] }), []],
    ['paid off before', bill('plan', { installmentCount: 1, completedInstallments: 1 }), [payment('plan', '2026-10')]],
  ];

  it.each(free)('can still be deleted and restored: %s', (_name, own, payments) => {
    const d = withClosed(['2026-11'], { cycleBills: [bill('rent'), own], cyclePayments: payments });
    expect(cycleBillDeleteBlocker(d, own.id)).toBeNull();
    const deleted = moveCycleBillToTrash(d, own.id, false);
    expect(dueIn(deleted, '2026-11')).toBe(dueIn(d, '2026-11'));
    expect(cycleBillRestoreBlocker(deleted, deleted.trash[0])).toBeNull();
    expect(dueIn(restoreCycleBill(deleted, deleted.trash[0]), '2026-11')).toBe(dueIn(d, '2026-11'));
  });

  it('is not held back by a month another user closed', () => {
    const d = withClosed(['2026-11'], { cycleBills: [bill('rent')] });
    expect(cycleBillDeleteBlocker({ ...d, cycleMonths: [{ ...d.cycleMonths![0], userId: 'other' }] }, 'rent')).toBeNull();
  });
});
