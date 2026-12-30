import { Fragment, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, useWindowDimensions, View } from 'react-native';
import { Text } from '../ui/Text';
import { addMonths, isValidDateStr, monthTitle } from '../domain/dates';
import { amountHint, decimalsFor, formatMoney, parseMoney, toDecimalString, totalsByCurrency } from '../domain/money';
import { categoryTotals, expenseYears, goalProgress, goalsOldestFirst, monthTotals, netDebt, newestFirst, noteWithMess, searchExpenses, trackedExpensesForTotals, type ExpenseGroup, type TrackedExpense } from '../domain/summaries';
import { openDebtsFirst, searchDebts } from '../domain/debts';
import type { Debt, DebtDirection } from '../domain/types';
import { EXPENSE_CATEGORIES } from '../domain/types';
import { useApp } from '../state/AppProvider';
import { findDuplicateExpense } from '../domain/duplicates';
import { countOf } from '../domain/plural';
import { firstPage, limitFor, PAGE_SIZE, pageOf, rowsOf, showMore, withKey } from '../domain/paging';
import { Button, Card, Chips, ConfirmButton, EmptyState, Field, ListPart, Loading, ProgressBar, Screen, SectionTitle } from '../ui/components';
import { CurrencyPicker } from '../ui/CurrencyPicker';
import { MIN_TOUCH, radius, space, type as typography, useTheme } from '../ui/theme';
import { ReceiptAttachments } from '../ui/ReceiptAttachments';
import { notify } from '../ui/notify';
import { exportExpenses } from '../services/moneyExport';
import { DateField } from '../ui/DateField';
import Wallets from '../ui/Wallets';
import Mess from '../ui/Mess';
import { DebtReminderModal } from '../ui/DebtReminderModal';
import { DOUBLE_TAP_MS, ignoreRepeat, useSaveLock } from '../ui/useSaveLock';

const TABS = ['Expenses', 'Savings', 'Debts', 'Wallets', 'Mess'] as const;
type Tab = (typeof TABS)[number];

export default function Money() {
  const app = useApp();
  const { c } = useTheme();
  const [tab, setTab] = useState<Tab>('Expenses');
  const [messExpenseId, setMessExpenseId] = useState<string | null>(null);
  function show(next: Tab, messExpense: string | null = null) {
    setMessExpenseId(messExpense);
    setTab(next);
  }
  if (app.status === 'loading') return <Screen title="Money"><Loading /></Screen>;
  return (
    <Screen title="Money">
      <Chips label="Section" options={TABS} value={tab} onChange={(next) => show(next)} />
      {tab === 'Expenses' ? <Expenses onOpenMess={(id) => show('Mess', id)} /> : tab === 'Savings' ? <Savings /> : tab === 'Debts' ? <Debts /> : tab === 'Wallets' ? <Wallets /> : <Mess openExpenseId={messExpenseId} />}
      <Text style={[typography.caption, { color: c.sub, marginTop: 16 }]}>Different currencies are never added together.</Text>
    </Screen>
  );
}

type ExpenseDraft = { amount: string; currency: string; walletId: string | null; category: string; note: string; date: string };

/** Add form, and the same form inline under an expense while it is being edited. */
function ExpenseForm({ initial, editingId, onSaved, onDone }: { initial: ExpenseDraft; editingId?: string; onSaved: (date: string) => void; onDone: () => void }) {
  const { data, today, addExpense, updateExpense } = useApp();
  const { c } = useTheme();
  const [amount, setAmount] = useState(initial.amount);
  const [currency, setCurrency] = useState(initial.currency);
  const [walletId, setWalletId] = useState<string | null>(initial.walletId);
  const [category, setCategory] = useState<string>(initial.category);
  const [note, setNote] = useState(initial.note);
  const [date, setDate] = useState(initial.date);
  const [error, setError] = useState<string | null>(null);
  const [ackSig, setAckSig] = useState<string | null>(null);
  const [dupError, setDupError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  async function save() {
    if (savingRef.current) return;
    const minor = parseMoney(amount, currency);
    if (minor === null || minor === 0) return setError(decimalsFor(currency) ? `Enter an amount greater than 0 with at most ${decimalsFor(currency)} decimals, e.g. 250 or 250.50.` : 'Enter a whole amount greater than 0, e.g. 250.');
    if (!isValidDateStr(date)) return setError('Date must be a real date like 2026-10-10.');
    // Same rule as Quick command. An older expense already dated ahead can still be edited.
    if (date > today && date !== initial.date) return setError('An expense cannot be dated in the future.');
    const linkedWallet = data.wallets.find((wallet) => wallet.id === walletId && wallet.currency === currency);
    const candidate = { amountMinor: minor, currency, category, note: note.trim(), date, walletId: linkedWallet?.id ?? null };
    const sig = JSON.stringify(candidate);
    const dup = findDuplicateExpense(data.expenses.filter((e) => e.id !== editingId), candidate);
    if (dup && ackSig !== sig) {
      setAckSig(sig);
      setError(null);
      return setDupError(`Same as an existing expense (${formatMoney(dup.amountMinor, dup.currency)}, ${dup.category}, ${dup.date}). Press "${editingId ? 'Save anyway' : 'Add anyway'}" to keep both.`);
    }
    savingRef.current = true;
    setSaving(true);
    try {
      if (editingId) {
        const saveError = await updateExpense(editingId, candidate);
        if (saveError) { setError(saveError); return; }
      } else {
        const saveError = await addExpense(candidate);
        if (saveError) { setError(saveError); return; }
      }
      onSaved(date);
      onDone();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not save this expense.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  const liveSig = JSON.stringify({ amountMinor: parseMoney(amount, currency), currency, category, note: note.trim(), date, walletId });
  const currencyWallets = data.wallets.filter((wallet) => wallet.currency === currency);
  // The duplicate warning only stands while the form still matches the expense it warned about.
  const shownError = error ?? (ackSig === liveSig ? dupError : null);
  const saveLabel = saving ? 'Saving…' : ackSig === liveSig ? (editingId ? 'Save anyway' : 'Add anyway') : (editingId ? 'Save changes' : 'Save expense');
  return (
    <>
      <Field label={`Amount - ${currency}`} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" autoFocus={!editingId} />
      <CurrencyPicker label="Currency" value={currency} onChange={(value) => { setCurrency(value); if (!data.wallets.some((wallet) => wallet.id === walletId && wallet.currency === value)) setWalletId(null); }} />
      {currencyWallets.length ? (
        <Chips
          label="Wallet - optional, lowers its balance"
          options={['none', ...currencyWallets.map((wallet) => wallet.id)]}
          labels={{ none: 'No wallet', ...Object.fromEntries(currencyWallets.map((wallet) => [wallet.id, wallet.name])) }}
          value={walletId && currencyWallets.some((wallet) => wallet.id === walletId) ? walletId : 'none'}
          onChange={(value) => setWalletId(value === 'none' ? null : value)}
        />
      ) : null}
      <Chips label="Category" options={categoryOptions(category)} value={category} onChange={setCategory} />
      <Field label="Note - optional" value={note} onChangeText={setNote} maxLength={500} />
      <DateField value={date} onChange={setDate} today={today} />
      {shownError ? <Text accessibilityRole="alert" style={{ color: c.danger, marginBottom: 8 }}>{shownError}</Text> : null}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button label={saveLabel} disabled={saving} onPress={save} style={{ flex: 1 }} />
        <Button kind="secondary" label="Cancel" disabled={saving} onPress={onDone} style={{ flex: 1 }} />
      </View>
    </>
  );
}

/** Expenses saved by a quick command can carry a category outside the usual list; keep it choosable. */
function categoryOptions(current: string): string[] {
  return (EXPENSE_CATEGORIES as readonly string[]).includes(current) ? [...EXPENSE_CATEGORIES] : [...EXPENSE_CATEGORIES, current];
}

function ExpenseExportCard() {
  const { data, today } = useApp();
  const { c } = useTheme();
  const thisMonth = today.slice(0, 7);
  const lastMonth = addMonths(`${thisMonth}-01`, -1).slice(0, 7);
  const [period, setPeriod] = useState<'this' | 'last' | 'all'>('this');
  const [busy, setBusy] = useState(false);
  const chosen = period === 'this' ? thisMonth : period === 'last' ? lastMonth : 'all';
  async function run(kind: 'csv' | 'excel' | 'pdf') {
    setBusy(true);
    try {
      await exportExpenses(kind, data, chosen, today);
      notify('Export ready', Platform.OS === 'web' ? 'It is in your downloads.' : 'Choose where to save or share it.');
    } catch (error) {
      notify('Export failed', error instanceof Error ? error.message : 'Could not export these expenses.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <SectionTitle>Export expenses</SectionTitle>
      <Chips label="Which expenses" options={['this', 'last', 'all'] as const} labels={{ this: thisMonth, last: lastMonth, all: 'All' }} value={period} onChange={setPeriod} />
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

/** 50 at a time; a month can hold hundreds. */
function ExpenseCards({ items, editingId, setEditingId, onSaved, onOpenMess }: { items: TrackedExpense[]; editingId: string | null; setEditingId: (id: string | null) => void; onSaved: (date: string) => void; onOpenMess: (id: string) => void }) {
  const { deleteExpense } = useApp();
  const { c } = useTheme();
  const { width } = useWindowDimensions();
  const compact = width < 420;
  const [limit, setLimit] = useState(PAGE_SIZE);
  const page = pageOf(items, limit, 'expense');
  return (
    <>
      <ListPart opened={page.visible.length} onPrevious={setLimit}>
        {rowsOf(items, page.visible.length, [editingId]).map((e) => (
          <Card key={e.id}>
            {editingId === e.id ? (
              <ExpenseForm
                editingId={e.id}
                initial={{ amount: toDecimalString(e.amountMinor, e.currency), currency: e.currency, walletId: e.walletId, category: e.category, note: e.note, date: e.date }}
                onSaved={onSaved}
                onDone={() => setEditingId(null)}
              />
            ) : (
              <View style={{ flexDirection: compact ? 'column' : 'row', alignItems: compact ? 'stretch' : 'center', gap: 8 }}>
                <View style={{ flex: compact ? undefined : 1, width: compact ? '100%' : undefined }}>
                  <Text style={[typography.cardTitle, { color: c.text }]}>{formatMoney(e.amountMinor, e.currency)} · {e.category}</Text>
                  <Text style={[typography.secondary, { color: c.sub }]}>{e.date}{noteWithMess(e) ? ` · ${noteWithMess(e)}` : ''}</Text>
                </View>
                {e.messName === undefined ? (
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <Button kind="secondary" label="Edit" accessibilityLabel={`Edit expense ${formatMoney(e.amountMinor, e.currency)}, ${e.category}, ${e.date}`} onPress={() => setEditingId(e.id)} style={compact ? { flexGrow: 1 } : undefined} />
                    <ConfirmButton label="Delete" accessibilityLabel={`Delete expense ${formatMoney(e.amountMinor, e.currency)}, ${e.category}, ${e.date}`} onConfirm={() => deleteExpense(e.id)} />
                  </View>
                ) : <Button kind="secondary" label="Open Mess" accessibilityLabel={`Open Mess, ${formatMoney(e.amountMinor, e.currency)}, ${e.category}, ${e.date}`} onPress={ignoreRepeat(() => onOpenMess(e.id))} />}
              </View>
            )}
            <ReceiptAttachments recordType={e.messName === undefined ? 'expense' : 'mess_expense'} recordId={e.id} />
          </Card>
        ))}
      </ListPart>
      {page.caption ? <Text style={[typography.caption, { color: c.sub, marginVertical: 8 }]}>{page.caption}</Text> : null}
      {page.hidden ? <Button kind="secondary" label={`Show ${page.nextCount} more`} accessibilityLabel={`Show ${countOf(page.nextCount, 'more expense')}`} onPress={() => setLimit(page.visible.length + PAGE_SIZE)} /> : null}
    </>
  );
}

/** One month or year: tap to show or hide what is in it. */
function ExpenseGroupRow({ title, group, open, onPress }: { title: string; group: ExpenseGroup; open: boolean; onPress: () => void }) {
  const { c } = useTheme();
  const count = countOf(group.items.length, 'expense');
  const total = group.totals.map(([currency, minor]) => formatMoney(minor, currency)).join(' / ');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${count}, ${total}`}
      aria-expanded={open}
      onPress={onPress}
      style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: MIN_TOUCH, paddingHorizontal: space.lg, paddingVertical: space.sm, borderWidth: 1, borderColor: c.border, borderRadius: radius, backgroundColor: c.card, opacity: pressed ? 0.7 : 1 }]}>
      <View style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 12 }}>
        <View>
          <Text style={[typography.cardTitle, { color: c.text }]}>{title}</Text>
          <Text style={[typography.caption, { color: c.sub }]}>{count}</Text>
        </View>
        <Text style={[typography.cardTitle, { color: c.text, flexShrink: 1 }]}>{total}</Text>
      </View>
      <Text aria-hidden style={{ color: c.primary, fontSize: 13 }}>{open ? '▲' : '▼'}</Text>
    </Pressable>
  );
}

function Expenses({ onOpenMess }: { onOpenMess: (id: string) => void }) {
  const { data, today } = useApp();
  const { c } = useTheme();
  const cur = data.settings.currency;
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [openMonths, setOpenMonths] = useState<Record<string, boolean>>({});

  const { expenses, messExpenses, messGroups } = data;
  const trackedExpenses = useMemo(() => trackedExpensesForTotals({ expenses, messExpenses, messGroups }), [expenses, messExpenses, messGroups]);
  const sorted = useMemo(() => newestFirst(trackedExpenses), [trackedExpenses]);
  const years = useMemo(() => expenseYears(sorted), [sorted]);
  // The search box is gone once the last expense is deleted.
  const needle = sorted.length ? query.trim().toLowerCase() : '';
  const found = useMemo(() => searchExpenses(sorted, needle), [sorted, needle]);
  // This month starts open; without one, the latest month that has something.
  const thisMonth = today.slice(0, 7);
  const firstOpen = sorted.some((e) => e.date.startsWith(thisMonth)) ? thisMonth : sorted[0]?.date.slice(0, 7);
  const [openYear, setOpenYear] = useState<string | null>(() => firstOpen?.slice(0, 4) ?? null);
  // A saved expense can belong to a folded month.
  function reveal(date: string) {
    setOpenMonths((now) => ({ ...now, [date.slice(0, 7)]: true }));
    if (date.slice(0, 4) !== today.slice(0, 4)) setOpenYear(date.slice(0, 4));
  }
  const cards = { editingId, setEditingId, onSaved: reveal, onOpenMess };
  const month = Object.entries(monthTotals(trackedExpenses, today));
  const monthItems = trackedExpenses.filter((e) => e.date.startsWith(today.slice(0, 7)));
  const breakdown = categoryTotals(monthItems, cur);
  const includesMess = monthItems.some((e) => e.messName !== undefined);

  return (
    <>
      <Card>
        <Text style={[typography.secondary, { color: c.sub }]}>This month - {monthItems.length} {monthItems.length === 1 ? 'expense' : 'expenses'}</Text>
        {month.length ? month.map(([k, v]) => <Text key={k} style={[typography.body, { color: c.text, fontSize: 24, lineHeight: 32, fontWeight: '800' }]}>{formatMoney(v, k)}</Text>) : <Text style={[typography.body, { color: c.text, fontSize: 24, lineHeight: 32, fontWeight: '800' }]}>{formatMoney(0, cur)}</Text>}
        {breakdown.map((b) => <Text key={b.category} style={[typography.body, { color: c.sub }]}>{b.category}: {formatMoney(b.total, cur)}</Text>)}
        {includesMess ? <Text style={[typography.caption, { color: c.sub, marginTop: 6 }]}>Includes mess expenses paid from your wallets.</Text> : null}
      </Card>
      {open ? (
        <Card>
          <ExpenseForm
            initial={{ amount: '', currency: cur, walletId: null, category: 'Food', note: '', date: today }}
            onSaved={reveal}
            onDone={() => setOpen(false)}
          />
        </Card>
      ) : <Button label="＋ Add expense" onPress={() => setOpen(true)} />}
      {trackedExpenses.length ? <ExpenseExportCard /> : null}
      <SectionTitle>All expenses</SectionTitle>
      {sorted.length === 0 ? <EmptyState title="No expenses yet" hint="Add one above to start tracking." /> : (
        <Field label="Search expenses" value={query} onChangeText={setQuery} placeholder="Search…" />
      )}
      {needle ? (
        <>
          {found.length ? (
            <Text style={[typography.cardTitle, { color: c.text, marginBottom: 8 }]}>
              {Object.entries(totalsByCurrency(found)).map(([k, v]) => formatMoney(v, k)).join(' / ')}
              <Text style={[typography.secondary, { color: c.sub, fontWeight: '400' }]}> - {countOf(found.length, 'expense')}</Text>
            </Text>
          ) : <EmptyState title="No matching expenses" hint="Try a different search." />}
          <ExpenseCards key={needle} items={found} {...cards} />
        </>
      ) : (
        <View style={{ gap: 8 }}>
          {years.map((year) => {
            const months = year.months.map((month) => {
              const shown = openMonths[month.key] ?? month.key === firstOpen;
              return (
                <View key={month.key} style={{ gap: 8 }}>
                  <ExpenseGroupRow title={monthTitle(month.key)} group={month} open={shown} onPress={() => setOpenMonths((now) => ({ ...now, [month.key]: !shown }))} />
                  {shown ? <View><ExpenseCards items={month.items} {...cards} /></View> : null}
                </View>
              );
            });
            if (year.key === today.slice(0, 4)) return <Fragment key={year.key}>{months}</Fragment>;
            const shown = openYear === year.key;
            return (
              <View key={year.key} style={{ gap: 8 }}>
                <ExpenseGroupRow title={year.key} group={year} open={shown} onPress={() => setOpenYear(shown ? null : year.key)} />
                {shown ? <View style={{ gap: 8, marginLeft: 12 }}>{months}</View> : null}
              </View>
            );
          })}
        </View>
      )}
    </>
  );
}

function Savings() {
  const { data, addGoal, contributeToGoal, updateGoal, deleteGoal } = useApp();
  const { c } = useTheme();
  const cur = data.settings.currency;
  const [name, setName] = useState('');
  const [target, setTarget] = useState('');
  const [add, setAdd] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [cardErr, setCardErr] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<{ id: string; name: string; target: string } | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, runEdit] = useSaveLock();
  const creating = useRef(false);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [lastBefore, setLastBefore] = useState<string | null>(null);
  const goals = useMemo(() => goalsOldestFirst(data.goals), [data.goals]);
  const page = pageOf(goals, limit, 'goal');
  const last = data.goals[data.goals.length - 1]?.id ?? '';
  // The one just added stays in view, however long the list is.
  const added = lastBefore !== null && last !== lastBefore ? last : null;
  const contributing = useRef(new Set<string>());

  async function saveEdit(currency: string) {
    if (!editing) return;
    const t = parseMoney(editing.target, currency);
    if (!editing.name.trim()) return setEditError('Give the goal a name.');
    if (t === null || t === 0) return setEditError(amountHint(currency));
    const saveError = await updateGoal(editing.id, { name: editing.name, targetMinor: t });
    if (saveError) return setEditError(saveError);
    setEditing(null); setEditError(null);
  }

  async function contribute(id: string, currency: string, savedMinor: number) {
    if (contributing.current.has(id)) return;
    const m = parseMoney(add[id] ?? '', currency);
    if (m === null || m === 0) return setCardErr({ ...cardErr, [id]: amountHint(currency) });
    if (!Number.isSafeInteger(savedMinor + m)) return setCardErr({ ...cardErr, [id]: 'That amount is too large.' });
    contributing.current.add(id);
    try {
      const saveError = await contributeToGoal(id, m);
      if (saveError) return setCardErr({ ...cardErr, [id]: saveError });
      setAdd({ ...add, [id]: '' }); setCardErr({ ...cardErr, [id]: '' });
    } finally {
      setTimeout(() => contributing.current.delete(id), DOUBLE_TAP_MS);
    }
  }

  async function create() {
    if (creating.current) return;
    const t = parseMoney(target, cur);
    if (!name.trim()) return setError('Give the goal a name.');
    if (t === null || t === 0) return setError(amountHint(cur));
    creating.current = true;
    try {
      const saveError = await addGoal({ name: name.trim(), targetMinor: t, currency: cur });
      if (saveError) return setError(saveError);
      setLastBefore(last);
      setName(''); setTarget(''); setError(null);
    } finally {
      setTimeout(() => { creating.current = false; }, DOUBLE_TAP_MS);
    }
  }
  return (
    <>
      <Card>
        <Field label="New goal name" value={name} onChangeText={setName} maxLength={100} />
        <Field label={`Target - ${cur}`} value={target} onChangeText={setTarget} keyboardType="decimal-pad" />
        {error ? <Text accessibilityRole="alert" style={{ color: c.danger, marginBottom: 8 }}>{error}</Text> : null}
        <Button label="Add goal" onPress={() => { void create(); }} />
      </Card>
      {data.goals.length === 0 ? <EmptyState title="No savings goals" hint="Create one above." /> : (
        <ListPart opened={page.visible.length} onPrevious={setLimit}>
          {rowsOf(goals, page.visible.length, [editing?.id ?? null, added]).map((g) => (
            <Card key={g.id}>
              {editing?.id === g.id ? (
                <View style={{ marginBottom: 8 }}>
                  <Field label="Goal name" value={editing.name} onChangeText={(name) => setEditing({ ...editing, name })} maxLength={100} />
                  <Field label={`Target - ${g.currency}`} value={editing.target} onChangeText={(target) => setEditing({ ...editing, target })} keyboardType="decimal-pad" />
                  {editError ? <Text accessibilityRole="alert" style={{ color: c.danger, marginBottom: 8 }}>{editError}</Text> : null}
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <Button label="Save changes" disabled={savingEdit} style={{ flex: 1 }} onPress={() => { void runEdit(() => saveEdit(g.currency)); }} />
                    <Button kind="secondary" label="Cancel" disabled={savingEdit} style={{ flex: 1 }} onPress={() => { setEditing(null); setEditError(null); }} />
                  </View>
                </View>
              ) : (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                  <Text style={[typography.cardTitle, { color: c.text, flex: 1 }]}>{g.name}</Text>
                  <Button size="compact" kind="secondary" label="Edit" accessibilityLabel={`Edit goal ${g.name}`} onPress={() => { setEditing({ id: g.id, name: g.name, target: toDecimalString(g.targetMinor, g.currency) }); setEditError(null); }} />
                </View>
              )}
              <ProgressBar pct={goalProgress(g)} label={`${g.name} ${goalProgress(g)} percent`} />
              <Text style={[typography.body, { color: c.sub, marginVertical: 6 }]}>{formatMoney(g.savedMinor, g.currency)} of {formatMoney(g.targetMinor, g.currency)} · {goalProgress(g)}%</Text>
              <Field label={`Add savings - ${g.currency}`} value={add[g.id] ?? ''} onChangeText={(v) => setAdd({ ...add, [g.id]: v })} keyboardType="decimal-pad" error={cardErr[g.id]} />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Button label="Add" accessibilityLabel={`Add savings to ${g.name}`} style={{ flexGrow: 1 }} onPress={() => { void contribute(g.id, g.currency, g.savedMinor); }} />
                <ConfirmButton label="Delete goal" accessibilityLabel={`Delete goal ${g.name}`} confirmLabel="Tap again to delete" onConfirm={() => deleteGoal(g.id)} />
              </View>
            </Card>
          ))}
        </ListPart>
      )}
      {page.caption ? <Text style={[typography.caption, { color: c.sub, marginVertical: 8 }]}>{page.caption}</Text> : null}
      {page.hidden ? <Button kind="secondary" label={`Show ${page.nextCount} more`} accessibilityLabel={`Show ${countOf(page.nextCount, 'more goal')}`} onPress={() => setLimit(page.visible.length + PAGE_SIZE)} /> : null}
    </>
  );
}

function Debts() {
  const { data, addDebt, payDebt, deleteDebt } = useApp();
  const { c } = useTheme();
  const cur = data.settings.currency;
  const [person, setPerson] = useState('');
  const [amount, setAmount] = useState('');
  const [dir, setDir] = useState<DebtDirection>('i_owe');
  const [pay, setPay] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [cardErr, setCardErr] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [reminderDebt, setReminderDebt] = useState<Debt | null>(null);
  const savingRef = useRef(false);
  const recording = useRef(new Set<string>());
  const [query, setQuery] = useState('');
  const [paging, setPaging] = useState(() => firstPage(''));
  const [lastBefore, setLastBefore] = useState<string | null>(null);
  const debts = useMemo(() => openDebtsFirst(data.debts), [data.debts]);
  const searchable = debts.length > PAGE_SIZE;
  const needle = searchable ? query.trim().toLowerCase() : '';
  const found = useMemo(() => searchDebts(debts, needle), [debts, needle]);
  const current = withKey(paging, needle);
  if (current !== paging) setPaging(current);
  const page = pageOf(found, limitFor(current, needle), 'debt');
  const last = data.debts[data.debts.length - 1]?.id ?? '';
  // The one just added stays in view, however long the list is.
  const added = lastBefore !== null && last !== lastBefore ? last : null;
  // Every currency with a debt is shown; the app currency always, since new debts use it.
  const totals = [...new Set([cur, ...data.debts.map((d) => d.currency)])].map((currency) => ({ currency, ...netDebt(data, currency) }));

  async function record(id: string, currency: string) {
    if (recording.current.has(id)) return;
    const m = parseMoney(pay[id] ?? '', currency);
    if (m === null || m === 0) return setCardErr({ ...cardErr, [id]: amountHint(currency) });
    recording.current.add(id);
    try {
      const error = await payDebt(id, m);
      if (error) return setCardErr({ ...cardErr, [id]: error });
      setPay({ ...pay, [id]: '' }); setCardErr({ ...cardErr, [id]: '' });
    } finally {
      setTimeout(() => recording.current.delete(id), DOUBLE_TAP_MS);
    }
  }

  async function create() {
    if (savingRef.current) return;
    const m = parseMoney(amount, cur);
    if (!person.trim()) return setError('Enter a name.');
    if (m === null || m === 0) return setError(amountHint(cur));
    savingRef.current = true;
    setSaving(true);
    try {
      const saveError = await addDebt({ person: person.trim(), direction: dir, amountMinor: m, currency: cur, dueDate: null });
      if (saveError) {
        setError(saveError);
        return;
      }
      setLastBefore(last);
      setQuery('');
      setPerson('');
      setAmount('');
      setError(null);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not save this debt.');
    } finally {
      setTimeout(() => { savingRef.current = false; }, DOUBLE_TAP_MS);
      setSaving(false);
    }
  }
  return (
    <>
      <Card>
        <Text style={[typography.cardTitle, { color: c.text, marginBottom: 10 }]}>Open balances</Text>
        {totals.map(({ currency, owedToMe, iOwe }) => (
          <View key={currency} style={{ gap: 8, marginBottom: totals.length > 1 ? 10 : 0 }}>
            {totals.length > 1 ? <Text style={[typography.secondary, { color: c.text, fontWeight: '700' }]}>{currency}</Text> : null}
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
              <Text style={[typography.body, { color: c.sub, flex: 1 }]}>Owed to me</Text>
              <Text style={[typography.body, { color: c.text, fontWeight: '700' }]}>{formatMoney(owedToMe, currency)}</Text>
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
              <Text style={[typography.body, { color: c.sub, flex: 1 }]}>I owe</Text>
              <Text style={[typography.body, { color: c.text, fontWeight: '700' }]}>{formatMoney(iOwe, currency)}</Text>
            </View>
          </View>
        ))}
        <Text style={[typography.secondary, { color: c.sub, marginTop: 12 }]}>What is still unpaid.</Text>
        <Text style={[typography.caption, { color: c.sub, marginTop: 8 }]}>A payment goes to that person&apos;s oldest open debt in the same currency first.</Text>
      </Card>
      <Card>
        <Chips label="Type" options={['i_owe', 'owed_to_me'] as const} value={dir} onChange={setDir} labels={{ i_owe: 'I owe someone', owed_to_me: 'Someone owes me' }} />
        <Field label="Person" value={person} onChangeText={setPerson} maxLength={100} />
        <Field label={`Amount - ${cur}`} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
        {error ? <Text accessibilityRole="alert" style={{ color: c.danger, marginBottom: 8 }}>{error}</Text> : null}
        <Button label={saving ? 'Adding…' : 'Add'} disabled={saving} onPress={create} />
      </Card>
      {data.debts.length === 0 ? <EmptyState title="No debts or loans" hint="Add one above." /> : (
        <>
          {searchable ? <Field label="Search debts" value={query} onChangeText={setQuery} placeholder="Search…" /> : null}
          {found.length === 0 ? <EmptyState title="No matching debts" hint="Try a different search." /> : null}
          <ListPart opened={page.visible.length} onPrevious={(limit) => setPaging({ key: needle, limit })}>
            {rowsOf(found, page.visible.length, [added]).map((d) => {
              const openMinor = Math.max(0, d.amountMinor - d.paidMinor);
              return (
                <Card key={d.id}>
                  <Text style={[typography.cardTitle, { color: c.text }]}>{d.direction === 'i_owe' ? 'I owe' : 'Owed to me'} · {d.person}</Text>
                  <Text style={[typography.secondary, { color: c.sub, marginBottom: 8 }]}>{formatMoney(d.paidMinor, d.currency)} paid of {formatMoney(d.amountMinor, d.currency)}</Text>
                  {openMinor > 0 ? (
                    <Field label={`Record payment - ${d.currency}`} value={pay[d.id] ?? ''} onChangeText={(v) => setPay({ ...pay, [d.id]: v })} keyboardType="decimal-pad" error={cardErr[d.id]} />
                  ) : null}
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    {openMinor > 0 ? (
                      <>
                        <Button label="Record" accessibilityLabel={`Record payment for ${d.person}`} style={{ flexGrow: 1, minWidth: 112 }} onPress={(e) => ignoreRepeat(() => { void record(d.id, d.currency); })(e)} />
                        <Button label="Reminder" accessibilityLabel={`Send a reminder to ${d.person}`} kind="secondary" onPress={() => setReminderDebt(d)} />
                      </>
                    ) : null}
                    <ConfirmButton label="Delete" accessibilityLabel={`Delete debt with ${d.person}`} onConfirm={() => deleteDebt(d.id)} />
                  </View>
                  <ReceiptAttachments recordType="debt" recordId={d.id} />
                </Card>
              );
            })}
          </ListPart>
          {page.caption ? <Text style={[typography.caption, { color: c.sub, marginVertical: 8 }]}>{page.caption}</Text> : null}
          {page.hidden ? <Button kind="secondary" label={`Show ${page.nextCount} more`} accessibilityLabel={`Show ${countOf(page.nextCount, 'more debt')}`} onPress={() => setPaging(showMore(current, needle))} /> : null}
        </>
      )}
      {reminderDebt ? (
        <DebtReminderModal
          debt={reminderDebt}
          contacts={data.syncedContacts}
          onClose={() => setReminderDebt(null)}
        />
      ) : null}
    </>
  );
}
