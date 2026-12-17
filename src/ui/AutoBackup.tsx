import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { autoBackupAvailable, backUpIfDue, backupWarning, getBackupStatus, INITIAL_BACKUP_STATUS, onBackupStatus, type BackupStatus } from '../services/autoBackup';
import { useApp } from '../state/AppProvider';
import { Banner } from './components';
import { whenSplashGone } from './splashGone';

// Encryption keeps the phone busy, so the first screen gets a moment to settle.
const START_DELAY_MS = 3000;

/** Makes the day's Drive backup when the app opens or comes back to the front. */
export function AutoBackup() {
  const { status, data } = useApp();
  const latest = useRef(data);
  useEffect(() => { latest.current = data; });

  useEffect(() => {
    if (status !== 'ready' || !autoBackupAvailable) return;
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

export function BackupWarning() {
  const status = useBackupStatus();
  const warning = autoBackupAvailable ? backupWarning(status) : null;
  return warning ? <Banner tone="warn" text={warning} /> : null;
}
