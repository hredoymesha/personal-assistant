import { Alert } from 'react-native';
import { allowExactReminders, exactRemindersAllowed, reminderPermission } from '../services/reminders';
import { asyncStorageStore } from '../storage/asyncStorageStore';
import { whenSplashGone } from './splashGone';

export const ON_TIME_ASKED_KEY = 'aio.reminders.on-time-asked';

let asking = false;

/**
 * Android 14+ turns "Alarms & reminders" off for new installs, so reminders can come minutes
 * late. Google wants an explanation before sending people to that setting, and only once.
 */
export async function askForOnTimeRemindersOnce(): Promise<void> {
  if (asking) return;
  asking = true;
  try {
    await whenSplashGone();
    await ask();
  } finally {
    asking = false;
  }
}

async function ask(): Promise<void> {
  if ((await reminderPermission()) !== 'granted') return;
  if (await exactRemindersAllowed()) return;
  if ((await asyncStorageStore.getItem(ON_TIME_ASKED_KEY)) !== null) return;
  await asyncStorageStore.setItem(ON_TIME_ASKED_KEY, new Date().toISOString());
  Alert.alert(
    'Get reminders on time',
    'To save battery, Android may deliver reminders a few minutes late. Turn on "Alarms & reminders" for Personal Assistant on the next screen to get them on the minute, even during a phone call.',
    [
      { text: 'Not now', style: 'cancel' },
      { text: 'Turn on', onPress: () => { allowExactReminders().catch(() => {}); } },
    ],
  );
}
