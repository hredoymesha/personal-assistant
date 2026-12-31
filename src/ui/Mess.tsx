import { useEffect, useMemo, useRef, useState } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { Text } from './Text';
import { isValidDateStr } from '../domain/dates';
import { allocateByMeals, allocateEqually, chooseMessRange, findSameNamedMember, mealCountLabel, messRange, messRangeOn, nextFreeMemberName, parseHalfMealUnits, summarizeMessGroup, validateCustomAllocation } from '../domain/mess';
import { amountHint, formatMoney, parseMoney } from '../domain/money';
import { firstPage, limitFor, pageOf, rowsOf, showMore } from '../domain/paging';
import { newestFirst } from '../domain/summaries';
import type { MessAllocation, MessAllocationMode } from '../domain/types';
import { walletsInCurrency } from '../domain/wallets';
import { useApp } from '../state/AppProvider';
import { Button, Card, Chips, ConfirmButton, EmptyState, Field, ListPart, SectionTitle, useRevealInScreen } from './components';
import { CurrencyPicker } from './CurrencyPicker';
import { DateField } from './DateField';
import { ReceiptAttachments } from './ReceiptAttachments';
import { type as typography, useTheme } from './theme';
import { useEntryDate } from './useEntryDate';
import { useSaveLock } from './useSaveLock';
import { countOf } from '../domain/plural';

/** `openExpenseId` comes from the expense list: its group and month are shown, and the page goes to it. */
export default function Mess({ openExpenseId }: { openExpenseId: string | null }) {
  const app = useApp();
  const { c } = useTheme();
  const { width } = useWindowDimensions();
  const compact = width < 420;
  const [opened] = useState(() => app.data.messExpenses.find((expense) => expense.id === openExpenseId));
  const openedCard = useRef<React.ComponentRef<typeof View>>(null);
  const reveal = useRevealInScreen();
  useEffect(() => {
    if (openedCard.current) reveal(openedCard.current, 'top');
  }, [reveal]);
  const [chosenRange, setChosenRange] = useState(() => chooseMessRange(app.today, messRange(opened?.date ?? app.today, app.today)));
  const [selectedGroupId, setSelectedGroupId] = useState(opened?.groupId ?? '');
  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [selfName, setSelfName] = useState('Me');
  const [groupCurrency, setGroupCurrency] = useState(app.data.settings.currency);
  const [groupError, setGroupError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [memberName, setMemberName] = useState('');
  const [memberContactId, setMemberContactId] = useState<string | null>(null);
  const [contactSearch, setContactSearch] = useState('');
  const [memberError, setMemberError] = useState<string | null>(null);
  const [sameNameAs, setSameNameAs] = useState<string | null>(null);
  const [memberId, setMemberId] = useState('');
  const [mealCount, setMealCount] = useState('');
  const [mealDate, setMealDate] = useEntryDate(app.today, mealCount !== '');
  const [mealError, setMealError] = useState<string | null>(null);
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [expenseAmount, setExpenseAmount] = useState('');
  const [expenseDate, setExpenseDate] = useState(app.today);
  const [expenseOpenedOn, setExpenseOpenedOn] = useState(app.today);
  const [expenseCategory, setExpenseCategory] = useState('Food');
  const [expenseNote, setExpenseNote] = useState('');
  const [payerMemberId, setPayerMemberId] = useState('');
  const [expenseWalletId, setExpenseWalletId] = useState('');
  const [allocationMode, setAllocationMode] = useState<MessAllocationMode>('meals');
  const [customShares, setCustomShares] = useState<Record<string, string>>({});
  const [expenseError, setExpenseError] = useState<string | null>(null);
  const [savingGroup, runGroup] = useSaveLock();
  const [savingMember, runMember] = useSaveLock();
  const [savingMeal, runMeal] = useSaveLock();
  const [savingExpense, runExpense] = useSaveLock();

  const group = app.data.messGroups.find((item) => item.id === selectedGroupId) ?? app.data.messGroups[0];
  const members = app.data.messMembers.filter((member) => member.groupId === group?.id);
  const self = members.find((member) => member.isSelf);
  const memberOptions = members.map((member) => member.id);
  const memberLabels = Object.fromEntries(members.map((member) => [member.id, member.isSelf ? `${member.name} - you` : member.name]));
  const groupWallets = group ? walletsInCurrency(app.data.wallets, group.currency) : [];
  const payer = members.find((member) => member.id === payerMemberId) ?? self;
  const expenseWallet = groupWallets.find((wallet) => wallet.id === expenseWalletId) ?? groupWallets[0];
  const availableContacts = app.data.syncedContacts.filter((contact) => {
    const query = contactSearch.trim().toLocaleLowerCase();
    return query && `${contact.fullName} ${contact.phones.join(' ')}`.toLocaleLowerCase().includes(query);
  }).slice(0, 8);

  const { start: startDate, end: endDate } = messRangeOn(app.today, chosenRange);
  const expenseRange = messRangeOn(expenseOpenedOn, chosenRange);

  function changeRange(change: { start?: string; end?: string }) {
    setChosenRange(chooseMessRange(app.today, { start: startDate, end: endDate, ...change }));
    setExpenseOpenedOn(app.today);
  }

  const report = useMemo(() => {
    if (!group || !isValidDateStr(startDate) || !isValidDateStr(endDate) || startDate > endDate) return null;
    return summarizeMessGroup(app.data, group.id, startDate, endDate);
  }, [app.data, endDate, group, startDate]);

  const groupId = report ? group?.id : undefined;
  const meals = useMemo(() => newestFirst(app.data.messMeals.filter((meal) => meal.groupId === groupId && meal.date >= startDate && meal.date <= endDate)), [app.data.messMeals, groupId, startDate, endDate]);
  const expenses = useMemo(() => newestFirst(app.data.messExpenses.filter((expense) => expense.groupId === groupId && expense.date >= startDate && expense.date <= endDate)), [app.data.messExpenses, groupId, startDate, endDate]);
  const pageKey = [groupId, startDate, endDate].join('|');
  const [paging, setPaging] = useState(() => ({ meals: firstPage(pageKey), expenses: firstPage(pageKey) }));
  if (paging.meals.key !== pageKey) setPaging({ meals: firstPage(pageKey), expenses: firstPage(pageKey) });
  const mealPage = pageOf(meals, limitFor(paging.meals, pageKey), 'meal record');
  const expensePage = pageOf(expenses, limitFor(paging.expenses, pageKey), 'expense');

  async function createGroup() {
    if (!groupName.trim()) return setGroupError('Enter a mess group name.');
    if (!selfName.trim()) return setGroupError('Enter your name for this group.');
    const error = await app.addMessGroup({ name: groupName.trim(), currency: groupCurrency }, selfName.trim());
    if (error) return setGroupError(error);
    setSelectedGroupId('');
    setGroupName(''); setSelfName('Me'); setGroupError(null); setNewGroupOpen(false);
  }

  const createMember = (asAnotherPerson = false) => runMember(() => saveMember(asAnotherPerson));

  async function saveMember(asAnotherPerson: boolean) {
    if (!group) return;
    if (!memberName.trim()) return setMemberError('Enter a member name or choose a synced contact.');
    const same = asAnotherPerson ? undefined : findSameNamedMember(app.data.messMembers, group.id, memberName);
    if (same && !(memberContactId && same.contactId === memberContactId)) {
      setSameNameAs(same.name);
      return setMemberError(`${same.name} is already in this group. If this is a different person, add them as ${nextFreeMemberName(app.data.messMembers, group.id, memberName)}.`);
    }
    const error = await app.addMessMember({ groupId: group.id, name: memberName.trim(), contactId: memberContactId }, { asAnotherPerson });
    if (error) return setMemberError(error);
    setMemberName(''); setMemberContactId(null); setContactSearch(''); setMemberError(null); setSameNameAs(null);
  }

  async function createMeal() {
    if (!group) return;
    const selectedMemberId = members.some((member) => member.id === memberId) ? memberId : members[0]?.id;
    if (!selectedMemberId) return setMealError('Choose a member.');
    const halfMealUnits = parseHalfMealUnits(mealCount);
    if (halfMealUnits === null) return setMealError('Enter a positive meal count in steps of 0.5.');
    if (!isValidDateStr(mealDate)) return setMealError('Enter a real date in YYYY-MM-DD format.');
    const error = await app.addMessMeal({ groupId: group.id, memberId: selectedMemberId, date: mealDate, halfMealUnits });
    if (error) return setMealError(error);
    setMealCount(''); setMealError(null);
  }

  function makeAllocations(amountMinor: number): MessAllocation[] {
    if (!group) throw new Error('Choose a mess group.');
    if (allocationMode === 'equal') return allocateEqually(amountMinor, members.map((member) => member.id));
    if (allocationMode === 'custom') {
      const allocations = members.map((member) => {
        const amount = parseMoney(customShares[member.id] ?? '', group.currency);
        if (amount === null) throw new Error(`Enter a valid ${group.currency} custom share for ${member.name}; use 0 for no share.`);
        return { memberId: member.id, amountMinor: amount };
      });
      return validateCustomAllocation(amountMinor, allocations);
    }
    const { start, end } = expenseRange;
    if (!isValidDateStr(start) || !isValidDateStr(end) || start > end) {
      throw new Error('Enter a valid meal allocation date range.');
    }
    const totals = new Map<string, number>();
    for (const meal of app.data.messMeals) {
      if (meal.groupId !== group.id || meal.date < start || meal.date > end) continue;
      const next = (totals.get(meal.memberId) ?? 0) + meal.halfMealUnits;
      if (!Number.isSafeInteger(next)) throw new Error('Meal count exceeds the safe range.');
      totals.set(meal.memberId, next);
    }
    const weights = members
      .map((member) => ({ memberId: member.id, halfMealUnits: totals.get(member.id) ?? 0 }))
      .filter((weight) => weight.halfMealUnits > 0);
    if (!weights.length) throw new Error('No meal counts were recorded in this date range.');
    return allocateByMeals(amountMinor, weights);
  }

  async function createExpense() {
    if (!group) return setExpenseError('Choose a mess group.');
    if (!payer) return setExpenseError('Choose who paid.');
    const amountMinor = parseMoney(expenseAmount, group.currency);
    if (amountMinor === null || amountMinor === 0) return setExpenseError(amountHint(group.currency));
    if (!isValidDateStr(expenseDate)) return setExpenseError('Enter a real date in YYYY-MM-DD format.');
    const walletId = payer.isSelf ? expenseWallet?.id ?? null : null;
    if (payer.isSelf && !walletId) return setExpenseError('Choose the wallet used for this payment.');
    let allocations: MessAllocation[];
    try { allocations = makeAllocations(amountMinor); }
    catch (error) { return setExpenseError(error instanceof Error ? error.message : 'Could not allocate this expense.'); }
    const error = await app.addMessExpense({
      groupId: group.id,
      amountMinor,
      date: expenseDate,
      category: expenseCategory.trim() || 'Other',
      note: expenseNote.trim(),
      payerMemberId: payer.id,
      walletId,
      allocationMode,
      mealRangeStart: allocationMode === 'meals' ? expenseRange.start : null,
      mealRangeEnd: allocationMode === 'meals' ? expenseRange.end : null,
      allocations,
    });
    if (error) return setExpenseError(error);
    setExpenseAmount(''); setExpenseNote(''); setExpenseError(null); setExpenseOpen(false);
  }

  return (
    <>
      <SectionTitle>Mess accounting</SectionTitle>
      <Text style={[typography.secondary, { color: c.sub, marginBottom: 8 }]}>Nothing is paid or settled by itself. Each share is fixed when an expense is saved.</Text>
      {app.data.messGroups.length ? (
        <Chips label="Mess group" options={app.data.messGroups.map((item) => item.id)} labels={Object.fromEntries(app.data.messGroups.map((item) => [item.id, `${item.name} - ${item.currency}`]))} value={group.id} onChange={(id) => { setSelectedGroupId(id); setPayerMemberId(''); setMemberId(''); setExpenseWalletId(''); }} />
      ) : <EmptyState title="No mess groups" hint="Create a group to track meals and shared costs." />}
      {!newGroupOpen ? <Button label="＋ Add mess group" onPress={() => { setGroupCurrency(app.data.settings.currency); setNewGroupOpen(true); }} /> : (
        <Card>
          <SectionTitle>New mess group</SectionTitle>
          <Field label="Group name" value={groupName} onChangeText={setGroupName} maxLength={100} />
          <Field label="Your name in this group" value={selfName} onChangeText={setSelfName} maxLength={100} />
          <CurrencyPicker label="Group currency - fixed" value={groupCurrency} onChange={setGroupCurrency} />
          {groupError ? <Text accessibilityRole="alert" style={{ color: c.danger, marginBottom: 8 }}>{groupError}</Text> : null}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button label="Create group" disabled={savingGroup} style={{ flex: 1 }} onPress={() => { void runGroup(createGroup); }} />
            <Button kind="secondary" label="Cancel" disabled={savingGroup} onPress={() => setNewGroupOpen(false)} />
          </View>
        </Card>
      )}
      {group ? (
        <>
          <Card>
            <Text style={[typography.cardTitle, { color: c.text, fontSize: 18 }]}>{group.name}</Text>
            <Text style={[typography.secondary, { color: c.sub, marginTop: 4 }]}>{group.currency} only · {countOf(members.length, 'member')}</Text>
            <View style={{ marginTop: 8 }}>
              {members.map((member) => (
                <View key={member.id} style={{ flexDirection: compact ? 'column' : 'row', alignItems: compact ? 'stretch' : 'center', gap: 8, paddingVertical: 4 }}>
                  <Text style={[typography.secondary, { color: c.text, flex: compact ? undefined : 1 }]}>{member.name}{member.isSelf ? ' · you' : ''}</Text>
                  {!member.isSelf ? <ConfirmButton label="Remove member" accessibilityLabel={`Remove ${member.name} from this group`} onConfirm={async () => setActionError(await app.deleteMessMember(member.id))} /> : null}
                </View>
              ))}
            </View>
            <ConfirmButton label="Delete empty group" accessibilityLabel={`Delete empty group ${group.name}`} onConfirm={async () => setActionError(await app.deleteMessGroup(group.id))} />
          </Card>
          {actionError ? <Text accessibilityRole="alert" style={{ color: c.danger, marginBottom: 8 }}>{actionError}</Text> : null}

          <SectionTitle>Members</SectionTitle>
          <Card>
            <Field label="Name - or search synced contacts" value={memberName} onChangeText={(value) => { setMemberName(value); setContactSearch(value); setMemberContactId(null); setSameNameAs(null); setMemberError(null); }} maxLength={100} />
            {availableContacts.map((contact) => (
              <Button key={contact.id} kind="secondary" label={`${contact.fullName || 'No name'}${contact.phones[0] ? ` · ${contact.phones[0]}` : ''}`} onPress={() => {
                setMemberName(contact.fullName || contact.phones[0] || 'Contact');
                setMemberContactId(contact.id);
                setContactSearch('');
                setSameNameAs(null);
                setMemberError(null);
              }} style={{ marginBottom: 6 }} />
            ))}
            {app.data.syncedContacts.length === 0 ? <Text style={{ color: c.sub, marginBottom: 8 }}>Sync contacts in Settings, or add a name manually.</Text> : null}
            {memberError ? <Text accessibilityRole="alert" style={{ color: c.danger, marginBottom: 8 }}>{memberError}</Text> : null}
            {sameNameAs ? (
              <Button kind="secondary" label={`Add as ${nextFreeMemberName(app.data.messMembers, group.id, memberName)}`} disabled={savingMember} onPress={() => { void createMember(true); }} style={{ marginBottom: 8 }} />
            ) : null}
            <Button label="Add member" disabled={savingMember} onPress={() => { void createMember(); }} />
          </Card>

          <SectionTitle>Report date range</SectionTitle>
          <Card>
            <DateField label="From - YYYY-MM-DD" value={startDate} onChange={(start) => changeRange({ start })} today={app.today} />
            <DateField label="Through - YYYY-MM-DD" value={endDate} onChange={(end) => changeRange({ end })} today={app.today} />
            {!report ? <Text accessibilityRole="alert" style={{ color: c.danger }}>Enter a valid range where the start date is not after the end date.</Text> : (
              <>
                <Text style={[typography.secondary, { color: c.sub, marginBottom: 8 }]}>Ranges can overlap.</Text>
                {report.map((balance) => {
                  const member = members.find((item) => item.id === balance.memberId)!;
                  return (
                    <View key={balance.memberId} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 5 }}>
                      <View style={{ flex: 1 }}>
                        <Text style={[typography.secondary, { color: c.text, fontWeight: '600' }]}>{member.name}{member.isSelf ? ' · you' : ''}</Text>
                        <Text style={[typography.caption, { color: c.sub }]}>{mealCountLabel(balance.halfMealUnits)} · paid {formatMoney(balance.paidMinor, group.currency)} · share {formatMoney(balance.shareMinor, group.currency)}</Text>
                      </View>
                      <Text style={[typography.secondary, { color: balance.balanceMinor >= 0 ? c.success : c.danger, fontWeight: '700' }]}>{formatMoney(balance.balanceMinor, group.currency)}</Text>
                    </View>
                  );
                })}
              </>
            )}
          </Card>

          <SectionTitle>Meal counts</SectionTitle>
          <Card>
            {members.length ? <Chips label="Member" options={memberOptions} labels={memberLabels} value={members.some((item) => item.id === memberId) ? memberId : members[0].id} onChange={setMemberId} /> : null}
            <Field label="Meals - whole or half, e.g. 2.5" value={mealCount} onChangeText={setMealCount} keyboardType="decimal-pad" />
            <DateField value={mealDate} onChange={setMealDate} today={app.today} />
            {mealError ? <Text accessibilityRole="alert" style={{ color: c.danger, marginBottom: 8 }}>{mealError}</Text> : null}
            <Button label="Record meals" disabled={savingMeal} onPress={() => { void runMeal(createMeal); }} />
          </Card>
          <ListPart opened={mealPage.visible.length} onPrevious={(limit) => setPaging({ ...paging, meals: { key: pageKey, limit } })}>
            {rowsOf(meals, mealPage.visible.length).map((meal) => (
              <Card key={meal.id} style={{ flexDirection: compact ? 'column' : 'row', alignItems: compact ? 'stretch' : 'center', gap: 8 }}>
                <Text style={[typography.secondary, { color: c.text, flex: compact ? undefined : 1 }]}>{members.find((member) => member.id === meal.memberId)?.name ?? 'Member'} · {mealCountLabel(meal.halfMealUnits)} · {meal.date}</Text>
                <ConfirmButton label="Delete" accessibilityLabel={`Delete meals of ${members.find((member) => member.id === meal.memberId)?.name ?? 'member'} on ${meal.date}`} onConfirm={() => app.deleteMessMeal(meal.id)} />
              </Card>
            ))}
          </ListPart>
          {mealPage.caption ? <Text style={[typography.caption, { color: c.sub, marginVertical: 8 }]}>{mealPage.caption}</Text> : null}
          {mealPage.hidden ? <Button kind="secondary" label={`Show ${mealPage.nextCount} more`} accessibilityLabel={`Show ${countOf(mealPage.nextCount, 'more meal record')}`} onPress={() => setPaging({ ...paging, meals: showMore(paging.meals, pageKey) })} /> : null}

          <SectionTitle>Shared expenses</SectionTitle>
          {!expenseOpen ? <Button label="＋ Add mess expense" onPress={() => { setExpenseDate(app.today); setExpenseOpenedOn(app.today); setPayerMemberId(self?.id ?? members[0]?.id ?? ''); setExpenseWalletId(groupWallets[0]?.id ?? ''); setExpenseOpen(true); }} /> : (
            <Card>
              <Field label={`Amount - ${group.currency}`} value={expenseAmount} onChangeText={setExpenseAmount} keyboardType="decimal-pad" />
              <DateField value={expenseDate} onChange={setExpenseDate} today={app.today} />
              <Field label="Category" value={expenseCategory} onChangeText={setExpenseCategory} maxLength={40} />
              <Field label="Note - optional" value={expenseNote} onChangeText={setExpenseNote} maxLength={500} />
              {members.length ? <Chips label="Paid by" options={memberOptions} labels={memberLabels} value={payer?.id ?? members[0].id} onChange={(id) => { setPayerMemberId(id); if (!members.find((member) => member.id === id)?.isSelf) setExpenseWalletId(''); else if (!expenseWalletId) setExpenseWalletId(groupWallets[0]?.id ?? ''); }} /> : null}
              {payer?.isSelf ? (
                groupWallets.length ? <Chips label="Paid from - required for your payment" options={groupWallets.map((wallet) => wallet.id)} labels={Object.fromEntries(groupWallets.map((wallet) => [wallet.id, wallet.name]))} value={expenseWallet.id} onChange={setExpenseWalletId} /> : <Text style={{ color: c.danger, marginBottom: 8 }}>Create a {group.currency} wallet before recording an expense paid by you.</Text>
              ) : null}
              <Chips label="Split method - shares freeze when saved" options={['meals', 'equal', 'custom'] as const} labels={{ meals: 'By meals', equal: 'Equal', custom: 'Custom amounts' }} value={allocationMode} onChange={setAllocationMode} />
              {allocationMode === 'meals' ? <Text style={[typography.secondary, { color: c.sub, marginBottom: 8 }]}>Uses meal counts from {expenseRange.start} to {expenseRange.end}.</Text> : null}
              {allocationMode === 'custom' ? members.map((member) => (
                <Field key={member.id} label={`${member.name}'s exact share - ${group.currency}, enter 0 if none`} value={customShares[member.id] ?? ''} onChangeText={(value) => setCustomShares({ ...customShares, [member.id]: value })} keyboardType="decimal-pad" />
              )) : null}
              {expenseError ? <Text accessibilityRole="alert" style={{ color: c.danger, marginBottom: 8 }}>{expenseError}</Text> : null}
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Button label="Save expense" disabled={savingExpense} style={{ flex: 1 }} onPress={() => { void runExpense(createExpense); }} />
                <Button kind="secondary" label="Cancel" disabled={savingExpense} onPress={() => { setExpenseOpen(false); setExpenseError(null); }} />
              </View>
            </Card>
          )}
          <ListPart opened={expensePage.visible.length} onPrevious={(limit) => setPaging({ ...paging, expenses: { key: pageKey, limit } })}>
            {rowsOf(expenses, expensePage.visible.length, [opened?.id ?? null]).map((expense) => (
              <Card key={expense.id} ref={expense.id === opened?.id ? openedCard : undefined}>
                <View style={{ flexDirection: compact ? 'column' : 'row', alignItems: compact ? 'stretch' : 'center', gap: 8 }}>
                  <View style={{ flex: compact ? undefined : 1 }}>
                    <Text style={[typography.cardTitle, { color: c.text }]}>{formatMoney(expense.amountMinor, group.currency)} · {expense.category}</Text>
                    <Text style={[typography.secondary, { color: c.sub }]}>{expense.date} · paid by {members.find((member) => member.id === expense.payerMemberId)?.name ?? 'Member'}</Text>
                    {expense.note ? <Text style={[typography.secondary, { color: c.sub }]}>{expense.note}</Text> : null}
                    <Text style={[typography.caption, { color: c.sub }]}>Split: {expense.allocationMode}{expense.mealRangeStart ? ` - ${expense.mealRangeStart} to ${expense.mealRangeEnd}` : ''}</Text>
                    {expense.allocations.map((allocation) => (
                      <Text key={allocation.memberId} style={[typography.caption, { color: c.sub }]}>{members.find((member) => member.id === allocation.memberId)?.name ?? 'Member'}: {formatMoney(allocation.amountMinor, group.currency)}</Text>
                    ))}
                  </View>
                  <ConfirmButton label="Delete" accessibilityLabel={`Delete mess expense ${formatMoney(expense.amountMinor, group.currency)}, ${expense.category}, ${expense.date}`} onConfirm={() => app.deleteMessExpense(expense.id)} />
                </View>
                <ReceiptAttachments recordType="mess_expense" recordId={expense.id} />
              </Card>
            ))}
          </ListPart>
          {expensePage.caption ? <Text style={[typography.caption, { color: c.sub, marginVertical: 8 }]}>{expensePage.caption}</Text> : null}
          {expensePage.hidden ? <Button kind="secondary" label={`Show ${expensePage.nextCount} more`} accessibilityLabel={`Show ${countOf(expensePage.nextCount, 'more expense')}`} onPress={() => setPaging({ ...paging, expenses: showMore(paging.expenses, pageKey) })} /> : null}
        </>
      ) : null}
    </>
  );
}
