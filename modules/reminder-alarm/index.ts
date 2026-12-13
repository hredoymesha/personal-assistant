import { requireOptionalNativeModule } from 'expo';

interface ReminderAlarm {
  setTimes(times: number[]): void;
  addTime(time: number): void;
}

// Android only; absent on web and in tests.
const native = requireOptionalNativeModule<ReminderAlarm>('ReminderAlarm');

// Extra ringing during calls must never stop the reminders themselves from being scheduled.
function quietly(run: (alarm: ReminderAlarm) => void) {
  if (!native) return;
  try {
    run(native);
  } catch {
    // The notification still shows and rings as usual outside calls.
  }
}

/** Every time a reminder rings, in milliseconds; replaces the previous list. */
export function setInCallReminderTimes(times: number[]): void {
  quietly((alarm) => alarm.setTimes(times));
}

export function addInCallReminderTime(time: number): void {
  quietly((alarm) => alarm.addTime(time));
}
