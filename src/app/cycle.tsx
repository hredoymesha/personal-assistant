import React, { useMemo, useRef, useState } from 'react';
import { Platform, Pressable, View, useWindowDimensions } from 'react-native';
import { Text } from '../ui/Text';
import { isValidDateStr, localStampOf } from '../domain/dates';
import { formatMoney, labelAmount, normalizeDigits, parseMoney } from '../domain/money';
import { useApp } from '../state/AppProvider';
import {
  CycleBill,
  BillPaidBy,
  BillFilterType,
  MonthSummary,
  billPart,
  computeMonthSummary,
  computeGroupedMonthSheet,
  dueDatePassedThisMonth,
  filterBillStates,
  formatMonthKey,
  groupOfBill,
  hasBillStarted,
  isMonthOff,
  isMonthPaused,
  isPastLastInstallment,
  sumCurrencies,
  sumCurrency,
  DEFAULT_CYCLE_GROUP_NAMES,
} from '../domain/cycle';
import { Button, Card, Chips, ConfirmButton, EmptyState, Field, Loading, Screen, SectionTitle, useRevealInScreen } from '../ui/components';
import { ReceiptAttachments, ReceiptButton } from '../ui/ReceiptAttachments';
import { notify } from '../ui/notify';
import { exportCycleMonth } from '../services/cycleExport';
import { remindersUseSystemNotifications } from '../services/reminders';
import { MIN_TOUCH, type as typography, useTheme } from '../ui/theme';
import DailyExpenseSheet from '../ui/DailyExpenseSheet';
import { DateField } from '../ui/DateField';
import { ignoreRepeat, useSaveLock } from '../ui/useSaveLock';
import { countOf } from '../domain/plural';
import { changesMonth } from '../domain/cycleBillAmount';
import { isPaidByOther, mayBeNewPayer, repayStatusOf } from '../domain/cycleBillDebt';

const SUB_TABS = ['Bills', 'Income', 'History', 'Month'] as const;
type SubTab = (typeof SUB_TABS)[number];

/** Whole number typed in English or Bangla digits, or null. */
function wholeNumber(text: string): number | null {
  const digits = normalizeDigits(text).trim();
  return /^\d{1,3}$/.test(digits) ? Number(digits) : null;
}

export default function CycleScreen() {
  const app = useApp();
  const { c } = useTheme();
  const [subTab, setSubTab] = useState<SubTab>('Bills');
  const [mode, setMode] = useState<'cycle' | 'daily'>('cycle');

  // Month navigation: follows today's month YYYY-MM until another one is chosen
  const currentMonthKey = useMemo(() => app.today.slice(0, 7), [app.today]);
  const [chosenMonth, setChosenMonth] = useState<string | null>(null);
  if (chosenMonth === currentMonthKey) setChosenMonth(null);
  const selectedMonth = chosenMonth ?? currentMonthKey;

  const userId = 'default_user';

  const summary = useMemo(() => {
    const bills = app.data.cycleBills ?? [];
    const payments = app.data.cyclePayments ?? [];
    const incomes = app.data.cycleIncomes ?? [];
    const months = app.data.cycleMonths ?? [];
    return computeMonthSummary(selectedMonth, userId, bills, payments, incomes, months, null, app.today as any, app.data.cycleBillOverrides ?? []);
  }, [selectedMonth, userId, app.data.cycleBills, app.data.cyclePayments, app.data.cycleIncomes, app.data.cycleMonths, app.data.cycleBillOverrides, app.today]);

  if (app.status === 'loading') {
    return (
      <Screen title="Money Cycle">
        <Loading />
      </Screen>
    );
  }

  function changeMonth(delta: number) {
    const [yStr, mStr] = selectedMonth.split('-');
    let y = parseInt(yStr, 10);
    let m = parseInt(mStr, 10) + delta;
    if (m > 12) {
      m = 1;
      y += 1;
    } else if (m < 1) {
      m = 12;
      y -= 1;
    }
    setChosenMonth(formatMonthKey(y, m));
  }

  return (
    <Screen title="Money Cycle">
      <Chips label="View" options={['Cycle', 'Daily sheet']} labels={{ 'Daily sheet': 'Daily sheet' }} value={mode === 'cycle' ? 'Cycle' : 'Daily sheet'} onChange={(value) => setMode(value === 'Cycle' ? 'cycle' : 'daily')} />
      {mode === 'daily' ? <DailyExpenseSheet /> : (
      <>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 16 }}>
        <Button kind="secondary" label="← Prev" onPress={() => changeMonth(-1)} />
        <View style={{ alignItems: 'center' }}>
          <Text style={[typography.cardTitle, { color: c.text }]}>{selectedMonth}</Text>
          <Text style={[typography.caption, { color: summary.isClosed ? c.danger : c.primary, fontWeight: '600', textAlign: 'center' }]}>
            {summary.isClosed ? 'Closed · read-only' : 'Active month'}
          </Text>
        </View>
        <Button kind="secondary" label="Next →" onPress={() => changeMonth(1)} />
      </View>

      <Chips label="Section" options={SUB_TABS} value={subTab} onChange={setSubTab} />

      {subTab === 'Bills' ? (
        <BillsSection monthKey={selectedMonth} userId={userId} isClosed={summary.isClosed} />
      ) : subTab === 'Income' ? (
        <IncomeSection monthKey={selectedMonth} userId={userId} isClosed={summary.isClosed} />
      ) : subTab === 'History' ? (
        <HistorySection monthKey={selectedMonth} userId={userId} isClosed={summary.isClosed} />
      ) : (
        <MonthOverviewSection monthKey={selectedMonth} summary={summary} />
      )}
      <MonthExportCard monthKey={selectedMonth} />
      </>)}
    </Screen>
  );
}

function MonthExportCard({ monthKey }: { monthKey: string }) {
  const app = useApp();
  const { c } = useTheme();
  const [busy, setBusy] = useState(false);
  async function run(kind: 'csv' | 'excel' | 'pdf') {
    setBusy(true);
    try {
      await exportCycleMonth(kind, app.data, monthKey, app.today);
      notify('Export ready', Platform.OS === 'web' ? 'It is in your downloads.' : 'Choose where to save or share it.');
    } catch (error) {
      notify('Export failed', error instanceof Error ? error.message : 'Could not export this month.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <SectionTitle>{`Export ${monthKey}`}</SectionTitle>
      <Text style={[typography.secondary, { color: c.sub, marginBottom: 10 }]}>
        Excel and PDF include receipt photos.
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Button size="compact" label="Export CSV" style={{ flexGrow: 1, minWidth: 120 }} onPress={() => void run('csv')} disabled={busy} />
        <Button size="compact" label={busy ? 'Working…' : 'Export Excel'} style={{ flexGrow: 1, minWidth: 120 }} onPress={() => void run('excel')} disabled={busy} />
        <Button size="compact" label={busy ? 'Working…' : 'Export PDF'} style={{ flexGrow: 1, minWidth: 120 }} onPress={() => void run('pdf')} disabled={busy} />
      </View>
    </Card>
  );
}

// Bills

function BillsSection({ monthKey, userId, isClosed }: { monthKey: string; userId: string; isClosed: boolean }) {
  const { width } = useWindowDimensions();
  const compact = width < 420;
  const {
    data,
    today,
    addCycleBill,
    updateCycleBill,
    skipCycleBillMonth,
    unskipCycleBillMonth,
    pauseCycleBill,
    resumeCycleBill,
    deleteCycleBill,
    setCycleBillOverride,
    deleteCycleBillOverride,
    addCyclePayment,
    addCycleGroup,
    updateCycleGroup,
    deleteCycleGroup,
    reorderCycleGroups,
  } = useApp();
  const { c } = useTheme();
  const cur = data.settings.currency;
  const displayMoney = (amount: number, currency: string | null) => currency ? formatMoney(amount, currency) : 'Mixed currencies';

  const [openNew, setOpenNew] = useState(false);
  const [editingBill, setEditingBill] = useState<CycleBill | null>(null);
  const [showManageGroups, setShowManageGroups] = useState(false);
  // These two panels hold one month's amount, so each stays with the month it was opened in.
  const [payTarget, setPayTarget] = useState<{ bill: CycleBill; monthKey: string } | null>(null);
  const [overrideTarget, setOverrideTarget] = useState<{ bill: CycleBill; monthKey: string } | null>(null);
  const payModalBill = payTarget?.monthKey === monthKey ? payTarget.bill : null;
  const overrideBill = overrideTarget?.monthKey === monthKey ? overrideTarget.bill : null;
  const payPanelRef = useRef<React.ComponentRef<typeof View>>(null);
  const revealInScreen = useRevealInScreen();
  const [debtDeleteBill, setDebtDeleteBill] = useState<CycleBill | null>(null);

  // Filter chips state
  const [filter, setFilter] = useState<BillFilterType>('All');
  // Collapsed state per group
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const toggleGroup = (key: string) => setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }));

  const [openBills, setOpenBills] = useState<Record<string, boolean>>({});
  // A panel opens under the bill's buttons, so More closes to keep it in view.
  const closeMore = (billId: string) => setOpenBills((prev) => ({ ...prev, [billId]: false }));

  // Group creation & management states
  const [newGroupName, setNewGroupName] = useState('');
  const [groupError, setGroupError] = useState<string | null>(null);
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [editingGroupName, setEditingGroupName] = useState('');

  // New bill form, including the external-payer fields
  const [name, setName] = useState('');
  const [groupId, setGroupId] = useState<string>(''); // Default empty = No Group
  const [amountStr, setAmountStr] = useState('');
  const [dueDayStr, setDueDayStr] = useState('1');
  const [payee, setPayee] = useState('');
  const [isVariable, setIsVariable] = useState(false);
  const [autopay, setAutopay] = useState(false);
  const [installmentStr, setInstallmentStr] = useState('');
  const [paidBy, setPaidBy] = useState<BillPaidBy>('self');
  const [payerName, setPayerName] = useState('');
  const [repayDueDate, setRepayDueDate] = useState('');
  const [payerChange, setPayerChange] = useState<'' | 'name' | 'payer'>('');
  const [paidThisMonth, setPaidThisMonth] = useState<'' | 'paid' | 'unpaid'>('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, runBill] = useSaveLock();
  const [savingMonth, runMonth] = useSaveLock();
  const [savingGroup, runGroup] = useSaveLock();
  const [loadingTemplate, setLoadingTemplate] = useState(false);
  const [overrideAmount, setOverrideAmount] = useState('');
  const [overrideGroupId, setOverrideGroupId] = useState('unchanged');
  const [overrideError, setOverrideError] = useState<string | null>(null);

  // Pay modal states
  const [payAmountStr, setPayAmountStr] = useState('');
  const [payError, setPayError] = useState<string | null>(null);
  const [paying, runPayment] = useSaveLock();

  const bills = useMemo(() => (data.cycleBills ?? []).filter((b) => b.userId === userId), [data.cycleBills, userId]);
  const customGroups = useMemo(
    () => (data.cycleGroups ?? []).filter((g) => g.userId === userId).slice().sort((a, b) => a.sortOrder - b.sortOrder),
    [data.cycleGroups, userId]
  );

  async function handleLoadStarterTemplate() {
    if (customGroups.length || bills.length || loadingTemplate) return;
    setLoadingTemplate(true);
    for (const name of DEFAULT_CYCLE_GROUP_NAMES) {
      await addCycleGroup(name, userId);
    }
    setLoadingTemplate(false);
  }

  // Grouped month sheet; the month total is derived from its group subtotals
  const groupedSheet = useMemo(() => {
    return computeGroupedMonthSheet(
      monthKey,
      userId,
      data.cycleBills ?? [],
      data.cycleGroups ?? [],
      data.cyclePayments ?? [],
      data.cycleMonths ?? [],
      today as any,
      data.cycleBillOverrides ?? []
    );
  }, [monthKey, userId, data.cycleBills, data.cycleGroups, data.cyclePayments, data.cycleMonths, data.cycleBillOverrides, today]);

  /** A month before the bill, skipped, paused or after the last installment has no amount of its own to change. */
  const canChangeMonth = (bill: CycleBill) => hasBillStarted(bill, monthKey) && !isMonthOff(bill, monthKey) && !isPastLastInstallment(bill, monthKey);

  function openOverride(bill: CycleBill) {
    const existing = (data.cycleBillOverrides ?? []).find((item) => item.billId === bill.id && item.monthKey === monthKey);
    setOverrideTarget({ bill, monthKey });
    setOverrideAmount(formatMoney(existing?.expectedAmountMinor ?? bill.expectedAmountMinor, bill.currency).replace(/[^0-9.]/g, ''));
    setOverrideGroupId(existing?.groupId === undefined ? 'unchanged' : (existing.groupId ?? 'none'));
    setOverrideError(null);
  }

  function openBillEditor(billId: string) {
    // The card's bill holds this month's own amount and group; an edit starts from the recurring ones.
    const bill = bills.find((item) => item.id === billId);
    if (!bill) return;
    setEditingBill(bill);
    setOpenNew(true);
    setName(bill.name);
    setGroupId(groupOfBill(bill, customGroups)?.id ?? '');
    setAmountStr(formatMoney(bill.expectedAmountMinor, bill.currency).replace(/[^0-9.]/g, ''));
    setDueDayStr(String(bill.dueDay));
    setPayee(bill.payee);
    setIsVariable(bill.isVariable);
    setAutopay(bill.autopay);
    setInstallmentStr(bill.installmentCount == null ? '' : String(bill.installmentCount));
    setPaidBy(bill.paidBy ?? 'self');
    setPayerName(bill.payerName ?? '');
    setRepayDueDate(bill.repayDueDate ?? '');
    setPayerChange('');
    setFormError(null);
  }

  function resetBillForm() {
    setOpenNew(false);
    setEditingBill(null);
    setName('');
    setGroupId('');
    setAmountStr('');
    setDueDayStr('1');
    setPayee('');
    setIsVariable(false);
    setAutopay(false);
    setInstallmentStr('');
    setPaidBy('self');
    setPayerName('');
    setRepayDueDate('');
    setPayerChange('');
    setPaidThisMonth('');
    setFormError(null);
  }

  async function addGroup() {
    if (!newGroupName.trim()) return;
    const err = await addCycleGroup(newGroupName.trim(), userId);
    if (err) return setGroupError(err);
    setNewGroupName('');
    setGroupError(null);
  }

  async function saveGroupName(id: string) {
    const err = await updateCycleGroup(id, { name: editingGroupName });
    if (err) return setGroupError(err);
    setEditingGroupId(null);
    setGroupError(null);
  }

  async function saveOverride() {
    if (!overrideBill) return;
    const amount = parseMoney(overrideAmount, overrideBill.currency);
    if (!amount) {
      setOverrideError('Enter a valid amount for this month.');
      return;
    }
    const group = customGroups.find((item) => item.id === overrideGroupId);
    const err = await setCycleBillOverride(overrideBill.id, monthKey, {
      expectedAmountMinor: amount,
      ...(overrideGroupId === 'unchanged' ? {} : { groupId: overrideGroupId === 'none' ? null : overrideGroupId, group: group?.name ?? null }),
    });
    if (err) setOverrideError(err);
    else setOverrideTarget(null);
  }

  const oldPayer = editingBill && mayBeNewPayer(editingBill, { ...editingBill, paidBy, payerName, installmentCount: wholeNumber(installmentStr) }, monthKey)
    ? editingBill.payerName?.trim()
    : undefined;

  async function handleCreateBill() {
    setFormError(null);
    const formCurrency = editingBill?.currency ?? cur;
    const parsedAmt = parseMoney(amountStr, formCurrency);
    if (!parsedAmt) {
      setFormError('Please enter a valid amount');
      return;
    }
    const dueDay = wholeNumber(dueDayStr);
    if (!dueDay || dueDay > 31) {
      setFormError('Due day must be between 1 and 31');
      return;
    }
    const instCount = installmentStr.trim() ? wholeNumber(installmentStr) : null;
    if (installmentStr.trim() && !instCount) {
      setFormError('Installments must be between 1 and 999');
      return;
    }

    const payer = paidBy !== 'self' ? payerName.trim() : '';
    if (paidBy !== 'self' && !payer) {
      setFormError('Enter the name of who pays this bill. The debt is saved under that name.');
      return;
    }

    if (oldPayer && !payerChange) {
      setFormError('Choose whether the name was wrong or someone else pays now.');
      return;
    }

    const repayBy = paidBy !== 'self' ? repayDueDate.trim() : '';
    if (repayBy && !isValidDateStr(repayBy)) {
      setFormError('Enter the repay-by date as YYYY-MM-DD, for example 2026-12-31.');
      return;
    }

    const passedDue = !editingBill && paidBy === 'self' ? dueDatePassedThisMonth(dueDay, today) : null;
    if (passedDue && !paidThisMonth) {
      setFormError(`This month's bill was due ${passedDue}. Choose whether it is already paid.`);
      return;
    }

    const matchedGroup = customGroups.find((g) => g.id === groupId);
    const err = editingBill
      ? await updateCycleBill(editingBill.id, {
        name: name.trim(),
        groupId: groupId || undefined,
        group: matchedGroup ? matchedGroup.name : undefined,
        expectedAmountMinor: parsedAmt,
        dueDay,
        payee: payee.trim(),
        isVariable,
        autopay,
        installmentCount: instCount,
        paidBy,
        payerName: payer || null,
        repayDueDate: repayBy || null,
      }, monthKey, payerChange === 'payer')
      : await addCycleBill({
        userId,
        name: name.trim(),
        groupId: groupId ? groupId : undefined,
        group: matchedGroup ? matchedGroup.name : undefined,
        expectedAmountMinor: parsedAmt,
        currency: cur,
        dueDay,
        payee: payee.trim(),
        isVariable,
        isPaused: false,
        autopay,
        installmentCount: instCount,
        paidBy,
        payerName: payer || null,
        repayDueDate: repayBy || null,
      }, { paidThisMonth: Boolean(passedDue) && paidThisMonth === 'paid' });

    if (err) {
      setFormError(err);
    } else {
      resetBillForm();
    }
  }

  async function handleRecordPayment(bill: CycleBill, remainingMinor: number) {
    setPayError(null);
    // The bill's own currency: the default may have changed since the bill was made.
    const parsed = payAmountStr.trim() ? parseMoney(payAmountStr, bill.currency) : remainingMinor;
    if (parsed === null || parsed <= 0) {
      setPayError('Please enter a valid payment amount');
      return;
    }
    if (parsed > remainingMinor) {
      setPayError(remainingMinor === 0
        ? 'Nothing is left to pay on this bill this month.'
        : `That is more than the ${displayMoney(remainingMinor, bill.currency)} still due.${canChangeMonth(bill) ? ' If this month\'s bill was higher, use More > "Change this month" first.' : ''}`);
      return;
    }

    const err = await addCyclePayment({
      userId,
      billId: bill.id,
      monthKey,
      amountMinor: parsed,
      currency: bill.currency,
      paidAt: new Date().toISOString(),
    });

    if (err) {
      setPayError(err);
    } else {
      setPayTarget(null);
      setPayAmountStr('');
    }
  }

  const overridePanel = overrideBill && canChangeMonth(overrideBill) ? (
    <Card style={{ borderColor: c.primary, borderWidth: 1, marginTop: 12 }}>
      <Text style={[typography.cardTitle, { color: c.text, marginBottom: 4 }]}>
        Change this bill for {monthKey}
      </Text>
      <Text style={[typography.caption, { color: c.sub, marginBottom: 8 }]}>
        Changes only this month. Other months stay as they are.
      </Text>
      <Field label={`Amount - ${overrideBill.currency}`} value={overrideAmount} onChangeText={setOverrideAmount} keyboardType="numeric" placeholder="0.00" />
      <Chips
        label="Category for this month"
        options={['unchanged', 'none', ...customGroups.map((group) => group.id)]}
        labels={{ unchanged: 'Keep category', none: 'No category', ...Object.fromEntries(customGroups.map((group) => [group.id, group.name])) }}
        value={overrideGroupId}
        onChange={setOverrideGroupId}
      />
      {overrideError ? <Text style={[typography.caption, { color: c.danger, marginTop: 6 }]}>{overrideError}</Text> : null}
      <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap', marginTop: 10 }}>
        <Button kind="primary" label="Save this month" disabled={savingMonth} onPress={() => void runMonth(saveOverride)} size="compact" />
        <Button kind="secondary" label="Cancel" disabled={savingMonth} onPress={() => setOverrideTarget(null)} size="compact" />
        {(data.cycleBillOverrides ?? []).some((item) => item.billId === overrideBill.id && item.monthKey === monthKey && changesMonth(item)) ? (
          <Button kind="secondary" label="Use recurring bill" onPress={async () => {
            const err = await deleteCycleBillOverride(overrideBill.id, monthKey);
            if (err) setOverrideError(err);
            else setOverrideTarget(null);
          }} size="compact" />
        ) : null}
      </View>
    </Card>
  ) : null;
  const typedDueDay = wholeNumber(dueDayStr);
  const firstDueDatePassed = !editingBill && paidBy === 'self' && typedDueDay && typedDueDay <= 31
    ? dueDatePassedThisMonth(typedDueDay, today)
    : null;
  const billForm = openNew ? (
    <Card>
      <Text style={[typography.cardTitle, { color: c.text, marginBottom: 8 }]}>{editingBill ? 'Edit Recurring Bill' : 'Add Recurring Bill'}</Text>
      {editingBill ? (
        <Text style={[typography.caption, { color: c.sub, marginBottom: 8 }]}>
          Past and paid months stay as is. For one month: &quot;Change this month&quot;.
        </Text>
      ) : monthKey < today.slice(0, 7) ? (
        <Text style={[typography.caption, { color: c.sub, marginBottom: 8 }]}>
          A new bill starts in {today.slice(0, 7)}. It will not show in {monthKey}.
        </Text>
      ) : null}
      <Field label="Bill name" value={name} onChangeText={setName} placeholder="e.g. Electricity, Rent" />

      {customGroups.length > 0 ? (
        <Chips
          label="Group - user-defined or none"
          options={['no_group', ...customGroups.map((g) => g.id)]}
          labels={{ no_group: 'No Group', ...Object.fromEntries(customGroups.map((g) => [g.id, g.name])) }}
          value={groupId || 'no_group'}
          onChange={(v) => setGroupId(v === 'no_group' ? '' : v)}
        />
      ) : (
        <View style={{ marginBottom: 12 }}>
          <Text style={[typography.caption, { color: c.sub, marginBottom: 4 }]}>
            Group: <Text style={{ fontStyle: 'italic' }}>none yet. Create one in Groups.</Text>
          </Text>
        </View>
      )}

      <Field label={`Expected amount - ${editingBill?.currency ?? cur}`} value={amountStr} onChangeText={setAmountStr} keyboardType="numeric" placeholder="0.00" />
      <Chips
        label="Amount flexibility"
        options={['Fixed', 'Variable'] as const}
        value={isVariable ? 'Variable' : 'Fixed'}
        onChange={(v) => setIsVariable(v === 'Variable')}
      />
      <Chips
        label="Payment mode"
        options={['Manual', 'Autopay'] as const}
        value={autopay ? 'Autopay' : 'Manual'}
        onChange={(v) => setAutopay(v === 'Autopay')}
      />
      <Field label="Due day of month - 1 to 31" value={dueDayStr} onChangeText={setDueDayStr} keyboardType="numeric" placeholder="5" />
      <Field label="Payee / provider" value={payee} onChangeText={setPayee} placeholder="e.g. DESCO" />
      <Field label="Installments - optional, empty if it never ends" value={installmentStr} onChangeText={setInstallmentStr} keyboardType="numeric" placeholder="e.g. 12" />

      <Chips
        label="Paid by - self or external party"
        options={['self', 'person', 'lender', 'credit'] as const}
        labels={{
          self: 'Self - me',
          person: 'Person - debt linked',
          lender: 'Lender - loan linked',
          credit: 'Credit Card',
        }}
        value={paidBy}
        onChange={(v) => setPaidBy(v as BillPaidBy)}
      />

      {paidBy !== 'self' ? (
        <View style={{ gap: 8, marginTop: 4, padding: 8, backgroundColor: c.card, borderRadius: 6, borderWidth: 1, borderColor: c.border }}>
          <Text style={{ color: c.sub, fontSize: 12 }}>
            The bill counts as paid, and what you owe is added to Debts.
          </Text>
          <Field
            label="Payer / lender name"
            value={payerName}
            onChangeText={setPayerName}
            placeholder="e.g. Rahim, Amex"
          />
          <DateField label="Repay by - optional, YYYY-MM-DD" value={repayDueDate} onChange={setRepayDueDate} today={today} />
          {oldPayer ? (
            <Chips<'' | 'name' | 'payer'>
              label={`${payerName.trim()} instead of ${oldPayer}`}
              options={['name', 'payer']}
              labels={{ name: 'Fix the name', payer: `New payer from ${monthKey}` }}
              value={payerChange}
              onChange={setPayerChange}
            />
          ) : null}
        </View>
      ) : null}

      {firstDueDatePassed ? (
        <Chips<'' | 'paid' | 'unpaid'>
          label={`This month's bill was due ${firstDueDatePassed}. Is it already paid?`}
          options={['paid', 'unpaid']}
          labels={{ paid: 'Yes, already paid', unpaid: 'No, still to pay' }}
          value={paidThisMonth}
          onChange={setPaidThisMonth}
        />
      ) : null}

      {formError ? <Text style={{ color: c.danger, fontSize: 13, marginVertical: 4 }}>{formError}</Text> : null}

      <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
        <Button kind="primary" label={saving ? 'Saving...' : editingBill ? 'Save Changes' : 'Save Bill'} onPress={() => void runBill(handleCreateBill)} disabled={saving} />
        <Button kind="secondary" label="Cancel" disabled={saving} onPress={resetBillForm} />
      </View>
    </Card>
  ) : null;
  const payPanel = payModalBill ? (() => {
    const state = groupedSheet.groups.flatMap((g) => g.billStates).find((s) => s.bill.id === payModalBill.id);
    const rem = state?.remainingMinor ?? 0;
    return (
      <View ref={payPanelRef} onLayout={() => revealInScreen(payPanelRef.current)}>
        <Card style={{ borderColor: c.primary, borderWidth: 1 }}>
          <Text style={[typography.cardTitle, { color: c.text, marginBottom: 4 }]}>Pay: {payModalBill.name}</Text>
          <Text style={[typography.secondary, { color: c.sub, marginBottom: 10 }]}>
            Total Remaining for {monthKey}: {displayMoney(rem, payModalBill.currency)}
          </Text>
          <Field
            label={`Amount - ${payModalBill.currency}, partial or full`}
            value={payAmountStr}
            onChangeText={setPayAmountStr}
            keyboardType="numeric"
            placeholder={displayMoney(rem, payModalBill.currency).replace(/[^0-9.]/g, '')}
          />
          {payError ? <Text style={{ color: c.danger, fontSize: 13, marginVertical: 4 }}>{payError}</Text> : null}
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
            <Button kind="primary" label={paying ? 'Recording...' : 'Confirm Payment'} onPress={() => void runPayment(() => handleRecordPayment(payModalBill, rem))} disabled={paying} />
            <Button kind="secondary" label="Cancel" disabled={paying} onPress={() => setPayTarget(null)} />
          </View>
        </Card>
      </View>
    );
  })() : null;
  const debtDeletePanel = debtDeleteBill ? (
    <Card style={{ borderColor: c.danger, borderWidth: 1 }}>
      <Text style={{ color: c.danger, fontWeight: '700', fontSize: 15, marginBottom: 4 }}>
        Delete Bill Linked to Debt
      </Text>
      <Text style={{ color: c.text, fontSize: 13, marginBottom: 8 }}>
        {debtDeleteBill.payerName || debtDeleteBill.paidBy} paid &quot;{debtDeleteBill.name}&quot;, so you owe them {formatMoney(data.debts.find((debt) => debt.id === debtDeleteBill.linkedDebtId)?.amountMinor ?? debtDeleteBill.expectedAmountMinor, debtDeleteBill.currency)} in Debts.
      </Text>
      <Text style={{ color: c.sub, fontSize: 12, marginBottom: 12 }}>
        Keep that debt, or delete it with the bill?
      </Text>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <Button
          kind="secondary"
          label="Keep debt - bill only"
          onPress={async () => {
            await deleteCycleBill(debtDeleteBill.id, false);
            setDebtDeleteBill(null);
          }}
        />
        <Button
          kind="danger"
          label="Delete both - bill and debt"
          onPress={async () => {
            await deleteCycleBill(debtDeleteBill.id, true);
            setDebtDeleteBill(null);
          }}
        />
        <Button kind="secondary" label="Cancel" onPress={() => setDebtDeleteBill(null)} />
      </View>
    </Card>
  ) : null;
  const shownBillIds = new Set(groupedSheet.groups.flatMap((group) => (
    collapsedGroups[group.groupId ?? 'no_group'] ? [] : filterBillStates(group.billStates, filter).map((state) => state.bill.id)
  )));
  const inCard = (bill: CycleBill | null) => Boolean(bill && shownBillIds.has(bill.id));

  return (
    <View style={{ gap: 12 }}>
      <View
        style={{
          flexDirection: compact ? 'column' : 'row',
          alignItems: compact ? 'stretch' : 'center',
          columnGap: compact ? 10 : 14,
          rowGap: 10,
          flexWrap: 'wrap',
        }}>
        <SectionTitle>{`Bills for ${monthKey}`}</SectionTitle>
        {!isClosed ? (
          <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
            {!customGroups.length && !bills.length ? (
              <Button
                kind="secondary"
                label={loadingTemplate ? 'Adding categories…' : 'Add starter categories'}
                onPress={handleLoadStarterTemplate}
                disabled={loadingTemplate}
                style={{ flexShrink: 1 }}
              />
            ) : null}
            <Button
              kind="secondary"
              label={showManageGroups ? 'Close groups' : `Bill groups (${customGroups.length})`}
              onPress={() => setShowManageGroups(!showManageGroups)}
              style={{ flexShrink: 1 }}
            />
            <Button kind="primary" label="＋ New bill" onPress={() => { resetBillForm(); setOpenNew(true); }} style={{ flexShrink: 1 }} />
          </View>
        ) : null}
      </View>

      <View style={{ backgroundColor: c.card, borderColor: c.border, borderWidth: 1, borderRadius: 8, padding: compact ? 12 : 10 }}>
        <Text style={[typography.caption, { color: c.sub, lineHeight: 19, textAlign: 'left' }]}>
          <Text style={[typography.caption, { color: c.primary, fontWeight: '700' }]}>DUE</Text>: 3 days before. <Text style={[typography.caption, { color: c.danger, fontWeight: '700' }]}>OVERDUE</Text>: after the due date. {remindersUseSystemNotifications
            ? 'Notifications: Settings > Reminders.'
            : 'Show them on Home: Settings > Reminders.'}
        </Text>
      </View>

      {showManageGroups ? (
        <Card style={{ borderColor: c.primary, borderWidth: 1 }}>
          <Text style={[typography.cardTitle, { color: c.text, marginBottom: 4 }]}>Custom bill groups</Text>
          <Text style={[typography.caption, { color: c.sub, marginBottom: 10 }]}>
            Group your bills. A bill can also have no group.
          </Text>

          <View style={{ flexDirection: compact ? 'column' : 'row', gap: 8, alignItems: compact ? 'stretch' : 'center', marginBottom: 10 }}>
            <View style={{ flex: 1 }}>
              <Field
                label="New group name"
                value={newGroupName}
                onChangeText={setNewGroupName}
                placeholder="e.g. Utilities, Office"
              />
            </View>
            <Button
              kind="primary"
              label="Add group"
              size="compact"
              disabled={savingGroup}
              onPress={() => void runGroup(addGroup)}
            />
          </View>
          {groupError && !editingGroupId ? <Text style={[typography.caption, { color: c.danger, marginBottom: 6 }]}>{groupError}</Text> : null}

          {customGroups.length === 0 ? (
            <Text style={[typography.caption, { color: c.sub, fontStyle: 'italic', marginVertical: 6 }]}>
              No groups yet.
            </Text>
          ) : (
            <View style={{ gap: 6, marginTop: 4 }}>
              {customGroups.map((g, idx) => (
                <View
                  key={g.id}
                  style={{
                    flexDirection: compact ? 'column' : 'row',
                    alignItems: compact ? 'stretch' : 'center',
                    justifyContent: 'space-between',
                    paddingVertical: 6,
                    borderBottomWidth: idx < customGroups.length - 1 ? 1 : 0,
                    borderColor: c.border,
                  }}>
                  {editingGroupId === g.id ? (
                    <View style={{ flex: 1, gap: 6 }}>
                      <View style={{ flexDirection: 'row' }}>
                        <Field inline label="Group name" value={editingGroupName} onChangeText={setEditingGroupName} />
                      </View>
                      {groupError ? <Text style={[typography.caption, { color: c.danger }]}>{groupError}</Text> : null}
                      <View style={{ flexDirection: 'row', gap: 6 }}>
                        <Button
                          kind="primary"
                          label="Save"
                          size="compact"
                          disabled={savingGroup}
                          onPress={() => void runGroup(() => saveGroupName(g.id))}
                        />
                        <Button kind="secondary" label="Cancel" size="compact" onPress={() => { setEditingGroupId(null); setGroupError(null); }} />
                      </View>
                    </View>
                  ) : (
                    <>
                      <Text style={[typography.secondary, { color: c.text, fontWeight: '600', flex: 1, marginBottom: compact ? 6 : 0 }]} numberOfLines={2}>{g.name}</Text>
                      <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center', flexWrap: 'wrap', justifyContent: compact ? 'flex-start' : 'flex-end' }}>
                        {idx > 0 ? (
                          <Button
                            kind="secondary"
                            label="↑"
                            accessibilityLabel={`Move ${g.name} up`}
                            size="compact"
                            onPress={() => {
                              const ids = customGroups.map((x) => x.id);
                              const tmp = ids[idx];
                              ids[idx] = ids[idx - 1];
                              ids[idx - 1] = tmp;
                              void reorderCycleGroups(ids);
                            }}
                          />
                        ) : null}

                        {idx < customGroups.length - 1 ? (
                          <Button
                            kind="secondary"
                            label="↓"
                            accessibilityLabel={`Move ${g.name} down`}
                            size="compact"
                            onPress={() => {
                              const ids = customGroups.map((x) => x.id);
                              const tmp = ids[idx];
                              ids[idx] = ids[idx + 1];
                              ids[idx + 1] = tmp;
                              void reorderCycleGroups(ids);
                            }}
                          />
                        ) : null}
                        <Button
                          kind="secondary"
                          label="✎"
                          accessibilityLabel={`Rename ${g.name}`}
                          size="compact"
                          onPress={() => {
                            setEditingGroupId(g.id);
                            setGroupError(null);
                            setEditingGroupName(g.name);
                          }}
                        />
                        <ConfirmButton
                          label="×"
                          accessibilityLabel={`Delete group ${g.name}`}
                          size="compact"
                          confirmLabel={(() => {
                            const linkedCount = bills.filter((b) => groupOfBill(b, customGroups)?.id === g.id).length;
                            return linkedCount > 0
                              ? `${countOf(linkedCount, 'bill')} will become ungrouped. Tap to delete`
                              : 'Tap to delete group';
                          })()}
                          onConfirm={() => deleteCycleGroup(g.id)}
                        />
                      </View>
                    </>
                  )}
                </View>
              ))}
            </View>
          )}
        </Card>
      ) : null}

      {/* A bill's panel opens inside its card, where the tap was; here only while that card is hidden. */}
      {inCard(overrideBill) ? null : overridePanel}
      {inCard(editingBill) ? null : billForm}
      {inCard(payModalBill) ? null : payPanel}
      {inCard(debtDeleteBill) ? null : debtDeletePanel}

      <View style={{ marginVertical: 2 }}>
        <Chips
          label="Filter status"
          options={['All', 'Unpaid', 'Paid', 'Overdue', 'Carried'] as const}
          value={filter}
          onChange={(v) => setFilter(v as BillFilterType)}
        />
      </View>

      {groupedSheet.groups.every((g) => g.billStates.length === 0) ? (
        bills.length ? (
          <EmptyState title={`No bills in ${monthKey}`} hint="A bill shows from the month you add it." />
        ) : (
          <EmptyState title="No bills found" hint="Add recurring bills to track them here." />
        )
      ) : (
        <View style={{ gap: 12 }}>
          {groupedSheet.groups.every((group) => filterBillStates(group.billStates, filter).length === 0) ? (
            <Text style={[typography.secondary, { color: c.sub, textAlign: 'center' }]}>No {filter.toLowerCase()} bills in {monthKey}</Text>
          ) : null}
          {groupedSheet.groups.map((group) => {
            const groupKey = group.groupId ?? 'no_group';
            const isCollapsed = Boolean(collapsedGroups[groupKey]);
            const visibleBills = filterBillStates(group.billStates, filter);
            const groupCurrency = sumCurrency(group.billStates.map(billPart), data.settings.currency);

            if (group.billStates.length === 0 || (filter !== 'All' && visibleBills.length === 0)) {
              return null;
            }

            return (
              <Card key={groupKey} style={{ gap: 10 }}>
                <Pressable
                  accessibilityRole="button"
                  aria-expanded={!isCollapsed}
                  onPress={() => toggleGroup(groupKey)}
                  style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: MIN_TOUCH, opacity: pressed ? 0.7 : 1 })}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 6, flexWrap: 'wrap' }}>
                      <Text style={[typography.cardTitle, { color: c.text, flexShrink: 1, minWidth: 0 }]}>{group.groupName}</Text>
                      <Text style={[typography.caption, { color: c.sub, lineHeight: 19 }]}>{countOf(group.billStates.length, 'bill')}</Text>
                    </View>
                    <Text style={[typography.caption, { color: c.sub }]}>
                      {labelAmount('Due', displayMoney(group.totalDueMinor, groupCurrency))} · {labelAmount('Paid', displayMoney(group.totalPaidMinor, groupCurrency))} · {labelAmount('Left', displayMoney(group.totalRemainingMinor, groupCurrency))}
                    </Text>
                    {group.totalPaidExternalMinor > 0 ? (
                      <Text style={[typography.caption, { color: c.sub }]}>
                        {labelAmount('You', displayMoney(group.totalPaidSelfMinor, groupCurrency))} · {labelAmount('Others', displayMoney(group.totalPaidExternalMinor, groupCurrency))}
                      </Text>
                    ) : null}
                  </View>
                  <Text aria-hidden style={{ color: c.primary, fontSize: 13 }}>{isCollapsed ? '▼' : '▲'}</Text>
                </Pressable>

                {!isCollapsed ? (
                  visibleBills.length === 0 ? (
                    <Text style={[typography.caption, { color: c.sub, fontStyle: 'italic', paddingVertical: 4 }]}>
                      No bills match filter &quot;{filter}&quot; in this group.
                    </Text>
                  ) : (
                    <View>
                      {visibleBills.map((st) => {
                        const { bill, status, totalDueMinor, totalPaidMinor, remainingMinor, carryInMinor, computedDueDate } = st;
                        const isOverdue = status === 'overdue';
                        const isPaid = status === 'paid';
                        const paused = isMonthPaused(bill, monthKey);
                        const skipped = !paused && isMonthOff(bill, monthKey);
                        const pastPlan = isPastLastInstallment(bill, monthKey);
                        const isExternal = isPaidByOther(bill);
                        const recurring = bills.find((item) => item.id === bill.id) ?? bill;
                        const linkedDebt = bill.linkedDebtId ? data.debts.find((debt) => debt.id === bill.linkedDebtId) : undefined;
                        // An older month may have had another payer; only today's payer needs a debt.
                        const debtMissing = !linkedDebt && isPaidByOther(recurring) && bill.linkedDebtId === recurring.linkedDebtId;
                        const canEdit = !isClosed && status !== 'completed';
                        const showMore = Boolean(openBills[bill.id]);

                        return (
                          <View
                            key={bill.id}
                            style={{ borderTopColor: c.border, borderTopWidth: 1, paddingVertical: 12, gap: 6 }}>
                            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                              <View style={{ flex: 1 }}>
                                <Text style={[typography.cardTitle, { color: c.text }]}>{bill.name}</Text>
                                <Text style={[typography.caption, { color: c.sub }]}>
                                  Due {computedDueDate} · {bill.payee || 'No payee'}
                                </Text>
                              </View>
                              <View style={{ alignItems: 'flex-end' }}>
                                <Text style={[typography.secondary, { color: isOverdue ? c.danger : c.text, fontWeight: '700' }]}>
                                  {formatMoney(totalDueMinor, bill.currency)}
                                </Text>
                                <Text style={{
                                  color: isPaid ? c.success : isOverdue ? c.danger : status === 'paused' || status === 'skipped' ? c.sub : c.primary,
                                  fontSize: 12,
                                  fontWeight: '600',
                                }}>
                                  {status.toUpperCase()}
                                </Text>
                              </View>
                            </View>

                            {totalPaidMinor > 0 && remainingMinor > 0 ? (
                              <Text style={[typography.caption, { color: c.sub }]}>
                                {labelAmount('Paid', formatMoney(totalPaidMinor, bill.currency))} · {labelAmount('Left', formatMoney(remainingMinor, bill.currency))}
                              </Text>
                            ) : null}

                            {isExternal ? (
                              <View style={{ backgroundColor: c.chip, padding: 8, borderRadius: 8, gap: 2 }}>
                                <Text style={[typography.caption, { color: c.sub }]}>
                                  Paid by {bill.payerName || bill.paidBy}{linkedDebt ? ` · repay: ${repayStatusOf(linkedDebt)}` : debtMissing ? ` · repay: ${bill.repayStatus ?? 'unpaid'}` : ''}
                                </Text>
                                {linkedDebt || debtMissing ? (
                                  <Text style={[typography.caption, { color: linkedDebt ? c.sub : c.danger }]}>
                                    {linkedDebt
                                      ? `${formatMoney(linkedDebt.paidMinor, linkedDebt.currency)} repaid of ${formatMoney(linkedDebt.amountMinor, linkedDebt.currency)}, in the Debts list`
                                      : 'No debt for this in Debts. Edit and save the bill to add it.'}
                                  </Text>
                                ) : null}
                              </View>
                            ) : null}

                            {carryInMinor > 0 ? (
                              <View style={{ backgroundColor: c.chip, padding: 8, borderRadius: 8 }}>
                                <Text style={[typography.caption, { color: c.sub }]}>
                                  Includes {formatMoney(carryInMinor, bill.currency)} unpaid from earlier months
                                </Text>
                              </View>
                            ) : null}

                            {bill.isPaused && bill.pausedFrom && status !== 'completed' ? (
                              <Text style={[typography.caption, { color: c.sub }]}>
                                Paused from {bill.pausedFrom}. No cost until you resume.
                              </Text>
                            ) : null}

                            {skipped && carryInMinor > 0 ? (
                              <Text style={[typography.caption, { color: c.sub }]}>
                                This month is skipped. Only the older unpaid money is due.
                              </Text>
                            ) : null}

                            <View style={{ flexDirection: 'row', gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
                              {canEdit && remainingMinor > 0 ? (
                                <Button
                                  label="Pay"
                                  accessibilityLabel={`Pay ${bill.name}`}
                                  size="compact"
                                  onPress={() => {
                                    setPayAmountStr(formatMoney(remainingMinor, bill.currency).replace(/[^0-9.]/g, ''));
                                    setPayTarget({ bill, monthKey });
                                    closeMore(bill.id);
                                  }}
                                />
                              ) : null}
                              {!isClosed && totalPaidMinor > 0 && remainingMinor <= 0 ? (
                                <ReceiptButton recordType="cycle_bill" recordId={bill.id} name={bill.name} />
                              ) : null}
                              {canEdit && skipped ? (
                                <Button
                                  kind={remainingMinor > 0 ? 'secondary' : 'primary'}
                                  label="Undo skip"
                                  accessibilityLabel={`Undo skip for ${bill.name}`}
                                  size="compact"
                                  onPress={ignoreRepeat(() => unskipCycleBillMonth(bill.id, monthKey))}
                                />
                              ) : null}
                              {canEdit && paused ? (
                                <Button
                                  kind={remainingMinor > 0 ? 'secondary' : 'primary'}
                                  label="Resume"
                                  accessibilityLabel={`Resume ${bill.name}`}
                                  size="compact"
                                  onPress={ignoreRepeat(() => resumeCycleBill(bill.id, monthKey))}
                                />
                              ) : null}
                              {canEdit ? (
                                <Button
                                  kind="secondary"
                                  label="Edit"
                                  accessibilityLabel={`Edit bill ${bill.name}`}
                                  size="compact"
                                  onPress={() => { closeMore(bill.id); openBillEditor(bill.id); }}
                                />
                              ) : null}
                              <Button
                                kind="secondary"
                                label={showMore ? 'More ▲' : 'More ▼'}
                                accessibilityLabel={`More for ${bill.name}`}
                                expanded={showMore}
                                size="compact"
                                onPress={() => setOpenBills((prev) => ({ ...prev, [bill.id]: !showMore }))}
                              />
                            </View>

                            {showMore ? (
                              <View style={{ backgroundColor: c.bg, borderColor: c.border, borderWidth: 1, borderRadius: 10, padding: 12, gap: 8 }}>
                                <Text style={[typography.caption, { color: c.sub }]}>
                                  {labelAmount('Expected', formatMoney(st.expectedAmountMinor, bill.currency))} · {labelAmount('Paid', formatMoney(totalPaidMinor, bill.currency))} · {labelAmount('Left', formatMoney(remainingMinor, bill.currency))}
                                </Text>
                                <Text style={[typography.caption, { color: c.sub }]}>Repeats on day {bill.dueDay}</Text>
                                {canEdit ? (
                                  <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                                    {canChangeMonth(bill) ? (
                                      <Button
                                        kind="secondary"
                                        label="Change this month"
                                        accessibilityLabel={`Change ${bill.name} for this month`}
                                        size="compact"
                                        onPress={() => { closeMore(bill.id); openOverride(bill); }}
                                      />
                                    ) : null}
                                    {!skipped && !paused && !pastPlan && (isExternal || !totalPaidMinor) ? (
                                      <Button
                                        kind="secondary"
                                        label="Skip this month"
                                        accessibilityLabel={`Skip ${bill.name} this month`}
                                        size="compact"
                                        onPress={() => skipCycleBillMonth(bill.id, monthKey)}
                                      />
                                    ) : null}
                                    {!paused && !bill.isPaused && !pastPlan ? (
                                      <Button
                                        kind="secondary"
                                        label="Pause"
                                        accessibilityLabel={`Pause ${bill.name}`}
                                        size="compact"
                                        onPress={() => pauseCycleBill(bill.id, monthKey)}
                                      />
                                    ) : null}
                                  </View>
                                ) : null}
                                <ReceiptAttachments recordType="cycle_bill" recordId={bill.id} part="attach" />
                                {canEdit ? (
                                  <View style={{ flexDirection: 'row', borderTopColor: c.border, borderTopWidth: 1, paddingTop: 10 }}>
                                    {recurring.linkedDebtId ? (
                                      <Button
                                        kind="danger"
                                        label="Delete..."
                                        accessibilityLabel={`Delete bill ${bill.name}`}
                                        size="compact"
                                        onPress={() => { closeMore(bill.id); setDebtDeleteBill(recurring); }}
                                      />
                                    ) : (
                                      <ConfirmButton
                                        label="Delete"
                                        accessibilityLabel={`Delete bill ${bill.name}`}
                                        size="compact"
                                        confirmLabel="Tap again to delete"
                                        onConfirm={() => deleteCycleBill(bill.id)}
                                      />
                                    )}
                                  </View>
                                ) : null}
                              </View>
                            ) : null}
                            <ReceiptAttachments recordType="cycle_bill" recordId={bill.id} part="files" />
                            {editingBill?.id === bill.id ? billForm : null}
                            {payModalBill?.id === bill.id ? payPanel : null}
                            {overrideBill?.id === bill.id ? overridePanel : null}
                            {debtDeleteBill?.id === bill.id ? debtDeletePanel : null}
                          </View>
                        );
                      })}
                    </View>
                  )
                ) : null}
              </Card>
            );
          })}

          <Card style={{ borderColor: c.primary, borderWidth: 1, marginTop: 4 }}>
            {(() => {
              const monthCurrency = sumCurrency(groupedSheet.groups.flatMap((group) => group.billStates.map(billPart)), data.settings.currency);
              return (
                <>
            <Text style={[typography.cardTitle, { color: c.text, marginBottom: 8 }]}>
              Month total · {monthKey}
            </Text>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 }}>
              <Text style={[typography.secondary, { color: c.sub }]}>Total due</Text>
              <Text style={[typography.secondary, { color: c.text, fontWeight: '700' }]}>
                {displayMoney(groupedSheet.monthTotal.totalDueMinor, monthCurrency)}
              </Text>
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 2 }}>
              <Text style={[typography.secondary, { color: c.sub }]}>Total paid</Text>
              <Text style={[typography.secondary, { color: c.primary, fontWeight: '700' }]}>
                {displayMoney(groupedSheet.monthTotal.totalPaidMinor, monthCurrency)}
              </Text>
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 2, paddingLeft: 8 }}>
              <Text style={[typography.caption, { color: c.sub }]}>Paid by you</Text>
              <Text style={[typography.caption, { color: c.text, fontWeight: '600' }]}>
                {displayMoney(groupedSheet.monthTotal.totalPaidSelfMinor, monthCurrency)}
              </Text>
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4, paddingLeft: 8 }}>
              <Text style={[typography.caption, { color: c.sub }]}>Paid by others or credit</Text>
              <Text style={[typography.caption, { color: c.text, fontWeight: '600' }]}>
                {displayMoney(groupedSheet.monthTotal.totalPaidExternalMinor, monthCurrency)}
              </Text>
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 }}>
              <Text style={[typography.secondary, { color: c.sub }]}>Remaining due</Text>
              <Text style={[typography.secondary, { color: groupedSheet.monthTotal.totalRemainingMinor > 0 ? c.danger : c.sub, fontWeight: '700' }]}>
                {displayMoney(groupedSheet.monthTotal.totalRemainingMinor, monthCurrency)}
              </Text>
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: 1, borderColor: c.border, paddingTop: 6, marginTop: 4 }}>
              <Text style={[typography.secondary, { color: c.sub, fontWeight: '600' }]}>Carried to next month</Text>
              <Text style={[typography.secondary, { color: c.danger, fontWeight: '700' }]}>
                {displayMoney(groupedSheet.monthTotal.carryOutMinor, monthCurrency)}
              </Text>
            </View>
                </>
              );
            })()}
          </Card>
        </View>
      )}
    </View>
  );
}

// Income

function IncomeSection({ monthKey, userId, isClosed }: { monthKey: string; userId: string; isClosed: boolean }) {
  const { data, today, addCycleIncome, deleteCycleIncome } = useApp();
  const { c } = useTheme();
  const { width } = useWindowDimensions();
  const compact = width < 420;
  const cur = data.settings.currency;
  const displayMoney = (amount: number, currency: string | null) => currency ? formatMoney(amount, currency) : 'Mixed currencies';

  const [open, setOpen] = useState(false);
  const [source, setSource] = useState('Salary');
  const [amountStr, setAmountStr] = useState('');
  const [date, setDate] = useState(today);
  const [err, setErr] = useState<string | null>(null);
  const [saving, run] = useSaveLock();
  // When a new month begins and is shown by itself, the form of the old one closes.
  const thisMonth = today.slice(0, 7);
  const [last, setLast] = useState({ thisMonth, monthKey });
  if (last.thisMonth !== thisMonth || last.monthKey !== monthKey) {
    setLast({ thisMonth, monthKey });
    if (last.thisMonth !== thisMonth && last.monthKey !== monthKey) setOpen(false);
  }

  function openForm() {
    if (!open) setDate(today);
    setOpen(true);
  }

  const incomes = (data.cycleIncomes ?? []).filter((i) => i.userId === userId && i.monthKey === monthKey);
  const totalIncome = incomes.reduce((acc, i) => acc + i.amountMinor, 0);
  const incomeCurrency = sumCurrency(incomes, cur);

  async function handleAddIncome() {
    setErr(null);
    const parsed = parseMoney(amountStr, cur);
    if (parsed === null || parsed <= 0) {
      setErr('Please enter a valid positive income amount');
      return;
    }
    const receivedAt = date.trim();
    if (!isValidDateStr(receivedAt)) {
      setErr('Enter the received date as YYYY-MM-DD, for example 2026-11-01.');
      return;
    }

    const error = await addCycleIncome({
      userId,
      source: source.trim(),
      amountMinor: parsed,
      currency: cur,
      monthKey,
      receivedAt,
      isReceived: true,
    });

    if (error) {
      setErr(error);
    } else {
      setOpen(false);
      setAmountStr('');
    }
  }

  return (
    <View style={{ gap: 12 }}>
      <SectionTitle action={!isClosed ? <Button kind="secondary" label="＋ Add income" onPress={openForm} /> : undefined}>
        {`Income for ${monthKey}`}
      </SectionTitle>

      <Card>
        <Text style={[typography.caption, { color: c.sub }]}>Income recorded</Text>
        <Text style={[typography.pageTitle, { color: c.primary, marginTop: 4 }]}>
          {displayMoney(totalIncome, incomeCurrency)}
        </Text>
      </Card>

      {open ? (
        <Card>
          <Text style={[typography.cardTitle, { color: c.text, marginBottom: 8 }]}>Add income</Text>
          <Field label="Income source" value={source} onChangeText={setSource} placeholder="e.g. Salary, Freelance" />
          <Field label={`Amount - ${cur}`} value={amountStr} onChangeText={setAmountStr} keyboardType="numeric" placeholder="0.00" />
          <DateField label="Received date - YYYY-MM-DD" value={date} onChange={setDate} today={today} />

          {err ? <Text style={{ color: c.danger, fontSize: 13, marginVertical: 4 }}>{err}</Text> : null}

          <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
            <Button kind="primary" label={saving ? 'Saving...' : 'Save Income'} onPress={() => void run(handleAddIncome)} disabled={saving} />
            <Button kind="secondary" label="Cancel" disabled={saving} onPress={() => setOpen(false)} />
          </View>
        </Card>
      ) : null}

      {incomes.length === 0 ? (
        <EmptyState title="No income recorded" hint="Add this month's income to see how much is safe to spend." />
      ) : (
        incomes.map((inc) => (
          <Card key={inc.id}>
            <View style={{ flexDirection: compact ? 'column' : 'row', justifyContent: 'space-between', alignItems: compact ? 'stretch' : 'center', gap: 8 }}>
              <View style={{ flex: compact ? undefined : 1 }}>
                <Text style={[typography.cardTitle, { color: c.text }]}>{inc.source}</Text>
                <Text style={[typography.caption, { color: c.sub }]}>Received on {inc.receivedAt}</Text>
              </View>
              <View style={{ alignItems: compact ? 'flex-start' : 'flex-end' }}>
                <Text style={[typography.cardTitle, { color: c.primary }]}>
                  {formatMoney(inc.amountMinor, inc.currency)}
                </Text>
                {!isClosed ? (
                  <ConfirmButton label="Delete" accessibilityLabel={`Delete income ${inc.source}, ${formatMoney(inc.amountMinor, inc.currency)}`} confirmLabel="Tap again to delete" onConfirm={() => deleteCycleIncome(inc.id)} />
                ) : null}
              </View>
            </View>
            <ReceiptAttachments recordType="cycle_income" recordId={inc.id} />
          </Card>
        ))
      )}
    </View>
  );
}

// Payment history

function HistorySection({ monthKey, userId, isClosed }: { monthKey: string; userId: string; isClosed: boolean }) {
  const { data, undoCyclePayment } = useApp();
  const { c } = useTheme();
  const { width } = useWindowDimensions();
  const compact = width < 420;

  const payments = (data.cyclePayments ?? []).filter((p) => p.userId === userId && p.monthKey === monthKey);
  const billMap = useMemo(() => new Map((data.cycleBills ?? []).map((b) => [b.id, b])), [data.cycleBills]);

  return (
    <View style={{ gap: 12 }}>
      <SectionTitle>{`Payment history · ${monthKey}`}</SectionTitle>

      {payments.length === 0 ? (
        <EmptyState title="No payments made yet" hint="Payments you record will show here." />
      ) : (
        payments.map((p) => {
          const b = billMap.get(p.billId);
          return (
            <Card key={p.id}>
              <View style={{ flexDirection: compact ? 'column' : 'row', justifyContent: 'space-between', alignItems: compact ? 'stretch' : 'center', gap: 8 }}>
                <View style={{ flex: compact ? undefined : 1 }}>
                  <Text style={[typography.cardTitle, { color: c.text }]}>{b?.name ?? 'Unknown Bill'}</Text>
                  <Text style={[typography.caption, { color: c.sub }]}>Paid at {localStampOf(p.paidAt)}</Text>
                </View>
                <View style={{ alignItems: compact ? 'flex-start' : 'flex-end', gap: 4 }}>
                  <Text style={[typography.cardTitle, { color: c.primary }]}>
                    {formatMoney(p.amountMinor, p.currency)}
                  </Text>
                  {!isClosed ? (
                    <ConfirmButton
                      label="Undo Paid"
                      accessibilityLabel={`Undo payment of ${formatMoney(p.amountMinor, p.currency)} for ${b?.name ?? 'unknown bill'}`}
                      confirmLabel="Tap again to undo"
                      onConfirm={() => undoCyclePayment(p.id)}
                    />
                  ) : null}
                </View>
              </View>
              <ReceiptAttachments recordType="cycle_payment" recordId={p.id} />
            </Card>
          );
        })
      )}
    </View>
  );
}

// Month overview

function MonthSums({ currency, summary }: { currency: string; summary: MonthSummary }) {
  const { width } = useWindowDimensions();
  const compact = width < 420;
  const { c } = useTheme();
  const displayMoney = (amount: number) => formatMoney(amount, currency);
  const rowStyle = {
    flexDirection: compact ? ('column' as const) : ('row' as const),
    justifyContent: 'space-between' as const,
    gap: compact ? 2 : 0,
  };

  return (
    <>
      <Card style={{ backgroundColor: c.card, borderColor: summary.safeToSpendMinor >= 0 ? c.primary : c.danger, borderWidth: 2 }}>
        <Text style={[typography.secondary, { color: c.sub, fontWeight: '600' }]}>
          {summary.safeToSpendMinor >= 0
            ? `Safe to spend · ${currency}`
            : `Shortfall after this month's bills · ${currency}`}
        </Text>
        <Text style={[typography.pageTitle, {
          color: summary.safeToSpendMinor >= 0 ? c.primary : c.danger,
          fontSize: 34,
          lineHeight: 44,
          letterSpacing: -0.5,
          marginTop: 4,
        }]}>
          {displayMoney(Math.abs(summary.safeToSpendMinor))}
        </Text>
        <Text style={[typography.caption, { color: c.sub, marginTop: 4 }]}>
          {summary.safeToSpendMinor >= 0
            ? "Income minus all of this month's bills, paid or not, including ones you owe someone for."
            : "Income is lower than this month's total due."}
        </Text>
      </Card>

      <Card>
        <View style={{ gap: 8 }}>
          <View style={rowStyle}>
            <Text style={[typography.secondary, { color: c.text }]}>Income</Text>
            <Text style={[typography.secondary, { color: c.text, fontWeight: '700' }]}>{displayMoney(summary.totalIncomeMinor)}</Text>
          </View>
          <View style={rowStyle}>
            <Text style={[typography.secondary, { color: c.text }]}>New bills</Text>
            <Text style={[typography.secondary, { color: c.text, fontWeight: '700' }]}>{displayMoney(summary.totalExpectedBillsMinor)}</Text>
          </View>
          <View style={rowStyle}>
            <Text style={[typography.secondary, { color: c.text }]}>Carry-in</Text>
            <Text style={[typography.secondary, { color: summary.totalCarryInMinor > 0 ? c.danger : c.text, fontWeight: '700' }]}>
              {displayMoney(summary.totalCarryInMinor)}
            </Text>
          </View>
          <View style={{ height: 1, backgroundColor: c.border, marginVertical: 4 }} />
          <View style={rowStyle}>
            <Text style={[typography.secondary, { color: c.text, fontWeight: '700' }]}>Total due this month</Text>
            <Text style={[typography.secondary, { color: c.text, fontWeight: '800' }]}>{displayMoney(summary.totalDueBillsMinor)}</Text>
          </View>
          <View style={rowStyle}>
            <Text style={[typography.secondary, { color: c.primary, fontWeight: '700' }]}>Paid this month</Text>
            <Text style={[typography.secondary, { color: c.primary, fontWeight: '700' }]}>{displayMoney(summary.totalPaidBillsMinor)}</Text>
          </View>
          <View style={{ ...rowStyle, paddingLeft: 12 }}>
            <Text style={[typography.caption, { color: c.sub }]}>Paid by you</Text>
            <Text style={[typography.caption, { color: c.text, fontWeight: '600' }]}>{displayMoney(summary.totalPaidSelfMinor)}</Text>
          </View>
          <View style={{ ...rowStyle, paddingLeft: 12 }}>
            <Text style={[typography.caption, { color: c.sub }]}>Paid by others / credit</Text>
            <Text style={[typography.caption, { color: c.text, fontWeight: '600' }]}>{displayMoney(summary.totalPaidExternalMinor)}</Text>
          </View>
          <View style={rowStyle}>
            <Text style={[typography.secondary, { color: c.text }]}>Cash after your payments</Text>
            <Text style={[typography.secondary, { color: c.text, fontWeight: '700' }]}>{displayMoney(summary.availableCashMinor)}</Text>
          </View>
          <View style={rowStyle}>
            <Text style={[typography.secondary, { color: summary.totalRemainingBillsMinor > 0 ? c.danger : c.primary, fontWeight: '700' }]}>
              Unpaid bills
            </Text>
            <Text style={[typography.secondary, { color: summary.totalRemainingBillsMinor > 0 ? c.danger : c.primary, fontWeight: '800' }]}>
              {displayMoney(summary.totalRemainingBillsMinor)}
            </Text>
          </View>
          <View style={{ height: 1, backgroundColor: c.border, marginVertical: 4 }} />
          <View style={rowStyle}>
            <Text style={[typography.secondary, { color: summary.safeToSpendMinor >= 0 ? c.primary : c.danger, fontWeight: '800' }]}>
              {summary.safeToSpendMinor >= 0 ? 'Safe to spend' : 'Shortfall'}
            </Text>
            <Text style={[typography.secondary, { color: summary.safeToSpendMinor >= 0 ? c.primary : c.danger, fontWeight: '800' }]}>
              {displayMoney(Math.abs(summary.safeToSpendMinor))}
            </Text>
          </View>
        </View>
      </Card>
    </>
  );
}

function MonthOverviewSection({ monthKey, summary }: { monthKey: string; summary: MonthSummary }) {
  const { data, today, closeCycleMonth, reopenCycleMonth } = useApp();
  const { c } = useTheme();
  const [lockReason, setLockReason] = useState('');
  const cur = data.settings.currency;
  const sums = useMemo(() => {
    const currencies = sumCurrencies(summary.parts, cur);
    if (currencies.length === 1) return [{ currency: currencies[0], summary }];
    return currencies.map((currency) => ({
      currency,
      summary: computeMonthSummary(
        monthKey,
        'default_user',
        (data.cycleBills ?? []).filter((bill) => bill.currency === currency),
        data.cyclePayments ?? [],
        (data.cycleIncomes ?? []).filter((income) => income.currency === currency),
        data.cycleMonths ?? [],
        null,
        today as any,
        data.cycleBillOverrides ?? [],
      ),
    }));
  }, [summary, cur, monthKey, today, data.cycleBills, data.cyclePayments, data.cycleIncomes, data.cycleMonths, data.cycleBillOverrides]);

  return (
    <View style={{ gap: 12 }}>
      <SectionTitle>{`Month overview · ${monthKey}`}</SectionTitle>

      {sums.map((item) => <MonthSums key={item.currency} {...item} />)}

      <Card>
        <Text style={[typography.cardTitle, { color: c.text, marginBottom: 4 }]}>Month status</Text>
        <Text style={[typography.secondary, { color: c.sub, marginBottom: 10 }]}>
          {summary.isClosed
            ? 'Locked. Nothing in this month can be changed.'
            : 'Lock a finished month so nothing changes by mistake.'}
        </Text>
        <Text style={[typography.caption, { color: c.sub, marginBottom: 8 }]}>
          Anyone using this device can lock or reopen it.
        </Text>
        <Field
          label={summary.isClosed ? 'Reason for reopening - optional' : 'Lock note - optional'}
          value={lockReason}
          onChangeText={setLockReason}
          placeholder={summary.isClosed ? 'Why does this month need editing?' : 'What was reviewed?'}
          multiline
          maxLength={240}
        />
        {summary.isClosed ? (
          <ConfirmButton
            key={monthKey}
            label="Reopen month"
            confirmLabel="Tap again to reopen"
            onConfirm={() => {
              void reopenCycleMonth(monthKey, lockReason);
              setLockReason('');
            }}
          />
        ) : (
          <ConfirmButton
            key={monthKey}
            label="Close month - lock"
            confirmLabel="Tap again to lock"
            onConfirm={() => {
              void closeCycleMonth(monthKey, undefined, lockReason);
              setLockReason('');
            }}
          />
        )}
        {(() => {
          const events = (data.cycleMonthLockEvents ?? [])
            .filter((event) => event.userId === 'default_user' && event.monthKey === monthKey)
            .slice()
            .reverse();
          if (events.length === 0) return null;
          return (
            <View style={{ borderTopWidth: 1, borderTopColor: c.border, marginTop: 16, paddingTop: 12, gap: 8 }}>
              <Text style={[typography.cardTitle, { color: c.text }]}>Lock history</Text>
              {events.map((event) => (
                <View key={event.id} style={{ gap: 2 }}>
                  <Text style={{ color: c.text, fontWeight: '600' }}>
                    {event.action === 'closed' ? 'Locked' : 'Reopened'} on this device
                  </Text>
                  <Text style={[typography.caption, { color: c.sub }]}>
                    {localStampOf(event.createdAt)}
                    {event.reason ? ` · ${event.reason}` : ''}
                  </Text>
                </View>
              ))}
            </View>
          );
        })()}
      </Card>
    </View>
  );
}
