import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { Platform, View } from 'react-native';
import { Text } from '../ui/Text';
import { expensesToCsv, parseExpenseCsv, type CsvImportRow } from '../domain/csv';
import { partitionDuplicates } from '../domain/duplicates';
import { newId } from '../domain/ids';
import type { AppData, TrashItemType } from '../domain/types';
import { exportTextFile, pickTextFile } from '../services/files';
import { systemRandom } from '../services/random';
import { runSelfTest, type SelfTestResult } from '../services/selfTest';
import { runKdfBenchmark, type FullBenchmarkSuiteResult } from '../services/kdfBenchmark';
import { secureVault } from '../services/vault';
import {
  executeRestoreWithRollback,
  executeUndoWithCapture,
  getPreRestoreSnapshot,
  clearPreRestoreSnapshot,
  purgeExpiredSnapshot,
  computeDataChanges,
  RestoreSnapshot,
} from '../services/restoreRollback';
import { useApp } from '../state/AppProvider';
import { MAX_IMPORT_CHARS } from '../storage/repository';
import { backupRoom, inspectBackup, isBinaryText, isEncryptedBackupText, isPasteTooLong, makeBackupPlaintext, NOT_A_BACKUP_MESSAGE, parsePlainBackup, PASTE_TOO_LONG_MESSAGE } from '../storage/backup';
import { Banner, Button, Card, Chips, ConfirmButton, ExpandableSection, Field, ListPart, ProgressBar, Screen, SectionTitle } from '../ui/components';
import { CurrencyPicker } from '../ui/CurrencyPicker';
import { CreateEncryptedBackup, UnlockBackup, VerifyBackup } from '../ui/EncryptedBackup';
import { GoogleDriveBackupSection } from '../ui/GoogleDriveBackupModal';
import ContactsSync from '../ui/ContactsSync';
import { EmergencyNumberSettings } from '../ui/EmergencySOS';
import { ReminderSettingsCard } from '../ui/Reminders';
import { type as typography, useTheme } from '../ui/theme';
import { ignoreRepeat } from '../ui/useSaveLock';
import { inspectWebStorage, requestWebStoragePersistence, type WebStorageStatus } from '../services/webStorage';
import { daysRemainingInTrash, messForTrash, trashTitleWith, walletsForTrash } from '../domain/trash';
import { trashRows } from '../domain/trashList';
import { PAGE_SIZE, pageOf, partStart } from '../domain/paging';
import { countOf } from '../domain/plural';
import { withoutOrphanReceipts } from '../domain/receiptOwners';

// Same items, same order on both lines, so a restore can be compared at a glance.
function dataCounts(d: AppData): string {
  return [
    countOf(d.tasks.filter((t) => !t.deletedAt).length, 'task'),
    countOf(d.expenses.length, 'expense'),
    countOf(d.goals.length, 'savings goal'),
    countOf(d.debts.length, 'debt'),
    countOf(d.wallets.length, 'wallet'),
    countOf(d.messGroups.length, 'mess group'),
    countOf(d.messExpenses.length, 'mess expense'),
    countOf((d.cycleBills ?? []).length, 'bill'),
    // Counted as they will be after restoring: receipts of records deleted for good are left out.
    countOf(withoutOrphanReceipts(d).receiptAttachments.length, 'receipt'),
    countOf(d.syncedContacts.length, 'cached contact'),
  ].join(', ');
}

const megabytes = (chars: number) => (chars < 100_000 ? 'under 0.1 MB' : `about ${(chars / 1_000_000).toFixed(1)} MB`);

/** Shown above the backup buttons, so a backup that is getting too big is noticed before it is needed. */
function BackupRoomNote({ data }: { data: AppData }) {
  const { c } = useTheme();
  // Tabs stay mounted, and measuring means writing the whole backup text, so only while Settings is shown
  const [shown, setShown] = useState(true);
  useFocusEffect(useCallback(() => {
    setShown(true);
    return () => setShown(false);
  }, []));
  const room = useMemo(() => (shown ? backupRoom(data) : null), [shown, data]);
  if (!room) return null;
  const size = `${megabytes(room.used)} of ${room.limit / 1_000_000} MB`;
  if (room.state === 'too_large') {
    return <Banner tone="danger" text={`Your data is too large for a backup (${size}). Remove some receipt photos and try again. A plain-text export still works, but cannot be restored.`} />;
  }
  if (room.state === 'nearly_full') {
    return <Banner tone="warn" text={`Backups are nearly full: ${size}. Remove receipt photos you no longer need, or backups will soon stop working.`} />;
  }
  return <Text style={[typography.body, { color: c.sub, marginBottom: 8 }]}>Backup size: {size}.</Text>;
}

const TRASH_TYPE_LABELS: Record<TrashItemType, string> = {
  task: 'Task', expense: 'Expense', debt: 'Debt', goal: 'Savings goal',
  wallet: 'Wallet', wallet_entry: 'Wallet entry', wallet_transfer: 'Wallet transfer',
  mess_group: 'Mess group', mess_member: 'Mess member', mess_meal: 'Mess meal', mess_expense: 'Mess expense',
  daily_expense_field: 'Daily sheet column', daily_expense_sheet: 'Daily sheet', daily_expense: 'Daily sheet entry',
  cycle_group: 'Bill group', cycle_bill: 'Bill', cycle_income: 'Income', cycle_payment: 'Bill payment',
};

export default function Settings() {
  const app = useApp();
  const { data, today } = app;
  const { c } = useTheme();
  const [msg, setMsg] = useState<{ tone: 'info' | 'danger'; text: string } | null>(null);
  // Shown where the restore and undo cards are, since the section above may be closed
  const [restoreMsg, setRestoreMsg] = useState<{ tone: 'info' | 'danger'; text: string } | null>(null);
  const [trashError, setTrashError] = useState<{ itemId: string; text: string } | null>(null);
  const [trashLimit, setTrashLimit] = useState(PAGE_SIZE);
  const trashList = useMemo(() => trashRows(data.trash), [data.trash]);
  const trashPage = pageOf(trashList, trashLimit, 'item');
  const trashTitle = trashTitleWith(walletsForTrash(data.wallets, data.trash), messForTrash(data.messGroups, data.messMembers, data.trash));
  const [storageMsg, setStorageMsg] = useState<{ tone: 'info' | 'danger'; text: string } | null>(null);
  const [paste, setPaste] = useState('');
  const [pasteError, setPasteError] = useState<string | null>(null);
  const [pendingJson, setPendingJson] = useState<AppData | null>(null);
  const [pendingEnc, setPendingEnc] = useState<string | null>(null);
  const [fromEncrypted, setFromEncrypted] = useState(false);
  const [showPlain, setShowPlain] = useState(false);
  const [showPrivacyPolicy, setShowPrivacyPolicy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testProgress, setTestProgress] = useState(0);
  const [testResults, setTestResults] = useState<SelfTestResult[] | null>(null);
  const [benchmarking, setBenchmarking] = useState(false);
  const [benchProgress, setBenchProgress] = useState<{ stage: string; percent: number }>({ stage: '', percent: 0 });
  const [benchResult, setBenchResult] = useState<FullBenchmarkSuiteResult | null>(null);
  const cancelBenchmarkRef = useRef(false);
  const [pendingCsv, setPendingCsv] = useState<CsvImportRow[] | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteMsg, setDeleteMsg] = useState<{ tone: 'info' | 'danger'; text: string } | null>(null);
  const [driveSectionKey, setDriveSectionKey] = useState(0);
  const [deletePhrase, setDeletePhrase] = useState('');
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [replacePhrase, setReplacePhrase] = useState('');
  const [includeDup, setIncludeDup] = useState(false);
  const [undoSnapshot, setUndoSnapshot] = useState<RestoreSnapshot | null>(null);
  const [webStorageStatus, setWebStorageStatus] = useState<WebStorageStatus | null>(null);
  const hasSample = [
    ...data.tasks,
    ...data.expenses,
    ...data.goals,
    ...data.debts,
    ...(data.cycleGroups ?? []),
    ...(data.cycleBills ?? []),
    ...(data.cycleIncomes ?? []),
    ...(data.cyclePayments ?? []),
    ...(data.cycleBillOverrides ?? []),
    ...(data.cycleMonthLockEvents ?? []),
    ...data.wallets,
    ...data.walletEntries,
    ...data.walletTransfers,
    ...data.syncedContacts,
    ...data.messGroups,
    ...data.messMembers,
    ...data.messMeals,
    ...data.messExpenses,
    ...data.dailyExpenseFields,
    ...data.dailyExpenseSheets,
    ...data.dailyExpenseEntries,
  ].some((x) => x.sample);

  useEffect(() => {
    void purgeExpiredSnapshot();
    void getPreRestoreSnapshot().then((snap) => setUndoSnapshot(snap));
  }, []);

  const refreshWebStorageStatus = async () => {
    setWebStorageStatus(await inspectWebStorage());
  };

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const timer = setTimeout(() => { void refreshWebStorageStatus(); }, 0);
    return () => clearTimeout(timer);
  }, []);

  const requestWebStorage = async () => {
    try {
      const granted = await requestWebStoragePersistence();
      await refreshWebStorageStatus();
      setStorageMsg(granted
        ? { tone: 'info', text: 'The browser will keep this data. Still keep an encrypted backup for moving devices.' }
        : { tone: 'info', text: 'Not this time. Your data is still saved here. Chrome and Edge usually agree after the site is installed or bookmarked and used for a while, so ask again later. Keep an encrypted backup meanwhile.' });
    } catch (e) {
      setStorageMsg({ tone: 'danger', text: e instanceof Error ? e.message : 'The browser did not answer.' });
    }
  };

  const onPasteChange = (text: string) => {
    if (isPasteTooLong(text)) {
      setPaste('');
      setPasteError(PASTE_TOO_LONG_MESSAGE);
      return;
    }
    setPasteError(null);
    setPaste(text);
  };

  const run = async (fn: () => Promise<void>) => {
    try { await fn(); } catch (e) { setMsg({ tone: 'danger', text: e instanceof Error ? e.message : 'Something went wrong' }); }
  };

  const exportJson = () => run(async () => {
    const text = makeBackupPlaintext(data);
    await exportTextFile(`personal-assistant-backup-${today}.json`, text, 'application/json', { moveBeforeShare: true });
    const restorable = text.length <= MAX_IMPORT_CHARS ? '' : ' It is too large to restore as it is.';
    setMsg({ tone: 'info', text: `Plain-text backup created. It isn't encrypted, so anyone with the file can read your records.${restorable}` });
  });
  const exportCsv = () => run(async () => {
    await exportTextFile(`personal-assistant-expenses-${today}.csv`, expensesToCsv(data.expenses), 'text/csv', { moveBeforeShare: true });
    setMsg({ tone: 'info', text: "Expenses CSV created. It isn't encrypted." });
  });

  function stage(text: string) {
    const trimmed = text.trim();
    if (!trimmed) return setMsg({ tone: 'danger', text: 'Nothing to import.' });
    if (isEncryptedBackupText(trimmed)) {
      const info = inspectBackup(trimmed);
      if (!info.ok) return setMsg({ tone: 'danger', text: info.message });
      setPendingEnc(trimmed); setPendingJson(null); setPendingCsv(null); setMsg(null);
      return;
    }
    if (trimmed.startsWith('{')) {
      const r = parsePlainBackup(trimmed);
      if (!r.ok) return setMsg({ tone: 'danger', text: `Cannot import: ${r.error}` });
      setPendingJson(r.data); setFromEncrypted(false); setPendingEnc(null); setPendingCsv(null); setConfirmReplace(false); setReplacePhrase(''); setMsg(null);
    } else {
      if (isBinaryText(trimmed)) return setMsg({ tone: 'danger', text: NOT_A_BACKUP_MESSAGE });
      const rows = parseExpenseCsv(trimmed, data.settings.currency, data.settings.customCurrencies);
      if (!rows.length) return setMsg({ tone: 'danger', text: 'No rows found.' });
      setPendingCsv(rows); setPendingJson(null); setMsg(null);
    }
  }
  const exportUnreadable = () => run(async () => {
    const raw = await app.getUnreadableCopy();
    if (!raw) throw new Error('No unreadable copy is stored.');
    await exportTextFile(`personal-assistant-unreadable-data-${today}.txt`, raw, 'text/plain', { moveBeforeShare: true });
    setMsg({ tone: 'info', text: 'Saved the unreadable data as plain text for checking or repair. It may contain private records.' });
  });
  const chooseFile = () => run(async () => { const t = await pickTextFile(); if (t !== null) stage(t); });

  const validRows = pendingCsv?.filter((r) => r.expense) ?? [];
  const parts = partitionDuplicates(validRows.map((r) => ({ ...r.expense!, line: r.line })), data.expenses);
  const goodRows = (includeDup ? [...parts.fresh, ...parts.duplicates] : parts.fresh).map((r) => ({ line: r.line, expense: r }));
  const badRows = pendingCsv?.filter((r) => r.error) ?? [];

  return (
    <Screen title="Settings">
      <SectionTitle>Preferences</SectionTitle>
      <Card>
        <Chips label="Theme" options={['system', 'light', 'dark'] as const} labels={{ system: 'System', light: 'Light', dark: 'Dark' }} value={data.settings.theme} onChange={(theme) => app.setSettings({ theme })} />
        <CurrencyPicker label="Default currency - for new entries" value={data.settings.currency} onChange={(currency) => app.setSettings({ currency })} />
        <Text style={[typography.secondary, { color: c.sub }]}>Changing currency does not convert existing amounts.</Text>
        <CustomCurrencyList />
      </Card>

      <SectionTitle>Reminders</SectionTitle>
      <ReminderSettingsCard />

      <SectionTitle>Emergency SOS</SectionTitle>
      <EmergencyNumberSettings />

      {Platform.OS === 'web' ? (
        <ExpandableSection title="Browser storage">
          <Card>
            <Text style={[typography.body, { color: c.sub }]}>
              Your data is kept in this browser, which may clear it if space runs low. Keep an encrypted backup.
            </Text>
            <Text style={[typography.body, { color: c.text, marginTop: 10 }]}>
              Persistent storage: {webStorageStatus === null ? 'checking…' : !webStorageStatus.supported ? 'unsupported' : webStorageStatus.persisted ? 'granted' : 'not granted'}
            </Text>
            {webStorageStatus?.supported && webStorageStatus.quotaBytes !== null ? (
              <Text style={[typography.secondary, { color: c.sub, marginTop: 4 }]}>
                Browser quota estimate: {Math.round(webStorageStatus.quotaBytes / 1024 / 1024)} MB
              </Text>
            ) : null}
            {webStorageStatus?.supported && !webStorageStatus.persisted ? (
              <Button kind="secondary" label="Ask the browser to keep this data" onPress={() => void requestWebStorage()} style={{ marginTop: 12 }} />
            ) : null}
            {storageMsg ? <View style={{ marginTop: 12 }}><Banner tone={storageMsg.tone} text={storageMsg.text} /></View> : null}
          </Card>
        </ExpandableSection>
      ) : null}

      <ContactsSync />

      <ExpandableSection title="Backup & move your data">
        {msg ? <Banner tone={msg.tone} text={msg.text} /> : null}
        <BackupRoomNote data={data} />
        <Card>
          <Text style={[typography.body, { color: c.sub, marginBottom: 8 }]}>Phone and browser data are separate. To move data, make an encrypted backup here and restore it on the other device.</Text>
          <View style={{ gap: 8 }}>
            <CreateEncryptedBackup data={data} today={today} onDone={setMsg} />
            <VerifyBackup />
            <Button kind="secondary" label="Restore from file…" onPress={chooseFile} />
          </View>
          <View style={{ marginTop: 12 }}>
            <Field label="Paste backup text - encrypted backup, backup JSON, or expenses CSV" value={paste} onChangeText={onPasteChange} error={pasteError} multiline />
            <Button kind="secondary" label="Review pasted text" onPress={() => stage(paste)} />
          </View>
          <View style={{ marginTop: 12 }}>
            {showPlain ? (
              <>
                <Banner tone="danger" text="Plain-text exports are not encrypted: anyone with the file can read them. Use the encrypted backup when you can." />
                <View style={{ gap: 8, marginTop: 8 }}>
                  <Button kind="secondary" label="Export plain-text backup - JSON" onPress={exportJson} />
                  <Button kind="secondary" label="Export expenses - plain-text CSV" onPress={exportCsv} />
                  <Button kind="secondary" label="Hide plain-text options" onPress={() => setShowPlain(false)} />
                </View>
              </>
            ) : <Button kind="secondary" label="Plain-text export options…" onPress={() => setShowPlain(true)} />}
          </View>
        </Card>
      </ExpandableSection>

      <ExpandableSection title="Google Drive Cloud Backup">
        <GoogleDriveBackupSection
          key={driveSectionKey}
          data={data}
          today={today}
          onRestoreStarted={() => { setPendingJson(null); setPendingEnc(null); setPendingCsv(null); }}
          onRestoreRequested={(backupData) => {
            setPendingJson(backupData);
            setFromEncrypted(true);
            setConfirmReplace(false);
            setReplacePhrase('');
            setRestoreMsg(null);
          }}
        />
      </ExpandableSection>

      {pendingEnc ? <UnlockBackup text={pendingEnc} onCancel={() => setPendingEnc(null)} onUnlocked={(d) => { setPendingJson(d); setFromEncrypted(true); setConfirmReplace(false); setReplacePhrase(''); setPendingEnc(null); setPaste(''); }} /> : null}

      {pendingJson ? (
        <Card>
          <Text style={{ color: c.text, fontWeight: '700', marginBottom: 4 }}>{fromEncrypted ? 'Review decrypted backup' : 'Review import'}</Text>
          <Text style={{ color: c.text }}>In the backup: {dataCounts(pendingJson)}.</Text>
          <Text style={{ color: c.sub }}>Now on this device: {dataCounts(data)}.</Text>
          {pendingJson.cycleBills?.length ? (
            <View style={{ backgroundColor: c.border, padding: 8, borderRadius: 6, marginVertical: 6 }}>
              <Text style={{ color: c.text, fontSize: 12 }}>
                ℹ️ Includes {pendingJson.cycleBills.length} Cycle bills. Older app versions without Cycle will not show them.
              </Text>
            </View>
          ) : null}
          <Text style={{ color: c.danger, marginVertical: 8 }}>This REPLACES all data currently on this device - you can undo right after.</Text>
          {data.trash.length ? (
            <Text style={{ color: c.sub, marginBottom: 8 }}>
              Backups do not include Trash, so the {countOf(trashList.length, 'item')} in Trash on this device will be gone after restoring.
            </Text>
          ) : null}
          {!confirmReplace ? (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Button label="Continue to replace data" style={{ flex: 1 }} onPress={() => setConfirmReplace(true)} />
              <Button kind="secondary" label="Cancel" style={{ flex: 1 }} onPress={() => { setPendingJson(null); setFromEncrypted(false); }} />
            </View>
          ) : (
            <>
              <Text style={{ color: c.danger, fontSize: 13, marginBottom: 6 }}>Type REPLACE to confirm that current data will be overwritten.</Text>
              <Field
                label="Type REPLACE to confirm"
                value={replacePhrase}
                onChangeText={setReplacePhrase}
                autoCapitalize="characters"
                autoCorrect={false}
              />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Button
                  label="Replace my data"
                  disabled={replacePhrase.trim() !== 'REPLACE'}
                  style={{ flex: 1 }}
                  onPress={async () => {
                    const res = await executeRestoreWithRollback(pendingJson, data, (d) => app.replaceAll(d));
                    if (!res.ok) {
                      return setRestoreMsg({ tone: 'danger', text: `Not restored: ${res.error}. Nothing was changed.` });
                    }
                    setPendingJson(null);
                    setFromEncrypted(false);
                    setPaste('');
                    setConfirmReplace(false);
                    setReplacePhrase('');
                    const snap = await getPreRestoreSnapshot();
                    setUndoSnapshot(snap);
                    setRestoreMsg({ tone: 'info', text: 'Data restored successfully.' });
                  }}
                />
                <Button kind="secondary" label="Cancel" style={{ flex: 1 }} onPress={() => { setConfirmReplace(false); setReplacePhrase(''); }} />
              </View>
            </>
          )}
        </Card>
      ) : null}

      {restoreMsg ? <Banner tone={restoreMsg.tone} text={restoreMsg.text} /> : null}

      {undoSnapshot ? (() => {
        const changeSummary = computeDataChanges(data, undoSnapshot.data);
        const isRedo = undoSnapshot.kind === 'pre-undo';
        return (
          <Card>
            <Text style={{ color: c.text, fontWeight: '700', marginBottom: 4 }}>
              {isRedo ? 'Redo / Return to latest data' : 'Undo recent restore'}
            </Text>
            <Text style={{ color: c.sub, fontSize: 13, marginBottom: 4 }}>
              {isRedo
                ? `Your latest data from before the undo (${new Date(undoSnapshot.timestamp).toLocaleTimeString()}) was kept. You can return to it within 24 hours.`
                : `Your data from before the restore (${new Date(undoSnapshot.timestamp).toLocaleTimeString()}) was kept. You can go back to it within 24 hours.`}
            </Text>
            <Text style={{ color: c.primary, fontSize: 12, fontWeight: '600', marginBottom: 8 }}>
              Your current data will be saved first, so you can return to it.
            </Text>
            {changeSummary.hasChanges ? (
              <View style={{ backgroundColor: c.border, padding: 8, borderRadius: 6, marginBottom: 8 }}>
                <Text style={{ color: c.text, fontSize: 12, fontWeight: '600' }}>
                  ⚠️ {changeSummary.totalChanges} changes made since then ({changeSummary.details}) will be lost.
                </Text>
              </View>
            ) : null}
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Button
                kind="secondary"
                label={isRedo ? 'Redo - return to my latest data' : 'Undo restore - revert to previous data'}
                style={{ flex: 1 }}
                onPress={async () => {
                  const res = await executeUndoWithCapture(undoSnapshot.id, data, (d) => app.replaceAll(d));
                  if (!res.ok) {
                    return setRestoreMsg({ tone: 'danger', text: res.error });
                  }
                  const snap = await getPreRestoreSnapshot();
                  setUndoSnapshot(snap);
                  setRestoreMsg({
                    tone: 'info',
                    text: isRedo
                      ? 'Latest data is back.'
                      : 'Previous data is back. You can Redo within 24 hours.',
                  });
                }}
              />
              <Button
                kind="secondary"
                label="Dismiss"
                onPress={async () => {
                  await clearPreRestoreSnapshot();
                  setUndoSnapshot(null);
                }}
              />
            </View>
          </Card>
        );
      })() : null}

      {pendingCsv ? (
        <Card>
          <Text style={{ color: c.text, fontWeight: '700', marginBottom: 4 }}>Review CSV import</Text>
          <Text style={{ color: c.text }}>{countOf(goodRows.length, 'row')} will be added. {countOf(badRows.length, 'invalid row')} skipped.</Text>
          {parts.duplicates.length ? (
            <>
              <Text style={{ color: c.warn, marginTop: 4 }}>{parts.duplicates.length === 1 ? '1 row looks' : `${parts.duplicates.length} rows look`} identical to expenses you already have and {parts.duplicates.length === 1 ? 'is' : 'are'} {includeDup ? 'INCLUDED' : 'skipped'}.</Text>
              <Button kind="secondary" label={includeDup ? 'Skip duplicates' : 'Include duplicates anyway'} onPress={() => setIncludeDup((v) => !v)} style={{ marginTop: 6 }} />
            </>
          ) : null}
          {badRows.slice(0, 5).map((r) => <Text key={r.line} style={{ color: c.danger, fontSize: 14 }}>Line {r.line}: {r.error}</Text>)}
          {goodRows.slice(0, 3).map((r) => <Text key={r.line} style={{ color: c.sub, fontSize: 14 }}>Line {r.line}: {r.expense!.date} · {r.expense!.amountMinor} minor {r.expense!.currency} · {r.expense!.category}</Text>)}
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
            <Button
              label={`Add ${countOf(goodRows.length, 'expense')}`}
              disabled={!goodRows.length}
              style={{ flex: 1 }}
              onPress={async () => {
                const target = {
                  ...data,
                  expenses: [
                    ...data.expenses,
                    ...goodRows.map((r) => {
                      const { line: _l, ...e } = r.expense;
                      return { ...e, id: newId('exp'), sample: false, originalText: null };
                    }),
                  ],
                };
                const res = await executeRestoreWithRollback(target, data, (d) => app.replaceAll(d));
                if (!res.ok) {
                  return setRestoreMsg({ tone: 'danger', text: `Not imported: ${res.error}. Nothing was changed.` });
                }
                setPendingCsv(null);
                setPaste('');
                setIncludeDup(false);
              }}
            />
            <Button kind="secondary" label="Cancel" style={{ flex: 1 }} onPress={() => setPendingCsv(null)} />
          </View>
        </Card>
      ) : null}

      {app.loadError && app.unreadableCopyKept ? (
        <Card>
          <Text style={{ color: c.danger, marginBottom: 8 }}>On the last start the saved data could not be read ({app.loadError}). A copy was kept, but the next failure replaces it, so export it now if you need it.</Text>
          <Button kind="secondary" label="Export unreadable data copy" onPress={exportUnreadable} />
        </Card>
      ) : null}

      <SectionTitle>Sample data</SectionTitle>
      <Card>
        {hasSample ? <Button kind="secondary" label="Remove sample data" onPress={app.removeSample} /> : <Button kind="secondary" label="Load labelled sample data" onPress={app.loadSample} />}
      </Card>

      <SectionTitle>Security self-test</SectionTitle>
      <Card>
        <Text style={[typography.body, { color: c.sub, marginBottom: 8 }]}>Checks this device&apos;s encryption tools and backup speed. Your data is not read or changed.</Text>
        <Button kind="secondary" label={testing ? 'Running… - up to a minute' : 'Run self-test'} disabled={testing} onPress={async () => {
          setTesting(true); setTestResults(null); setTestProgress(0);
          try { setTestResults(await runSelfTest({ random: systemRandom, vault: secureVault, includeKdf: true, onProgress: setTestProgress })); }
          catch { setTestResults([{ name: 'Self-test', status: 'fail', detail: 'Could not run.' }]); }
          finally { setTesting(false); }
        }} />
        {testing ? <View style={{ marginTop: 8 }}><ProgressBar pct={Math.round(testProgress * 100)} label="Self-test progress" /></View> : null}
        {testResults ? testResults.map((r) => (
          <Text key={r.name} style={{ color: r.status === 'fail' ? c.danger : r.status === 'skip' ? c.sub : c.success, marginTop: 6, fontSize: 14 }}>
            {r.status === 'pass' ? '✓' : r.status === 'fail' ? '✗' : '–'} {r.name}{r.ms !== undefined ? ` - ${(r.ms / 1000).toFixed(1)} s` : ''}: {r.detail}
          </Text>
        )) : null}
      </Card>

      <SectionTitle>Encryption speed check</SectionTitle>
      <Card>
        <Text style={[typography.secondary, { color: c.sub, marginBottom: 10 }]}>
          Times how fast this device encrypts a 1 MB test backup. Your data is not touched.
        </Text>
        {!benchmarking ? (
          <Button
            kind="secondary"
            label={benchResult ? 'Run the check again' : 'Check encryption speed'}
            onPress={async () => {
              setBenchmarking(true);
              setBenchResult(null);
              setBenchProgress({ stage: 'Starting benchmark...', percent: 0 });
              cancelBenchmarkRef.current = false;
              try {
                const res = await runKdfBenchmark({
                  onProgress: (p) => setBenchProgress({ stage: p.stage, percent: p.percent }),
                  shouldCancel: () => cancelBenchmarkRef.current,
                });
                setBenchResult(res);
              } catch (err) {
                setMsg({ tone: 'danger', text: err instanceof Error ? err.message : 'Benchmark failed' });
              } finally {
                setBenchmarking(false);
              }
            }}
          />
        ) : (
          <View style={{ gap: 8 }}>
            <ProgressBar pct={benchProgress.percent} label={benchProgress.stage} />
            <Text style={[typography.caption, { color: c.sub }]}>{benchProgress.stage}</Text>
            <Button
              kind="danger"
              label="Cancel benchmark"
              onPress={() => {
                cancelBenchmarkRef.current = true;
              }}
            />
          </View>
        )}
        {benchResult ? (
          <View style={{ marginTop: 12, borderTopWidth: 1, borderTopColor: c.border, paddingTop: 10 }}>
            <Text style={[typography.cardTitle, { color: c.text, marginBottom: 8 }]}>
              Encryption speed results
            </Text>
            {benchResult.rows.map((row) => (
              <View key={row.target.label} style={{ marginBottom: 8, paddingBottom: 6, borderBottomWidth: 1, borderBottomColor: c.border }}>
                <Text style={[typography.secondary, { color: c.text, fontWeight: '600' }]}>
                  {row.status === 'pass' ? '✓' : row.status === 'timeout' ? '⏱' : '✗'} {row.target.label} - {row.target.ramBytes / (1024 * 1024)} MiB RAM:
                </Text>
                {row.status === 'pass' ? (
                  <>
                    <Text style={[typography.caption, { color: c.sub }]}>
                      • Pure KDF: {((row.pureKdfMs ?? 0) / 1000).toFixed(2)} s
                    </Text>
                    <Text style={[typography.caption, { color: c.sub }]}>
                      • Encrypt 1 MB: {((row.encrypt1MbMs ?? 0) / 1000).toFixed(2)} s
                    </Text>
                    <Text style={[typography.caption, { color: c.sub }]}>
                      • Decrypt 1 MB: {((row.decrypt1MbMs ?? 0) / 1000).toFixed(2)} s
                    </Text>
                    <Text style={[typography.caption, { color: c.success }]}>
                      • Archive valid: {row.archiveValid ? 'Yes, within the safe limits' : 'No'}
                    </Text>
                  </>
                ) : (
                  <Text style={[typography.caption, { color: c.danger }]}>
                    Status: {row.status.toUpperCase()} - {row.error}
                  </Text>
                )}
              </View>
            ))}
            {benchResult.cancellation ? (
              <Text style={[typography.caption, { color: c.sub, marginTop: 4 }]}>
                Cancellation latency (N=16,384): {benchResult.cancellation.cancelLatencyMs} ms
              </Text>
            ) : null}
          </View>
        ) : null}
      </Card>

      <SectionTitle>Trash</SectionTitle>
      <Card>
        {data.trash.length === 0 ? (
          <Text style={[typography.body, { color: c.sub }]}>Deleted records are kept here for 30 days before they expire.</Text>
        ) : (
          <>
            <Text style={[typography.body, { color: c.sub, marginBottom: 10 }]}>
              Deleted records stay here for up to 30 days. Backups and exports do not include Trash.
            </Text>
            <View style={{ flexDirection: 'column', gap: 8, marginBottom: 10 }}>
              <Button kind="secondary" label="Remove expired" onPress={() => { void app.purgeTrash(); }} style={{ flex: 1 }} />
              <ConfirmButton
                label={`Empty Trash (${trashList.length})`}
                confirmLabel={`Tap again to delete all ${trashList.length} forever`}
                onConfirm={() => { void app.emptyTrash(); }}
                style={{ flex: 1 }}
              />
            </View>
            <ListPart opened={trashPage.visible.length} onPrevious={setTrashLimit}>
              {trashPage.visible.map(({ item, entryCount }, index) => {
                if (index < partStart(trashPage.visible.length)) return null;
                const trashErrorText = trashError?.itemId === item.id ? trashError.text : null;
                return (
                  <View key={item.id} style={{ borderTopWidth: 1, borderTopColor: c.border, paddingVertical: 10, gap: 6 }}>
                    <Text style={[typography.cardTitle, { color: c.text }]}>{trashTitle(item)}</Text>
                    <Text style={[typography.caption, { color: c.sub }]}>
                      {TRASH_TYPE_LABELS[item.itemType]} · {entryCount ? `${countOf(entryCount, 'entry', 'entries')} · ` : ''}{countOf(daysRemainingInTrash(item.deletedAt), 'day')} remaining
                    </Text>
                    {trashErrorText ? <View style={{ marginBottom: 10 }}><Banner tone="danger" text={trashErrorText} /></View> : null}
                    <View style={{ flexDirection: 'column', gap: 8 }}>
                      <Button
                        kind="secondary"
                        size="compact"
                        label="Restore"
                        accessibilityLabel={`Restore ${trashTitle(item)}`}
                        onPress={ignoreRepeat(() => { void app.restoreTrash(item.id).then((error) => setTrashError(error ? { itemId: item.id, text: error } : null)); })}
                        style={{ flex: 1 }}
                      />
                      <ConfirmButton
                        size="compact"
                        label="Delete permanently"
                        accessibilityLabel={`Delete ${trashTitle(item)} forever`}
                        confirmLabel="Tap again to delete forever"
                        onConfirm={() => { void app.deleteTrashItem(item.id); }}
                        style={{ flex: 1 }}
                      />
                    </View>
                  </View>
                );
              })}
            </ListPart>
            {trashPage.caption ? <Text style={[typography.caption, { color: c.sub, marginVertical: 8 }]}>{trashPage.caption}</Text> : null}
            {trashPage.hidden ? <Button kind="secondary" label={`Show ${trashPage.nextCount} more`} accessibilityLabel={`Show ${countOf(trashPage.nextCount, 'more item')}`} onPress={() => setTrashLimit(trashPage.visible.length + PAGE_SIZE)} /> : null}
          </>
        )}
      </Card>

      <SectionTitle>Delete data</SectionTitle>
      <Card>
        {deleteMsg ? <Banner tone={deleteMsg.tone} text={deleteMsg.text} /> : null}
        {confirmDelete ? (
          <>
            <Text style={{ color: c.danger, marginBottom: 8 }}>This erases all app data here, including receipt photos and Undo copies. It also signs out of Google Drive and forgets the automatic backup passphrase. Backups in your Drive stay. This cannot be undone, so back up first if unsure.</Text>
            <Text style={{ color: c.danger, fontSize: 13, marginBottom: 6 }}>Type DELETE to confirm.</Text>
            <Field
              label="Type DELETE to confirm"
              value={deletePhrase}
              onChangeText={setDeletePhrase}
              autoCapitalize="characters"
              autoCorrect={false}
            />
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Button
                kind="danger"
                label="Yes, erase everything"
                disabled={deletePhrase.trim() !== 'DELETE'}
                style={{ flex: 1 }}
                onPress={async () => {
                  try {
                    await app.deleteEverything();
                    setConfirmDelete(false);
                    setDeletePhrase('');
                    setDeleteMsg({ tone: 'info', text: 'All local data erased.' });
                  } catch (e) {
                    setDeleteMsg({ tone: 'danger', text: e instanceof Error ? e.message : 'Some data could not be erased. Try again.' });
                  } finally {
                    setUndoSnapshot(null);
                    // The Drive card re-reads its sign-in state, which delete just removed.
                    setDriveSectionKey((k) => k + 1);
                  }
                }}
              />
              <Button kind="secondary" label="Cancel" style={{ flex: 1 }} onPress={() => { setConfirmDelete(false); setDeletePhrase(''); }} />
            </View>
          </>
        ) : <Button kind="danger" label="Delete all my data…" onPress={() => { setConfirmDelete(true); setDeletePhrase(''); setDeleteMsg(null); }} />}
      </Card>

      <ExpandableSection title="Privacy & storage">
        <Card>
          <View style={{ gap: 12 }}>
            <View>
              <Text style={[typography.cardTitle, { color: c.text, marginBottom: 4 }]}>Where your data lives</Text>
              <Text style={[typography.body, { color: c.text }]}>Your data stays on this device. Personal Assistant has no accounts, no servers and no analytics. Nothing is uploaded unless you speak a Quick command, which uses your phone or browser&apos;s speech service, or turn on Google Drive backup. That backup is encrypted and goes only to your own Google Drive, in the &quot;Personal Assistant Backups/&quot; folder.</Text>
            </View>
            <View>
              <Text style={[typography.cardTitle, { color: c.text, marginBottom: 4 }]}>Phone storage</Text>
              <Text style={[typography.body, { color: c.text }]}>On the phone, data is kept in the app&apos;s private storage, which other apps cannot read. The app does not encrypt this storage itself, so keep your phone locked.</Text>
            </View>
            <View>
              <Text style={[typography.cardTitle, { color: c.text, marginBottom: 4 }]}>Browser storage</Text>
              <Text style={[typography.body, { color: c.text }]}>In a browser, data is saved in that browser for this site only. It is not encrypted and is separate from the data on your phone.</Text>
            </View>
            <View>
              <Text style={[typography.cardTitle, { color: c.text, marginBottom: 4 }]}>Backup protection</Text>
              <Text style={[typography.body, { color: c.text }]}>Encrypted backups, whether local export or Google Drive, are protected with AES-256-GCM encryption using a passphrase only you know. There is no recovery if the passphrase is forgotten. Optional plain-text exports are readable by anyone who has the file.</Text>
            </View>
            <Button kind="secondary" label={showPrivacyPolicy ? 'Hide privacy policy' : 'Open privacy policy'} onPress={() => setShowPrivacyPolicy((value) => !value)} />
            {showPrivacyPolicy ? (
              <Card>
                <Text style={[typography.cardTitle, { color: c.text, marginBottom: 8 }]}>Personal Assistant Privacy Policy</Text>
                <View style={{ gap: 10 }}>
                  <Text style={[typography.body, { color: c.text }]}>Your tasks, expenses, savings, debts, wallets, mess and Cycle records, receipts and any contacts you import are stored on this device or in this browser. The app does not encrypt this working data itself.</Text>
                  <Text style={[typography.body, { color: c.text }]}>No account, no ads, no analytics. No app server receives your records.</Text>
                  <Text style={[typography.body, { color: c.text }]}>Emergency SOS reads your location only when you tap &quot;Send my location to someone&quot;, while the app is open. It goes only to the person you pick and is not saved or uploaded. Calling the emergency number opens your phone app; the app cannot confirm the call got through.</Text>
                  <Text style={[typography.body, { color: c.text }]}>Phone contacts are read only after you allow it and tap Refresh. They stay on the device and may be included in backups.</Text>
                  <Text style={[typography.body, { color: c.text }]}>The microphone is on only while you speak a Quick command. Your voice goes to your phone&apos;s or browser&apos;s speech service (usually Google), under its own privacy policy. The app does not record or keep the sound.</Text>
                  <Text style={[typography.body, { color: c.text }]}>Encrypted backups use AES-256-GCM and a passphrase-derived key. Plain-text exports are readable and include a warning. Google Drive backup stays off until you connect your own Google account.</Text>
                  <Text style={[typography.body, { color: c.text }]}>You can delete records, restore most of them from Trash, or erase all app data. Backups you downloaded or shared are outside the app; delete them separately.</Text>
                </View>
              </Card>
            ) : null}
          </View>
        </Card>
      </ExpandableSection>
    </Screen>
  );
}

function CustomCurrencyList() {
  const app = useApp();
  const { c } = useTheme();
  const [error, setError] = useState<string | null>(null);
  const custom = app.data.settings.customCurrencies ?? [];
  if (!custom.length) return null;
  return (
    <View style={{ marginTop: 12, gap: 8 }}>
      <Text style={[typography.secondary, { color: c.sub }]}>Your own currencies use 2 decimals. One can be removed once nothing uses it.</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {custom.map((code) => (
          <Button
            key={code}
            size="compact"
            kind="secondary"
            label={`Remove ${code}`}
            onPress={ignoreRepeat(() => { void app.removeCustomCurrency(code).then(setError); })}
          />
        ))}
      </View>
      {error ? <Banner tone="danger" text={error} /> : null}
    </View>
  );
}
