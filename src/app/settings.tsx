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
import { backupRoom, inspectBackup, isEncryptedBackupText, isPasteTooLong, makeBackupPlaintext, parsePlainBackup, PASTE_TOO_LONG_MESSAGE } from '../storage/backup';
import { Banner, Button, Card, Chips, ConfirmButton, ExpandableSection, Field, ProgressBar, Screen, SectionTitle } from '../ui/components';
import { CurrencyPicker } from '../ui/CurrencyPicker';
import { CreateEncryptedBackup, UnlockBackup, VerifyBackup } from '../ui/EncryptedBackup';
import { GoogleDriveBackupSection } from '../ui/GoogleDriveBackupModal';
import ContactsSync from '../ui/ContactsSync';
import { EmergencyNumberSettings } from '../ui/EmergencySOS';
import { ReminderSettingsCard } from '../ui/Reminders';
import { type as typography, useTheme } from '../ui/theme';
import { inspectWebStorage, requestWebStoragePersistence, type WebStorageStatus } from '../services/webStorage';
import { daysRemainingInTrash } from '../domain/trash';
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
    return <Banner tone="danger" text={`Your data is too large for a backup: ${size}. Remove some receipt photos, then back up again. The plain-text JSON export still saves your records, but it cannot be restored as it is.`} />;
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
  // Only while that item is still in Trash; once it is deleted for good the reason no longer applies.
  const trashErrorText = trashError && data.trash.some((item) => item.id === trashError.itemId) ? trashError.text : null;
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
        ? { tone: 'info', text: 'The browser agreed to keep this data. Keep an encrypted backup anyway, for moving to another device.' }
        : { tone: 'info', text: 'Not this time. Your data is saved here either way. Chrome and Edge usually agree once the site is bookmarked or installed (Install app in the address bar) and you have used it for a while, so it is worth asking again later. Keep an encrypted backup in the meantime.' });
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
      const rows = parseExpenseCsv(trimmed, data.settings.currency, data.settings.customCurrencies);
      if (!rows.length) return setMsg({ tone: 'danger', text: 'No rows found.' });
      setPendingCsv(rows); setPendingJson(null); setMsg(null);
    }
  }
  const exportUnreadable = () => run(async () => {
    const raw = await app.getUnreadableCopy();
    if (!raw) throw new Error('No unreadable copy is stored.');
    await exportTextFile(`personal-assistant-unreadable-data-${today}.txt`, raw, 'text/plain', { moveBeforeShare: true });
    setMsg({ tone: 'info', text: 'Saved the unreadable data as plain text so it can be inspected or repaired. It may contain your private records.' });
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
              This browser keeps a local copy of your data. The browser may clear it when storage is under pressure, so keep an encrypted backup for moving or recovering your data.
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
          <Text style={[typography.body, { color: c.sub, marginBottom: 8 }]}>Phone and browser data are separate. To move your data, create an encrypted backup here and restore it on the other device. The backup can include wallets, mess records, and contacts that you chose to cache.</Text>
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
                <Banner tone="danger" text="Plain-text exports are not encrypted. Anyone with the file can read your records. Use the encrypted backup when possible." />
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
                ℹ️ Capabilities: Includes Monthly Money Cycle commitments - {pendingJson.cycleBills.length} bills. Restoring into older Personal Assistant versions that lack Cycle capabilities will not display Cycle records.
              </Text>
            </View>
          ) : null}
          <Text style={{ color: c.danger, marginVertical: 8 }}>This REPLACES all data currently on this device - you can undo right after.</Text>
          {data.trash.length ? (
            <Text style={{ color: c.sub, marginBottom: 8 }}>
              Backups do not include Trash, so the {data.trash.length} {data.trash.length === 1 ? 'item' : 'items'} in Trash on this device will be gone after restoring.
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
                      return setRestoreMsg({ tone: 'danger', text: `Import blocked: ${res.error}. Prior data preserved.` });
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
                ? `A copy of your data was saved before your last undo at ${new Date(undoSnapshot.timestamp).toLocaleTimeString()}. You can return to your latest data within 24 hours.`
                : `A copy of your data was saved before your last restore at ${new Date(undoSnapshot.timestamp).toLocaleTimeString()}. You can go back to that data within 24 hours. The copy holds only what was on this device before.`}
            </Text>
            <Text style={{ color: c.primary, fontSize: 12, fontWeight: '600', marginBottom: 8 }}>
              Your current data will be saved first, so you can return to it.
            </Text>
            {changeSummary.hasChanges ? (
              <View style={{ backgroundColor: c.border, padding: 8, borderRadius: 6, marginBottom: 8 }}>
                <Text style={{ color: c.text, fontSize: 12, fontWeight: '600' }}>
                  ⚠️ Notice: {changeSummary.totalChanges} local changes ({changeSummary.details}) made since this snapshot will be replaced.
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
                      ? 'Latest data restored. Pre-undo state captured.'
                      : 'Previous device data restored successfully. Current data was saved so you can Redo anytime.',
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
                  return setRestoreMsg({ tone: 'danger', text: `Import blocked: ${res.error}. Prior data preserved.` });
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

      {app.loadError ? (
        <Card>
          <Text style={{ color: c.danger, marginBottom: 8 }}>On the last start Personal Assistant could not read the saved data: {app.loadError}. A raw copy was kept. It is replaced if unreadable data is found again, so export it now if you need it.</Text>
          <Button kind="secondary" label="Export unreadable data copy" onPress={exportUnreadable} />
        </Card>
      ) : null}

      <SectionTitle>Sample data</SectionTitle>
      <Card>
        {hasSample ? <Button kind="secondary" label="Remove sample data" onPress={app.removeSample} /> : <Button kind="secondary" label="Load labelled sample data" onPress={app.loadSample} />}
      </Card>

      <SectionTitle>Security self-test</SectionTitle>
      <Card>
        <Text style={[typography.body, { color: c.sub, marginBottom: 8 }]}>This checks the encryption tools available on this device, including secure random numbers, AES encryption, the phone&apos;s secure key vault, and backup encryption time. It does not read or change your data.</Text>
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
          This optional check measures how quickly this device can protect a synthetic 1 MB backup. It does not read, change, upload, or delete your data.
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
            {/* Shown here, not in the backup section, so the reason sits next to the Restore button. */}
            {trashErrorText ? <View style={{ marginBottom: 10 }}><Banner tone="danger" text={trashErrorText} /></View> : null}
            {data.trash.map((item) => (
              <View key={item.id} style={{ borderTopWidth: 1, borderTopColor: c.border, paddingVertical: 10, gap: 6 }}>
                <Text style={[typography.cardTitle, { color: c.text }]}>{item.title}</Text>
                <Text style={[typography.caption, { color: c.sub }]}>
                  {TRASH_TYPE_LABELS[item.itemType]} · {daysRemainingInTrash(item.deletedAt)} days remaining
                </Text>
                <View style={{ flexDirection: 'column', gap: 8 }}>
                  <Button
                    kind="secondary"
                    size="compact"
                    label="Restore"
                    accessibilityLabel={`Restore ${item.title}`}
                    onPress={() => { void app.restoreTrash(item.id).then((error) => setTrashError(error ? { itemId: item.id, text: error } : null)); }}
                    style={{ flex: 1 }}
                  />
                  <ConfirmButton
                    size="compact"
                    label="Delete permanently"
                    accessibilityLabel={`Delete ${item.title} forever`}
                    confirmLabel="Tap again to delete forever"
                    onConfirm={() => { void app.deleteTrashItem(item.id); }}
                    style={{ flex: 1 }}
                  />
                </View>
              </View>
            ))}
            <View style={{ flexDirection: 'column', gap: 8, marginTop: 10 }}>
              <Button kind="secondary" label="Remove expired" onPress={() => { void app.purgeTrash(); }} style={{ flex: 1 }} />
              <ConfirmButton
                label={`Empty Trash (${data.trash.length})`}
                confirmLabel={`Tap again to delete all ${data.trash.length} forever`}
                onConfirm={() => { void app.emptyTrash(); }}
                style={{ flex: 1 }}
              />
            </View>
          </>
        )}
      </Card>

      <SectionTitle>Delete data</SectionTitle>
      <Card>
        {deleteMsg ? <Banner tone={deleteMsg.tone} text={deleteMsg.text} /> : null}
        {confirmDelete ? (
          <>
            <Text style={{ color: c.danger, marginBottom: 8 }}>This permanently erases all Personal Assistant data on this device/browser, including receipt photos and the copies kept for Undo restore. It also signs out of Google Drive and forgets the automatic backup passphrase. Backups already in your Google Drive stay there. It cannot be undone. Export a backup first if unsure.</Text>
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
                  <Text style={[typography.body, { color: c.text }]}>Personal Assistant stores tasks, expenses, savings, debts, wallets, mess records, Cycle records, receipt attachments and optional cached contacts locally on the device or in browser storage. The app does not add its own encryption to this working data.</Text>
                  <Text style={[typography.body, { color: c.text }]}>The app requires no account and uses no advertising or analytics SDK. No app server receives your records.</Text>
                  <Text style={[typography.body, { color: c.text }]}>Emergency SOS asks for your location only when you tap &quot;Send my location to someone&quot;, and only while the app is open. The location goes only to the person you pick in the share menu. It is not saved or uploaded. Calling the emergency number opens your phone app; Personal Assistant cannot confirm that the call got through.</Text>
                  <Text style={[typography.body, { color: c.text }]}>Phone contacts are read only after permission and a manual Refresh action. Cached contact fields remain local and may be included in backups.</Text>
                  <Text style={[typography.body, { color: c.text }]}>The microphone is used only while you speak a Quick command. Your voice goes to the speech service of your phone or browser, usually Google&apos;s, which turns it into text under its own privacy policy. Personal Assistant does not record or keep the sound.</Text>
                  <Text style={[typography.body, { color: c.text }]}>Encrypted backups use AES-256-GCM and a passphrase-derived key. Plain-text exports are readable and include a warning. Google Drive backup stays off until you connect your own Google account.</Text>
                  <Text style={[typography.body, { color: c.text }]}>You can delete records, restore supported records from Trash, or erase app data. Downloaded or shared backups remain outside the app and must be deleted separately.</Text>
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
            onPress={() => { void app.removeCustomCurrency(code).then(setError); }}
          />
        ))}
      </View>
      {error ? <Banner tone="danger" text={error} /> : null}
    </View>
  );
}
