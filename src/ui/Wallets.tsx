import { memo, useMemo, useState } from 'react';
import { Pressable, View, useWindowDimensions } from 'react-native';
import { Text } from './Text';
import { isValidDateStr } from '../domain/dates';
import { amountHint, formatMoney, parseMoney, toDecimalString } from '../domain/money';
import { nextLimit, pageOf, rowsOf } from '../domain/paging';
import { countRecords, latestActivity } from '../domain/summaries';
import type { AppData, WalletEntry, WalletEntryDirection } from '../domain/types';
import { walletBalance, walletIsReferenced, walletsInCurrency } from '../domain/wallets';
import { useApp } from '../state/AppProvider';
import { Button, Card, Chips, ConfirmButton, EmptyState, Field, ListPart, SectionTitle, StatTile } from './components';
import { CurrencyPicker } from './CurrencyPicker';
import { DateField } from './DateField';
import { AttachButtons, ReceiptAttachments } from './ReceiptAttachments';
import { MIN_TOUCH, space, type as typography, useTheme } from './theme';
import { useSaveLock } from './useSaveLock';
import { countOf } from '../domain/plural';

type WalletMovement = { id: string; recordId: string; walletId: string; date: string; title: string; note: string; text: string; amount: number; deleteKind?: 'entry' | 'transfer'; deleteId?: string };

const FIRST_ROWS = 10;

function walletMovements(data: AppData): WalletMovement[] {
  return [
    ...data.walletEntries.map((entry) => ({
      id: entry.id, recordId: entry.id, walletId: entry.walletId, date: entry.date,
      title: entry.direction === 'in' ? 'Added' : 'Manual withdrawal', note: entry.note,
      amount: entry.direction === 'in' ? entry.amountMinor : -entry.amountMinor,
      deleteKind: 'entry' as const, deleteId: entry.id,
    })),
    ...data.walletTransfers.flatMap((transfer) => [
      { id: `${transfer.id}-out`, recordId: transfer.id, walletId: transfer.fromWalletId, date: transfer.date, title: `Transfer to ${data.wallets.find((w) => w.id === transfer.toWalletId)?.name ?? 'wallet'}`, note: transfer.note, amount: -transfer.amountMinor, deleteKind: 'transfer' as const, deleteId: transfer.id },
      { id: `${transfer.id}-in`, recordId: transfer.id, walletId: transfer.toWalletId, date: transfer.date, title: `Transfer from ${data.wallets.find((w) => w.id === transfer.fromWalletId)?.name ?? 'wallet'}`, note: transfer.note, amount: transfer.amountMinor },
    ]),
    ...data.expenses.filter((expense) => expense.walletId).map((expense) => ({
      id: expense.id, recordId: expense.id, walletId: expense.walletId!, date: expense.date, title: `Expense · ${expense.category}`, note: expense.note, amount: -expense.amountMinor,
    })),
    ...data.messExpenses.filter((expense) => expense.walletId).map((expense) => ({
      id: expense.id, recordId: expense.id, walletId: expense.walletId!, date: expense.date, title: `Mess · ${expense.category}`, note: expense.note, amount: -expense.amountMinor,
    })),
  ].map((movement) => ({ ...movement, text: movement.note ? `${movement.title} · ${movement.note}` : movement.title }));
}

/** One line of a wallet's activity. What was added here opens on a tap, with its buttons and receipts. */
const MovementRow = memo(function MovementRow({ movement, currency, onEdit }: { movement: WalletMovement; currency: string; onEdit: (id: string) => void }) {
  const app = useApp();
  const { c } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  // With large text the amount goes under the words, or they had half the line.
  const stacked = width / fontScale < 300;
  const [open, setOpen] = useState(false);
  const { deleteKind, deleteId } = movement;
  const recordType = deleteKind === 'transfer' ? 'wallet_transfer' as const : 'wallet_entry' as const;
  const receipts = deleteId ? app.data.receiptAttachments.filter((receipt) => receipt.recordType === recordType && receipt.recordId === deleteId).length : 0;
  const details = receipts ? `${movement.date} · ${countOf(receipts, 'receipt')}` : movement.date;
  const amount = formatMoney(movement.amount, currency);
  const line = (
    <>
      <View style={{ flex: 1, flexDirection: stacked ? 'column' : 'row', alignItems: stacked ? 'stretch' : 'center', columnGap: 12 }}>
        <View style={stacked ? undefined : { flex: 1 }}>
          <Text style={[typography.secondary, { color: c.text }]}>{movement.title}</Text>
          <Text style={[typography.caption, { color: c.sub }]}>{movement.note ? `${details} · ${movement.note}` : details}</Text>
        </View>
        <Text style={[typography.secondary, { color: movement.amount < 0 ? c.danger : c.success, fontWeight: '700', textAlign: 'right' }]}>{amount}</Text>
      </View>
      <Text aria-hidden style={{ color: c.primary, fontSize: 13, width: 14, textAlign: 'center' }}>{!deleteId ? '' : open ? '▲' : '▼'}</Text>
    </>
  );
  const row = { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: MIN_TOUCH, paddingVertical: 5 } as const;
  if (!deleteId) return <View style={row}>{line}</View>;
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${movement.text}, ${details}, ${amount}`}
        aria-expanded={open}
        onPress={() => setOpen((shown) => !shown)}
        style={({ pressed }) => [row, { opacity: pressed ? 0.7 : 1 }]}>
        {line}
      </Pressable>
      {open ? (
        <View style={{ paddingBottom: 8 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {deleteKind === 'entry' ? <Button size="compact" kind="secondary" label="Edit" accessibilityLabel={`Edit ${movement.text}, ${movement.date}`} onPress={() => onEdit(deleteId)} /> : null}
            <AttachButtons recordType={recordType} recordId={deleteId} />
            {deleteKind === 'entry' ? (
              <ConfirmButton size="compact" label="Delete" accessibilityLabel={`Delete ${movement.text}, ${movement.date}`} onConfirm={() => app.deleteWalletEntry(deleteId)} />
            ) : (
              <ConfirmButton size="compact" label="Delete transfer" accessibilityLabel={`Delete ${movement.text}, ${movement.date}`} onConfirm={() => app.deleteWalletTransfer(deleteId)} />
            )}
          </View>
          <ReceiptAttachments recordType={recordType} recordId={deleteId} part="files" />
        </View>
      ) : null}
    </View>
  );
});

function EntryEdit({ entry, currency, onDone }: { entry: WalletEntry; currency: string; onDone: () => void }) {
  const app = useApp();
  const { c } = useTheme();
  const [direction, setDirection] = useState(entry.direction);
  const [amount, setAmount] = useState(() => toDecimalString(entry.amountMinor, currency));
  const [date, setDate] = useState(entry.date);
  const [note, setNote] = useState(entry.note);
  const [error, setError] = useState<string | null>(null);
  const [saving, runEdit] = useSaveLock();

  async function saveEntryEdit() {
    const amountMinor = parseMoney(amount, currency);
    if (amountMinor === null || amountMinor === 0) return setError(amountHint(currency));
    if (!isValidDateStr(date)) return setError('Enter a real date in YYYY-MM-DD format.');
    const failed = await app.updateWalletEntry(entry.id, { direction, amountMinor, date, note: note.trim() });
    if (failed) return setError(failed);
    onDone();
  }

  return (
    <View style={{ paddingVertical: 8 }}>
      <Chips label="Direction" options={['in', 'out'] as const} labels={{ in: 'Add funds', out: 'Withdrawal' }} value={direction} onChange={setDirection} />
      <Field label={`Amount - ${currency}`} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
      <DateField value={date} onChange={setDate} today={app.today} />
      <Field label="Note - optional" value={note} onChangeText={setNote} maxLength={500} />
      {error ? <Text accessibilityRole="alert" style={{ color: c.danger, marginBottom: 8 }}>{error}</Text> : null}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button label="Save changes" disabled={saving} style={{ flex: 1 }} onPress={() => { void runEdit(saveEntryEdit); }} />
        <Button kind="secondary" label="Cancel" disabled={saving} style={{ flex: 1 }} onPress={onDone} />
      </View>
    </View>
  );
}

/** Kept apart from the forms above it, so typing there does not draw a long list again. */
const WalletActivity = memo(function WalletActivity({ movements, currency }: { movements: WalletMovement[]; currency: string }) {
  const { data } = useApp();
  const { c } = useTheme();
  const [limit, setLimit] = useState(FIRST_ROWS);
  const [editingId, setEditingId] = useState<string | null>(null);
  const page = pageOf(movements, limit, 'movement');
  const editing = editingId ? data.walletEntries.find((entry) => entry.id === editingId) : undefined;
  return (
    <View style={{ marginTop: 4 }}>
      <Text style={[typography.secondary, { color: c.sub, fontWeight: '600', marginBottom: 6 }]}>Recent wallet activity</Text>
      <ListPart opened={page.visible.length} onPrevious={setLimit}>
        {rowsOf(movements, page.visible.length, [editingId]).map((movement) => editing && editing.id === movement.id ? (
          <EntryEdit key={movement.id} entry={editing} currency={currency} onDone={() => setEditingId(null)} />
        ) : (
          <MovementRow key={movement.id} movement={movement} currency={currency} onEdit={setEditingId} />
        ))}
      </ListPart>
      {page.caption ? <Text style={[typography.caption, { color: c.sub, marginVertical: 8 }]}>{page.caption}</Text> : null}
      {page.hidden ? <Button kind="secondary" label={`Show ${page.nextCount} more`} accessibilityLabel={`Show ${countOf(page.nextCount, 'more movement')}`} onPress={() => setLimit(nextLimit(page.visible.length))} /> : null}
    </View>
  );
});

export default function Wallets() {
  const app = useApp();
  const { c } = useTheme();
  const { width } = useWindowDimensions();
  const compact = width < 420;
  const [newOpen, setNewOpen] = useState(false);
  const [name, setName] = useState('');
  const [currency, setCurrency] = useState(app.data.settings.currency);
  const [opening, setOpening] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [entryOpen, setEntryOpen] = useState(false);
  const [entryWalletId, setEntryWalletId] = useState('');
  const [entryDirection, setEntryDirection] = useState<WalletEntryDirection>('in');
  const [entryAmount, setEntryAmount] = useState('');
  const [entryDate, setEntryDate] = useState(app.today);
  const [entryNote, setEntryNote] = useState('');
  const [entryError, setEntryError] = useState<string | null>(null);
  const [transferOpen, setTransferOpen] = useState(false);
  const [fromWalletId, setFromWalletId] = useState('');
  const [toWalletId, setToWalletId] = useState('');
  const [transferAmount, setTransferAmount] = useState('');
  const [transferDate, setTransferDate] = useState(app.today);
  const [transferNote, setTransferNote] = useState('');
  const [transferError, setTransferError] = useState<string | null>(null);
  const [rename, setRename] = useState<Record<string, string>>({});
  const [renaming, setRenaming] = useState<string | null>(null);
  const [openMore, setOpenMore] = useState<Record<string, boolean>>({});
  const [renameError, setRenameError] = useState<Record<string, string>>({});
  const [actionError, setActionError] = useState<string | null>(null);
  const [savingWallet, runWallet] = useSaveLock();
  const [savingEntry, runEntry] = useSaveLock();
  const [savingTransfer, runTransfer] = useSaveLock();

  function closeRename(id: string) {
    setRenaming(null);
    setRename(({ [id]: _, ...others }) => others);
    setRenameError(({ [id]: _, ...others }) => others);
  }

  async function createWallet() {
    const openingBalanceMinor = parseMoney(opening || '0', currency);
    if (!name.trim()) return setCreateError('Enter a wallet name.');
    if (openingBalanceMinor === null) return setCreateError(`Enter a valid opening balance in ${currency}.`);
    const error = await app.addWallet({ name: name.trim(), currency, openingBalanceMinor });
    if (error) return setCreateError(error);
    setName(''); setOpening(''); setCreateError(null); setNewOpen(false);
  }

  // Starts clean every time, or a deposit could be saved as the withdrawal chosen before.
  function openEntry() {
    setEntryWalletId(app.data.wallets[0].id); setEntryDirection('in'); setEntryAmount(''); setEntryDate(app.today); setEntryNote(''); setEntryError(null);
    setEntryOpen(true);
  }

  async function saveEntry() {
    const wallet = app.data.wallets.find((item) => item.id === entryWalletId);
    if (!wallet) return setEntryError('Choose a wallet.');
    const amountMinor = parseMoney(entryAmount, wallet.currency);
    if (amountMinor === null || amountMinor === 0) return setEntryError(amountHint(wallet.currency));
    if (!isValidDateStr(entryDate)) return setEntryError('Enter a real date in YYYY-MM-DD format.');
    const error = await app.addWalletEntry({ walletId: wallet.id, direction: entryDirection, amountMinor, date: entryDate, note: entryNote.trim() });
    if (error) return setEntryError(error);
    setEntryAmount(''); setEntryNote(''); setEntryError(null); setEntryOpen(false);
  }

  async function saveTransfer() {
    const from = app.data.wallets.find((item) => item.id === fromWalletId);
    const to = transferTargets.find((item) => item.id === toWalletId) ?? transferTargets[0];
    if (!from || !to) return setTransferError('Choose both wallets.');
    if (from.id === to.id || from.currency !== to.currency) return setTransferError('Choose two different wallets with the same currency.');
    const amountMinor = parseMoney(transferAmount, from.currency);
    if (amountMinor === null || amountMinor === 0) return setTransferError(amountHint(from.currency));
    if (!isValidDateStr(transferDate)) return setTransferError('Enter a real date in YYYY-MM-DD format.');
    const error = await app.addWalletTransfer({ fromWalletId: from.id, toWalletId: to.id, amountMinor, date: transferDate, note: transferNote.trim() });
    if (error) return setTransferError(error);
    setTransferAmount(''); setTransferNote(''); setTransferError(null); setTransferOpen(false);
  }

  const selectedEntryWallet = app.data.wallets.find((wallet) => wallet.id === entryWalletId) ?? app.data.wallets[0];
  const transferFrom = app.data.wallets.find((wallet) => wallet.id === fromWalletId) ?? app.data.wallets[0];
  const transferTargets = transferFrom ? walletsInCurrency(app.data.wallets, transferFrom.currency).filter((wallet) => wallet.id !== transferFrom.id) : [];
  const hasWallets = app.data.wallets.length > 0;
  const movements = useMemo(() => walletMovements(app.data), [app.data]);
  const activity = useMemo(() => {
    const byWallet = new Map<string, WalletMovement[]>();
    for (const movement of latestActivity(movements, movements.length)) {
      const list = byWallet.get(movement.walletId);
      if (list) list.push(movement); else byWallet.set(movement.walletId, [movement]);
    }
    return byWallet;
  }, [movements]);
  const totalsByCurrency = [...new Set(app.data.wallets.map((wallet) => wallet.currency))].map((walletCurrency) => ({
    currency: walletCurrency,
    total: app.data.wallets
      .filter((wallet) => wallet.currency === walletCurrency)
      .reduce((sum, wallet) => sum + walletBalance(app.data, wallet.id), 0),
  }));

  return (
    <>
      <SectionTitle>Wallets</SectionTitle>
      <Text style={[typography.secondary, { color: c.sub, marginBottom: space.md }]}>Transfers use one currency; balances can go below zero.</Text>
      <Card style={{ gap: 12, padding: compact ? 16 : 20 }}>
        <View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', columnGap: 12 }}>
            <Text style={[typography.cardTitle, { color: c.text }]}>Your wallet overview</Text>
            <Text style={[typography.caption, { color: c.primary, fontWeight: '700' }]}>{countOf(countRecords(movements), 'movement')}</Text>
          </View>
          <Text style={[typography.caption, { color: c.sub, marginTop: 3 }]}>Opening amounts plus saved movements.</Text>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          <StatTile label="Wallets" value={`${app.data.wallets.length}`} detail="Tracked accounts" tone="primary" />
          {totalsByCurrency.map((item) => (
            <StatTile key={item.currency} label={`${item.currency} total`} value={formatMoney(item.total, item.currency)} detail="Across wallets" />
          ))}
        </View>
      </Card>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: space.md }}>
        {hasWallets ? (
          <>
            <Button label="＋ Add funds or withdrawal" expanded={entryOpen} disabled={entryOpen} style={{ flexGrow: 1 }} onPress={openEntry} />
            <Button kind="secondary" label="＋ Transfer" expanded={transferOpen} disabled={transferOpen} style={{ flexGrow: 1 }} onPress={() => { setFromWalletId(app.data.wallets[0].id); setToWalletId(''); setTransferDate(app.today); setTransferOpen(true); }} />
          </>
        ) : null}
        <Button kind={hasWallets ? 'secondary' : 'primary'} label="＋ Add wallet" expanded={newOpen} disabled={newOpen} style={{ flexGrow: 1 }} onPress={() => { setCurrency(app.data.settings.currency); setNewOpen(true); }} />
      </View>
      {hasWallets && entryOpen ? (
        <Card>
          <SectionTitle>Manual wallet entry</SectionTitle>
          <Chips label="Wallet" options={app.data.wallets.map((wallet) => wallet.id)} labels={Object.fromEntries(app.data.wallets.map((wallet) => [wallet.id, `${wallet.name} - ${wallet.currency}`]))} value={selectedEntryWallet.id} onChange={setEntryWalletId} />
          <Chips label="Direction" options={['in', 'out'] as const} labels={{ in: 'Add funds', out: 'Withdrawal' }} value={entryDirection} onChange={setEntryDirection} />
          <Field label={`Amount - ${selectedEntryWallet.currency}`} value={entryAmount} onChangeText={setEntryAmount} keyboardType="decimal-pad" />
          <DateField value={entryDate} onChange={setEntryDate} today={app.today} />
          <Field label="Note - optional" value={entryNote} onChangeText={setEntryNote} maxLength={500} />
          {entryError ? <Text accessibilityRole="alert" style={{ color: c.danger, marginBottom: 8 }}>{entryError}</Text> : null}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button label="Save entry" disabled={savingEntry} style={{ flex: 1 }} onPress={() => { void runEntry(saveEntry); }} />
            <Button kind="secondary" label="Cancel" disabled={savingEntry} onPress={() => setEntryOpen(false)} />
          </View>
        </Card>
      ) : null}
      {hasWallets && transferOpen ? (
        <Card>
          <SectionTitle>Transfer between wallets</SectionTitle>
          <Chips label="From" options={app.data.wallets.map((wallet) => wallet.id)} labels={Object.fromEntries(app.data.wallets.map((wallet) => [wallet.id, `${wallet.name} - ${wallet.currency}`]))} value={transferFrom.id} onChange={(id) => { setFromWalletId(id); const source = app.data.wallets.find((wallet) => wallet.id === id); if (source && source.id === toWalletId) setToWalletId(''); }} />
          {transferTargets.length ? <Chips label="To - same currency only" options={transferTargets.map((wallet) => wallet.id)} labels={Object.fromEntries(transferTargets.map((wallet) => [wallet.id, wallet.name]))} value={transferTargets.some((wallet) => wallet.id === toWalletId) ? toWalletId : transferTargets[0].id} onChange={setToWalletId} /> : <Text style={[typography.secondary, { color: c.sub, marginBottom: 8 }]}>Create another {transferFrom.currency} wallet before transferring.</Text>}
          <Field label={`Amount - ${transferFrom.currency}`} value={transferAmount} onChangeText={setTransferAmount} keyboardType="decimal-pad" />
          <DateField value={transferDate} onChange={setTransferDate} today={app.today} />
          <Field label="Note - optional" value={transferNote} onChangeText={setTransferNote} maxLength={500} />
          {transferError ? <Text accessibilityRole="alert" style={{ color: c.danger, marginBottom: 8 }}>{transferError}</Text> : null}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button label="Save transfer" disabled={!transferTargets.length || savingTransfer} style={{ flex: 1 }} onPress={() => { void runTransfer(saveTransfer); }} />
            <Button kind="secondary" label="Cancel" disabled={savingTransfer} onPress={() => setTransferOpen(false)} />
          </View>
        </Card>
      ) : null}
      {newOpen ? (
        <Card>
          <SectionTitle>New wallet</SectionTitle>
          <Field label="Wallet name" value={name} onChangeText={setName} maxLength={80} />
          <CurrencyPicker label="Currency - fixed" value={currency} onChange={setCurrency} />
          <Field label={`Opening balance - ${currency}`} value={opening} onChangeText={setOpening} keyboardType="decimal-pad" />
          {createError ? <Text accessibilityRole="alert" style={{ color: c.danger, marginBottom: 8 }}>{createError}</Text> : null}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button label="Create wallet" disabled={savingWallet} style={{ flex: 1 }} onPress={() => { void runWallet(createWallet); }} />
            <Button kind="secondary" label="Cancel" disabled={savingWallet} onPress={() => setNewOpen(false)} />
          </View>
        </Card>
      ) : null}
      {app.data.wallets.length === 0 ? <EmptyState title="No wallets yet" hint="Create wallets for cash, a bank account, or a mobile wallet." /> : app.data.wallets.map((wallet) => {
        const linked = activity.get(wallet.id);
        const isReferenced = walletIsReferenced(app.data, wallet.id);
        const showMore = !!openMore[wallet.id];
        return (
          <Card key={wallet.id} style={{ gap: 10 }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', columnGap: 12, rowGap: 6 }}>
              <View style={{ flexShrink: 1 }}>
                <Text style={[typography.cardTitle, { color: c.text }]}>{wallet.name}</Text>
                <Text style={[typography.caption, { color: c.sub, marginTop: 3 }]}>{wallet.currency} - opening {formatMoney(wallet.openingBalanceMinor, wallet.currency)}</Text>
              </View>
              <View style={{ alignItems: 'flex-end', marginLeft: 'auto' }}>
                <Text style={[typography.caption, { color: c.sub }]}>Current balance</Text>
                <Text style={[typography.pageTitle, { color: c.primary, fontSize: 22, lineHeight: 28 }]}>{formatMoney(walletBalance(app.data, wallet.id), wallet.currency)}</Text>
              </View>
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <Button size="compact" kind="secondary" label={showMore ? 'More ▲' : 'More ▼'} accessibilityLabel={`More for ${wallet.name}`} expanded={showMore} onPress={() => setOpenMore((prev) => ({ ...prev, [wallet.id]: !showMore }))} />
              {showMore ? (
                <>
                  <Button size="compact" kind="secondary" label="Rename" accessibilityLabel={`Rename wallet ${wallet.name}`} expanded={renaming === wallet.id} disabled={renaming === wallet.id} onPress={() => { if (renaming) closeRename(renaming); setRenaming(wallet.id); }} />
                  <AttachButtons recordType="wallet" recordId={wallet.id} />
                  {!isReferenced ? <ConfirmButton size="compact" label="Delete wallet" accessibilityLabel={`Delete wallet ${wallet.name}`} onConfirm={async () => setActionError(await app.deleteWallet(wallet.id))} /> : null}
                </>
              ) : null}
            </View>
            {renaming === wallet.id ? (
              <View>
                <Field label="Rename wallet" value={rename[wallet.id] ?? wallet.name} onChangeText={(value) => setRename({ ...rename, [wallet.id]: value })} maxLength={80} error={renameError[wallet.id]} />
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <Button label="Save name" style={{ flex: 1 }} onPress={async () => {
                    const newName = (rename[wallet.id] ?? wallet.name).trim();
                    if (!newName) return setRenameError({ ...renameError, [wallet.id]: 'Enter a wallet name.' });
                    const error = await app.renameWallet(wallet.id, newName);
                    if (error) return setRenameError({ ...renameError, [wallet.id]: error });
                    closeRename(wallet.id);
                  }} />
                  <Button kind="secondary" label="Cancel" onPress={() => closeRename(wallet.id)} />
                </View>
              </View>
            ) : null}
            <ReceiptAttachments recordType="wallet" recordId={wallet.id} part="files" />
            {linked ? <WalletActivity movements={linked} currency={wallet.currency} /> : null}
          </Card>
        );
      })}
      {actionError ? <Text accessibilityRole="alert" style={{ color: c.danger, marginBottom: 8 }}>{actionError}</Text> : null}
    </>
  );
}
