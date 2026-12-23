import type { KeptKey } from '../crypto/backup';

/** The key of the daily backup in a browser. The browser uses it, but never gives it out. */
export interface BrowserBackupKey {
  make(passphrase: string): Promise<void>;
  load(): Promise<KeptKey | null>;
  forget(): Promise<void>;
}

/** The phone keeps the passphrase in its secure storage instead. */
export const browserBackupKey: BrowserBackupKey | null = null;

export const oneTabAtATime = <T>(run: () => Promise<T>): Promise<T> => run();
