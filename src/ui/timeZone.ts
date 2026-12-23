import { reloadAppAsync } from 'expo';
import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';

const zoneNow = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const zoneAtStart = zoneNow();

/**
 * On the phone the app keeps the time zone it started with, so after a trip "today" and every
 * reminder would be hours off. Starting again when the app comes back to the front picks up the new one.
 */
export function useRestartOnNewTimeZone(): void {
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active' && zoneNow() !== zoneAtStart) reloadAppAsync('Time zone changed').catch(() => {});
    });
    return () => subscription.remove();
  }, []);
}
