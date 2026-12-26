import { router } from 'expo-router';
import { useMemo } from 'react';
import { Pressable, View, useWindowDimensions } from 'react-native';
import { Text } from '../ui/Text';
import { isOverdueTask, monthTotals, goalProgress, recentExpenses, tasksDueOn, upcomingTasks, netDebt, trackedExpensesForTotals } from '../domain/summaries';
import { formatMoney, sumMinor } from '../domain/money';
import { computeMonthSummary } from '../domain/cycle';
import { walletBalance } from '../domain/wallets';
import { countOf } from '../domain/plural';
import { useApp } from '../state/AppProvider';
import { Banner, Button, Card, EmptyState, FoldRow, Loading, ProgressBar, Screen } from '../ui/components';
import { BackupWarning } from '../ui/AutoBackup';
import { CommandEntry } from '../ui/CommandEntry';
import { EmergencySOSButton, EmergencySOSRow } from '../ui/EmergencySOS';
import { InAppReminders } from '../ui/Reminders';
import { MIN_TOUCH, space, type as typography, useTheme } from '../ui/theme';

const TASKS_SHOWN = 5;
const GOALS_SHOWN = 5;

function MetricBar({ label, value, max, color, valueLabel }: {
  label: string;
  value: number;
  max: number;
  color: string;
  valueLabel: string;
}) {
  const width = `${Math.max(0, Math.min(100, max > 0 ? (value / max) * 100 : 0))}%` as `${number}%`;
  const { c } = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
        <Text style={[typography.secondary, { color: c.text }]}>{label}</Text>
        <Text style={[typography.secondary, { color: c.sub }]}>{valueLabel}</Text>
      </View>
      <View style={{ height: 10, borderRadius: 5, overflow: 'hidden', backgroundColor: c.border }}>
        <View style={{ width, height: '100%', backgroundColor: color }} />
      </View>
    </View>
  );
}

function CardHead({ title, action, onPress }: { title: string; action: string; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 12, marginTop: -10 }}>
      <Text accessibilityRole="header" style={[typography.sectionTitle, { color: c.text }]}>{title}</Text>
      <OpenLink label={action} onPress={onPress} />
    </View>
  );
}

function OpenLink({ label, onPress }: { label: string; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Pressable accessibilityRole="button" onPress={onPress}
      style={({ pressed }) => ({ minHeight: MIN_TOUCH, justifyContent: 'center', alignSelf: 'flex-start', opacity: pressed ? 0.7 : 1 })}>
      <Text style={[typography.button, { color: c.primary }]}>{label}</Text>
    </Pressable>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 12 }}>
      <Text style={[typography.secondary, { color: c.text, flexShrink: 1, maxWidth: '100%' }]}>{label}</Text>
      <Text style={[typography.secondary, { color: c.text }]}>{value}</Text>
    </View>
  );
}

/** Long titles stop after two lines here; Tasks shows them in full. The date or time always stays readable. */
function TaskLine({ title, when }: { title: string; when: string | null }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 4, paddingVertical: 4 }}>
      <Text numberOfLines={2} style={[typography.body, { color: c.text, flexShrink: 1, maxWidth: '100%' }]}>{title}</Text>
      {when ? <Text style={[typography.body, { color: c.text }]}>· {when}</Text> : null}
    </View>
  );
}

function MoreTasks({ total }: { total: number }) {
  return total > TASKS_SHOWN ? <OpenLink label={`${total - TASKS_SHOWN} more in Tasks`} onPress={() => router.push('/tasks')} /> : null;
}

/** The total when everything is in one currency, otherwise a count: currencies are never added up. */
function totalOrCount(items: { currency: string; minor: number }[], noun: string): string {
  if (!items.length) return 'None';
  const total = items.reduce((sum, item) => sum + item.minor, 0);
  const oneCurrency = items.every((item) => item.currency === items[0].currency);
  return oneCurrency && Number.isSafeInteger(total) ? formatMoney(total, items[0].currency) : countOf(items.length, noun);
}

export default function Home() {
  const { status, data, today, loadSample } = useApp();
  const { c } = useTheme();
  const { width } = useWindowDimensions();
  const wide = width >= 640;

  const { dueToday, overdue } = useMemo(() => {
    const due = tasksDueOn(data.tasks, today);
    return { dueToday: due.filter((t) => !isOverdueTask(t, today)), overdue: due.filter((t) => isOverdueTask(t, today)).reverse() };
  }, [data.tasks, today]);
  const upcoming = useMemo(() => upcomingTasks(data.tasks, today), [data.tasks, today]);
  // Same expenses as Money's "This month", so both screens show one total.
  const monthExpenses = useMemo(
    () => trackedExpensesForTotals(data).filter((e) => e.date.startsWith(today.slice(0, 7))),
    [data, today],
  );
  const recent = useMemo(() => recentExpenses(monthExpenses), [monthExpenses]);
  const includesMess = useMemo(() => {
    const messIds = new Set(data.messExpenses.map((m) => m.id));
    return monthExpenses.some((e) => messIds.has(e.id));
  }, [monthExpenses, data.messExpenses]);
  const month = useMemo(() => Object.entries(monthTotals(monthExpenses, today)), [monthExpenses, today]);
  const isEmpty = useMemo(
    () => !data.tasks.length && !data.expenses.length && !data.goals.length && !data.debts.length,
    [data.tasks.length, data.expenses.length, data.goals.length, data.debts.length]
  );
  const hasSample = useMemo(
    () => [...data.tasks, ...data.expenses, ...data.goals, ...data.debts].some((x) => x.sample),
    [data.tasks, data.expenses, data.goals, data.debts]
  );
  const cycleSummaries = useMemo(() => {
    const bills = data.cycleBills ?? [];
    const payments = data.cyclePayments ?? [];
    const incomes = data.cycleIncomes ?? [];
    const currencies = [...new Set([...bills, ...payments, ...incomes].map((item) => item.currency))];
    return currencies.map((currency) => ({
      currency,
      summary: computeMonthSummary(
        today.slice(0, 7),
        'default_user',
        bills.filter((item) => item.currency === currency),
        payments.filter((item) => item.currency === currency),
        incomes.filter((item) => item.currency === currency),
        data.cycleMonths ?? [],
        null,
        today as any,
        data.cycleBillOverrides ?? [],
      ),
    }));
  }, [data.cycleBills, data.cyclePayments, data.cycleIncomes, data.cycleMonths, data.cycleBillOverrides, today]);
  const debtSummaries = useMemo(() => {
    const currencies = [...new Set(data.debts.map((debt) => debt.currency))];
    return currencies.map((currency) => ({ currency, ...netDebt(data, currency) }));
  }, [data]);
  const walletSummaries = useMemo(
    () => data.wallets.map((wallet) => ({ ...wallet, balanceMinor: walletBalance(data, wallet.id) })),
    [data],
  );
  const taskSummary = useMemo(() => ({
    open: data.tasks.filter((task) => !task.done && !task.deletedAt).length,
    done: data.tasks.filter((task) => task.done && !task.deletedAt).length,
    overdue: overdue.length,
  }), [data.tasks, overdue]);
  const openDebts = useMemo(() => data.debts.filter((debt) => debt.paidMinor < debt.amountMinor).length, [data.debts]);
  const incomeByCurrency = useMemo(() => {
    const totals = new Map<string, number[]>();
    for (const income of data.cycleIncomes ?? []) {
      if (income.monthKey !== today.slice(0, 7)) continue;
      totals.set(income.currency, [...(totals.get(income.currency) ?? []), income.amountMinor]);
    }
    return [...totals].map(([currency, amounts]) => ({ currency, totalMinor: sumMinor(amounts) }));
  }, [data.cycleIncomes, today]);
  const messThisMonth = useMemo(() => {
    const monthKey = today.slice(0, 7);
    const totals = new Map<string, number[]>();
    for (const expense of data.messExpenses ?? []) {
      if (!expense.date.startsWith(monthKey)) continue;
      const group = data.messGroups.find((item) => item.id === expense.groupId);
      if (!group) continue;
      totals.set(group.currency, [...(totals.get(group.currency) ?? []), expense.amountMinor]);
    }
    return [...totals].map(([currency, amounts]) => ({ currency, totalMinor: sumMinor(amounts) }));
  }, [data.messExpenses, data.messGroups, today]);

  if (status === 'loading') return <Screen title="Personal Assistant"><Loading /></Screen>;

  return (
    <Screen title="Personal Assistant" right={<EmergencySOSButton />}>
      {hasSample ? <Banner tone="info" text="You are viewing sample data. Remove it in Settings when you are finished." /> : null}
      <BackupWarning />
      <InAppReminders />

      <View style={{ flexDirection: 'row', gap: 8, marginBottom: space.lg }}>
        <Button label="＋ Task" onPress={() => router.push('/tasks')} style={{ flex: 1 }} />
        <Button label="＋ Expense" onPress={() => router.push('/money')} style={{ flex: 1 }} />
      </View>

      <CommandEntry />

      {isEmpty ? (
        <EmptyState title="Nothing here yet" hint="Add a task or expense, or load sample data to look around."
          action={<Button kind="secondary" label="Load sample data" onPress={loadSample} />} />
      ) : null}

      <View style={wide ? { flexDirection: 'row', alignItems: 'flex-start', gap: 12 } : undefined}>
        <View style={wide ? { flex: 1 } : undefined}>
          <Card>
            <CardHead title={dueToday.length ? `Today (${dueToday.length})` : 'Today'} action="Open Tasks" onPress={() => router.push('/tasks')} />
            {dueToday.length ? dueToday.slice(0, TASKS_SHOWN).map((t) => <TaskLine key={t.id} title={t.title} when={t.dueTime} />)
              : <Text style={[typography.body, { color: c.sub }]}>No tasks due today.</Text>}
            <MoreTasks total={dueToday.length} />
            {overdue.length ? (
              <View style={{ borderTopWidth: 1, borderTopColor: c.border, marginTop: 10, paddingTop: 10 }}>
                <Text style={[typography.caption, { color: c.danger, fontWeight: '700' }]}>⚠ Overdue ({overdue.length})</Text>
                {overdue.slice(0, TASKS_SHOWN).map((t) => <TaskLine key={t.id} title={t.title} when={t.dueDate} />)}
                <MoreTasks total={overdue.length} />
              </View>
            ) : null}
            <View style={{ borderTopWidth: 1, borderTopColor: c.border, marginTop: 10, paddingTop: 10 }}>
              <Text style={[typography.caption, { color: c.sub, fontWeight: '700' }]}>Next 7 days</Text>
              {upcoming.length ? upcoming.slice(0, TASKS_SHOWN).map((t) => (
                <Text key={t.id} numberOfLines={2} style={[typography.secondary, { color: c.sub, paddingTop: 6 }]}>{t.dueDate} · {t.title}</Text>
              )) : <Text style={[typography.secondary, { color: c.sub, paddingTop: 6 }]}>Nothing coming up.</Text>}
              <MoreTasks total={upcoming.length} />
            </View>
          </Card>
        </View>
        <View style={wide ? { flex: 1 } : undefined}>
          <Card>
            <CardHead title="This month" action="Open Cycle" onPress={() => router.push('/cycle')} />
            {cycleSummaries.length ? cycleSummaries.map(({ currency, summary }) => {
              const income = incomeByCurrency.find((item) => item.currency === currency)?.totalMinor ?? 0;
              const max = Math.max(income, summary.totalDueBillsMinor, summary.totalPaidBillsMinor, summary.totalRemainingBillsMinor, 1);
              return (
                <View key={currency} style={{ gap: 8, marginBottom: 6 }}>
                  {cycleSummaries.length > 1 ? <Text style={[typography.body, { color: c.text, fontWeight: '700' }]}>{currency}</Text> : null}
                  <MetricBar label="Income" value={income} max={max} color={c.primary} valueLabel={formatMoney(income, currency)} />
                  <MetricBar label="Bills due" value={summary.totalDueBillsMinor} max={max} color={c.danger} valueLabel={formatMoney(summary.totalDueBillsMinor, currency)} />
                  <MetricBar label="Paid" value={summary.totalPaidBillsMinor} max={max} color={c.success} valueLabel={formatMoney(summary.totalPaidBillsMinor, currency)} />
                  <MetricBar label="Remaining" value={summary.totalRemainingBillsMinor} max={max} color={c.sub} valueLabel={formatMoney(summary.totalRemainingBillsMinor, currency)} />
                  <Text style={[typography.secondary, { color: c.sub }]}>{summary.overdueBillsCount} overdue · {summary.activeBillsCount} active</Text>
                </View>
              );
            }) : <Text style={[typography.body, { color: c.sub }]}>Add income or bills in Cycle to see your month here.</Text>}
          </Card>

          <Card style={{ paddingVertical: 0 }}>
            <FoldRow title="Spending" value={totalOrCount(monthExpenses.map((e) => ({ currency: e.currency, minor: e.amountMinor })), 'expense')}>
              {month.length > 1 ? month.map(([cur, total]) => <Line key={cur} label={`Total ${cur}`} value={formatMoney(total, cur)} />) : null}
              {messThisMonth.map(({ currency, totalMinor }) => <Line key={`mess-${currency}`} label="All mess expenses this month" value={formatMoney(totalMinor, currency)} />)}
              {month.length ? (
                <Text style={[typography.secondary, { color: c.sub }]}>{includesMess ? 'Includes mess expenses paid from your wallets. ' : ''}Latest {recent.length} of {monthExpenses.length}:</Text>
              ) : <Text style={[typography.secondary, { color: c.sub }]}>No expenses this month.</Text>}
              {recent.map((e) => <Line key={e.id} label={`${e.date} · ${e.category}`} value={formatMoney(e.amountMinor, e.currency)} />)}
              <OpenLink label="Open Money" onPress={() => router.push('/money')} />
            </FoldRow>
            <FoldRow title="Wallets" value={totalOrCount(walletSummaries.map((w) => ({ currency: w.currency, minor: w.balanceMinor })), 'wallet')}>
              {walletSummaries.length ? walletSummaries.map((wallet) => (
                <Line key={wallet.id} label={wallet.name} value={formatMoney(wallet.balanceMinor, wallet.currency)} />
              )) : <Text style={[typography.secondary, { color: c.sub }]}>No wallets yet.</Text>}
            </FoldRow>
            <FoldRow title="Debts" value={openDebts ? `${openDebts} open` : 'None open'}>
              {debtSummaries.length ? debtSummaries.map(({ currency, owedToMe, iOwe }) => (
                <View key={currency} style={{ gap: 6 }}>
                  {debtSummaries.length > 1 ? <Text style={[typography.secondary, { color: c.text, fontWeight: '700' }]}>{currency}</Text> : null}
                  <Line label="Owed to me" value={formatMoney(owedToMe, currency)} />
                  <Line label="I owe" value={formatMoney(iOwe, currency)} />
                </View>
              )) : <Text style={[typography.secondary, { color: c.sub }]}>No open debts.</Text>}
            </FoldRow>
            <FoldRow title="Savings" value={data.goals.length ? countOf(data.goals.length, 'goal') : 'None'}>
              {data.goals.length ? data.goals.slice(0, GOALS_SHOWN).map((g) => (
                <View key={g.id} style={{ gap: 6, paddingBottom: 6 }}>
                  <Text style={[typography.secondary, { color: c.text, fontWeight: '600' }]}>{g.name}</Text>
                  <ProgressBar pct={goalProgress(g)} label={`${g.name} ${goalProgress(g)} percent`} />
                  <Text style={[typography.secondary, { color: c.sub }]}>{formatMoney(g.savedMinor, g.currency)} of {formatMoney(g.targetMinor, g.currency)} · {goalProgress(g)}%</Text>
                </View>
              )) : <Text style={[typography.secondary, { color: c.sub }]}>No savings goals yet. Add one in Money.</Text>}
              {data.goals.length > GOALS_SHOWN ? <OpenLink label={`${data.goals.length - GOALS_SHOWN} more in Money`} onPress={() => router.push('/money')} /> : null}
            </FoldRow>
            <FoldRow last title="Task activity" value={`${taskSummary.open} open · ${taskSummary.done} done${taskSummary.overdue ? ` · ${taskSummary.overdue} overdue` : ''}`}>
              <MetricBar label="Open" value={taskSummary.open} max={Math.max(taskSummary.open, taskSummary.done, 1)} color={c.primary} valueLabel={`${taskSummary.open}`} />
              <MetricBar label="Completed" value={taskSummary.done} max={Math.max(taskSummary.open, taskSummary.done, 1)} color={c.success} valueLabel={`${taskSummary.done}`} />
              <MetricBar label="Overdue" value={taskSummary.overdue} max={Math.max(taskSummary.open, taskSummary.done, 1)} color={c.danger} valueLabel={`${taskSummary.overdue}`} />
              <Text style={[typography.secondary, { color: c.sub }]}>Saved tasks only. Deleted ones are not counted.</Text>
            </FoldRow>
          </Card>

          <Card style={{ paddingVertical: 0 }}>
            <EmergencySOSRow />
            <FoldRow last title="Your data stays on this device">
              <Text style={[typography.secondary, { color: c.sub }]}>
                No accounts, no servers, no analytics. Nothing is uploaded unless you turn on Google Drive backup, which is encrypted and goes only to your own Drive.
              </Text>
            </FoldRow>
          </Card>
        </View>
      </View>
    </Screen>
  );
}
