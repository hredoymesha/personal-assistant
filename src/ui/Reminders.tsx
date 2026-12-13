import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Linking, View } from 'react-native';
import { parseTimeInput } from '../domain/dates';
import { liveSnoozes, reminderSettings, remindersShowingNow, remindersToSchedule, taskToFinish } from '../domain/reminders';
import type { ReminderSettings } from '../domain/types';
import {
  allowExactReminders,
  allowReminderNotifications,
  dismissReminder,
  exactRemindersAllowed,
  loadSnoozes,
  onReminderAction,
  reminderPermission,
  remindersUseSystemNotifications,
  saveSnoozes,
  scheduleReminders,
  snoozeReminder,
  SNOOZE_ACTION,
} from '../services/reminders';
import { asyncStorageStore } from '../storage/asyncStorageStore';
import { useApp } from '../state/AppProvider';
import { Banner, Button, Card, Chips, Field } from './components';
import { askForOnTimeRemindersOnce } from './onTimePrompt';
import { Text } from './Text';
import { type as typography, useTheme } from './theme';

// Device-local, like the permission itself: a restored backup must not make the phone ask again.
const ASKED_KEY = 'aio.reminders.permission-asked';

/** Asks once, the first time there is a reminder to set; after that only Settings asks. */
async function askForPermissionOnce(): Promise<void> {
  if ((await reminderPermission()) !== 'ask') return;
  if ((await asyncStorageStore.getItem(ASKED_KEY)) !== null) return;
  await asyncStorageStore.setItem(ASKED_KEY, new Date().toISOString());
  await allowReminderNotifications();
}

/** Rebuilds the phone's scheduled reminders whenever tasks, bills or reminder settings change. */
export function ReminderSync() {
  const app = useApp();
  const { status, data } = app;
  const latest = useRef(app);
  useEffect(() => { latest.current = app; });
  const lastPlan = useRef<string | null>(null);
  // Runs one rebuild at a time so a slow one cannot leave old reminders behind a newer one.
  const queue = useRef<Promise<void>>(Promise.resolve());
  const exact = useExactReminders();
  const { value: permission, refresh: refreshPermission } = useReminderPermission();

  useEffect(() => {
    if (status !== 'ready' || !remindersUseSystemNotifications || exact === null || permission === null) return;
    const handle = setTimeout(() => {
      const plan = remindersToSchedule(data, new Date());
      // Alarms set before exact timing was allowed (or after it was taken away) are set again.
      const signature = JSON.stringify([exact, permission, plan]);
      if (signature === lastPlan.current) return;
      lastPlan.current = signature;
      queue.current = queue.current
        .then(() => (plan.length && permission === 'ask' ? askForPermissionOnce().then(refreshPermission, () => {}) : undefined))
        .then(() => {
          // Not awaited: the question waits for the logo screen, and reminders should not wait for it.
          if (plan.length && !exact) askForOnTimeRemindersOnce().catch(() => {});
        })
        .then(async () => {
          const all = await loadSnoozes(asyncStorageStore);
          const live = liveSnoozes(all, data, new Date());
          if (live.length !== all.length) await saveSnoozes(live, asyncStorageStore);
          await scheduleReminders(plan, live);
        })
        .catch(() => { lastPlan.current = null; });
    }, 800);
    return () => clearTimeout(handle);
  }, [status, data, exact, permission, refreshPermission]);

  useEffect(() => {
    if (status !== 'ready' || !remindersUseSystemNotifications) return;
    return onReminderAction((press) => {
      if (press.action === SNOOZE_ACTION) {
        // In the queue, so a rebuild running at the same moment cannot clear the new snooze.
        queue.current = queue.current.then(() => snoozeReminder(press, asyncStorageStore)).catch(() => {});
        return;
      }
      void dismissReminder(press.notificationId);
      const id = taskToFinish(press.key, latest.current.data.tasks);
      if (id) latest.current.toggleTask(id);
    });
  }, [status]);

  return null;
}

/** Whether Android lets reminders ring on time, checked again each time the app comes to the front. */
function useExactReminders(): boolean | null {
  const [exact, setExact] = useState<boolean | null>(remindersUseSystemNotifications ? null : true);
  useEffect(() => {
    if (!remindersUseSystemNotifications) return;
    const check = () => { exactRemindersAllowed().then(setExact, () => setExact(false)); };
    check();
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') check(); });
    return () => subscription.remove();
  }, []);
  return exact;
}

/** Notification permission, checked again each time the app comes to the front. */
function useReminderPermission(): { value: 'granted' | 'ask' | 'blocked' | null; refresh: () => void } {
  const [value, setValue] = useState<'granted' | 'ask' | 'blocked' | null>(null);
  const refresh = useCallback(() => { reminderPermission().then(setValue, () => setValue('blocked')); }, []);
  useEffect(() => {
    refresh();
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') refresh(); });
    return () => subscription.remove();
  }, [refresh]);
  return { value, refresh };
}

/** On the web nothing can ring later, so due reminders are listed on Home while the app is open. */
export function InAppReminders() {
  const { data } = useApp();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const showing = useMemo(() => remindersShowingNow(data, now), [data, now]);
  if (remindersUseSystemNotifications || showing.length === 0) return null;
  const lines = showing.slice(0, 5).map((r) => `${r.title}: ${r.body}`);
  if (showing.length > 5) lines.push(`and ${showing.length - 5} more`);
  return <Banner tone="warn" text={lines.join('\n')} />;
}

const WHEN_LABELS: Record<ReminderSettings['when'], string> = { same_day: 'On the due day', day_before: '1 day before' };

export function ReminderSettingsCard() {
  const app = useApp();
  const { c } = useTheme();
  const current = reminderSettings(app.data);
  const exact = useExactReminders();
  const permission = useReminderPermission();
  const [time, setTime] = useState(current.time);
  const [msg, setMsg] = useState<{ tone: 'info' | 'danger'; text: string } | null>(null);

  const save = (next: Partial<ReminderSettings>) => app.setSettings({ reminders: { ...current, ...next } });

  const turnOn = async () => {
    setMsg(null);
    const allowed = await allowReminderNotifications().catch(() => false);
    if (!allowed) {
      setMsg({ tone: 'danger', text: 'Notifications are blocked for Personal Assistant. Allow them in your phone settings, then try again.' });
      return;
    }
    save({ enabled: true });
  };

  const parsedTime = parseTimeInput(time);
  const timeError = time === current.time || parsedTime ? null : 'Use a time like 9:00 am or 18:30.';

  // Closing the Android keyboard with Back does not blur the field, so a valid time is also saved
  // shortly after typing stops, and when the screen closes before that.
  const saveRef = useRef(save);
  const pendingTime = useRef<string | null>(null);
  useEffect(() => { saveRef.current = save; });
  useEffect(() => {
    if (!parsedTime || parsedTime === current.time) { pendingTime.current = null; return; }
    pendingTime.current = parsedTime;
    const timer = setTimeout(() => { pendingTime.current = null; saveRef.current({ time: parsedTime }); }, 1500);
    return () => clearTimeout(timer);
  }, [parsedTime, current.time]);
  useEffect(() => () => { if (pendingTime.current) saveRef.current({ time: pendingTime.current }); }, []);

  return (
    <Card>
      <Text style={[typography.body, { color: c.sub, marginBottom: 12 }]}>
        {remindersUseSystemNotifications
          ? 'Get a notification for tasks with a due date and for unpaid Cycle bills. Reminders are set on this phone only and update when you change, pay, finish or delete an item.'
          : 'In the browser, reminders show at the top of Home while the app is open. The phone app can also send notifications.'}
      </Text>
      {msg ? <View style={{ marginBottom: 12 }}><Banner tone={msg.tone} text={msg.text} /></View> : null}
      {current.enabled ? (
        <>
          <Chips label="Remind me" options={['same_day', 'day_before'] as const} labels={WHEN_LABELS} value={current.when} onChange={(when) => save({ when })} />
          <Field
            label="Time of day"
            value={time}
            onChangeText={setTime}
            onBlur={() => { if (parsedTime) { setTime(parsedTime); save({ time: parsedTime }); } }}
            onSubmitEditing={() => { if (parsedTime) { setTime(parsedTime); save({ time: parsedTime }); } }}
            error={timeError}
            placeholder="09:00"
            maxLength={8}
            keyboardType="default"
          />
          {remindersUseSystemNotifications && (permission.value === 'ask' || permission.value === 'blocked') ? (
            <View style={{ gap: 8, marginBottom: 12 }}>
              <Text style={[typography.secondary, { color: c.sub }]}>
                Notifications are off for Personal Assistant, so reminders can&apos;t ring yet.
              </Text>
              <Button
                kind="secondary"
                label="Allow notifications"
                onPress={() => {
                  if (permission.value === 'blocked') { Linking.openSettings().catch(() => setMsg({ tone: 'danger', text: 'Open Settings > Apps > Personal Assistant > Notifications.' })); return; }
                  allowReminderNotifications().then(permission.refresh, permission.refresh);
                }}
              />
            </View>
          ) : null}
          {exact === false ? (
            <View style={{ gap: 8, marginBottom: 12 }}>
              <Text style={[typography.secondary, { color: c.sub }]}>
                Android may deliver reminders a few minutes late to save battery. To get them on time, allow &quot;Alarms &amp; reminders&quot; for Personal Assistant.
              </Text>
              <Button kind="secondary" label="Allow on-time reminders" onPress={() => { allowExactReminders().catch(() => setMsg({ tone: 'danger', text: 'Could not open the Android setting. Open Settings > Apps > Personal Assistant > Alarms & reminders.' })); }} />
            </View>
          ) : null}
          <Button kind="secondary" label="Turn reminders off" onPress={() => save({ enabled: false })} />
        </>
      ) : (
        <Button label="Turn reminders on" onPress={() => void turnOn()} />
      )}
    </Card>
  );
}
