import { useEffect, useRef, useState } from 'react';
import { AppState, View } from 'react-native';
import {
  backsUpByItself,
  backUpByTap,
  backUpIfDue,
  backupWarning,
  getBackupStatus,
  hasOwnRecords,
  INITIAL_BACKUP_STATUS,
  isTapBackupDue,
  onBackupStatus,
  tapBackupRunning,
  type BackupStatus,
} from '../services/autoBackup';
import { isDriveConfigured, isDriveFeatureEnabled } from '../services/driveConfig';
import { onOtherTabSave } from '../services/reminders';
import { useApp } from '../state/AppProvider';
import { savedData } from '../storage/savedData';
import { Banner, Button } from './components';
import { whenSplashGone } from './splashGone';
import { space } from './theme';

// Encryption keeps the phone busy, so the first screen gets a moment to settle.
const START_DELAY_MS = 3000;

// Another tab has saved since this one read the data.
let outdated = false;

/** The newest data of this browser, also in a tab that has been left open since before a change. */
export function useNewestData() {
  const { data } = useApp();
  return async () => (outdated ? savedData() : data);
}

/** Makes the day's Drive backup when the app opens or comes back to the front. */
export function AutoBackup() {
  const { status, data } = useApp();
  const latest = useRef(data);
  useEffect(() => { latest.current = data; });

  useEffect(() => onOtherTabSave(() => { outdated = true; }), []);

  useEffect(() => {
    if (status !== 'ready' || !backsUpByItself) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const start = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        whenSplashGone().then(() => backUpIfDue(latest.current)).catch(() => {});
      }, START_DELAY_MS);
    };
    start();
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') start(); });
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, [status]);

  return null;
}

export function useBackupStatus(): BackupStatus {
  const [status, setStatus] = useState(INITIAL_BACKUP_STATUS);
  useEffect(() => {
    // A change heard while the saved copy is still being read is the newer of the two.
    let settled = false;
    const stop = onBackupStatus((changed) => { settled = true; setStatus(changed); });
    void getBackupStatus().then((saved) => { if (!settled) setStatus(saved); });
    return () => {
      settled = true;
      stop();
    };
  }, []);
  return status;
}

/** On Home: what is wrong with the automatic backup or, in a browser, the day's backup to tap. */
export function BackupWarning() {
  return backsUpByItself ? <AutoBackupProblem /> : <BackupDue />;
}

function AutoBackupProblem() {
  const warning = backupWarning(useBackupStatus());
  return warning ? <Banner tone="warn" text={warning} /> : null;
}

function BackupDue() {
  const { data } = useApp();
  const newestData = useNewestData();
  const status = useBackupStatus();
  const [busy, setBusy] = useState(() => tapBackupRunning() !== null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  // Started on Home, and Home was left and opened again meanwhile
  useEffect(() => {
    let alive = true;
    void Promise.resolve(tapBackupRunning()).then(() => { if (alive) setBusy(false); });
    return () => { alive = false; };
  }, []);

  if (!isDriveFeatureEnabled() || !isDriveConfigured()) return null;
  if (!isTapBackupDue(status)) return done ? <Banner text="Backed up to Google Drive." /> : null;
  if (!hasOwnRecords(data)) return null;

  const backUp = async () => {
    setBusy(true);
    setError(null);
    const result = await backUpByTap(newestData);
    setBusy(false);
    setDone(result?.status === 'success');
    if (result?.status === 'error') setError(result.error);
  };
  const problem = busy ? null : error ?? (status.needsUser ? status.lastError : null);

  return (
    <View style={{ marginBottom: space.md }}>
      <Banner tone={problem ? 'warn' : 'info'} text={problem ?? "Today's Google Drive backup is due."} />
      <Button kind="secondary" label={busy ? 'Backing up…' : 'Back up'} disabled={busy} onPress={() => void backUp()} />
    </View>
  );
}
