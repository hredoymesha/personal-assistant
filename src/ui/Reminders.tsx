import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Linking, View } from 'react-native';
import { parseTimeInput } from '../domain/dates';
import {
  earlyTimesAfter,
  keyDueDate,
  liveSnoozes,
  openReminderKeys,
  reminderSettings,
  remindersShowingNow,
  remindersToSchedule,
  taskToFinish,
} from '../domain/reminders';
import type { ReminderSettings } from '../domain/types';
import {
  allowExactReminders,
  allowReminderNotifications,
  clearShownReminders,
  dismissReminder,
  exactRemindersAllowed,
  loadEarlyTimes,
  loadSnoozes,
  onOtherTabSave,
  onReminderAction,
  onReminderPermissionChange,
  reminderPermission,
  remindersCanNotify,
  remindersUseSystemNotifications,
  saveEarlyTimes,
  saveSnoozes,
  scheduleReminders,
  snoozeReminder,
  SNOOZE_ACTION,
  tryReminderNotification,
  type ReminderAction,
} from '../services/reminders';
import { asyncStorageStore } from '../storage/asyncStorageStore';
import { savedData } from '../storage/savedData';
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

/** Keeps the reminders in step with tasks, bills and reminder settings. */
export function ReminderSync() {
  const app = useApp();
  const { status, data } = app;
  const latest = useRef(app);
  useEffect(() => { latest.current = app; });
  const lastPlan = useRef<string | null>(null);
  const lastAllowed = useRef<string | null>(null);
  // Runs one update at a time so a slow one cannot leave old reminders behind a newer one.
  const queue = useRef<Promise<void>>(Promise.resolve());
  // Another tab has saved, so this one cannot save until it reads the data again.
  const outdated = useRef(false);
  const pressToFinish = useRef<ReminderAction | null>(null);
  const exact = useExactReminders();
  const { value: permission, refresh: refreshPermission } = useReminderPermission();

  const update = useCallback(async () => {
    const now = new Date();
    const current = outdated.current ? await savedData() : latest.current.data;
    const early = await loadEarlyTimes(asyncStorageStore);
    const plan = remindersToSchedule(current, now, early);
    const snoozes = await loadSnoozes(asyncStorageStore);
    const live = liveSnoozes(snoozes, current, now);
    const findOpen = (keys: string[]) => openReminderKeys(keys, current);
    const allowed = JSON.stringify([exact, permission]);
    const signature = JSON.stringify([allowed, plan, live]);
    if (signature !== lastPlan.current) {
      const inFront = AppState.currentState !== 'background';
      if (inFront) {
        // A browser asks only after a tap, so there the question stays in Settings.
        if (remindersUseSystemNotifications && plan.length && permission === 'ask') await askForPermissionOnce().then(refreshPermission, () => {});
        // Not awaited: the question waits for the logo screen, and reminders should not wait for it.
        if (plan.length && !exact) askForOnTimeRemindersOnce().catch(() => {});
      }
      if (live.length !== snoozes.length) await saveSnoozes(live, asyncStorageStore);
      // Alarms set before exact timing was allowed (or after it was taken away) are set again.
      const all = allowed !== lastAllowed.current;
      await scheduleReminders(plan, live, { all, findOpen: reminderSettings(current).enabled ? findOpen : undefined });
      const nextEarly = earlyTimesAfter(permission === 'granted' ? plan : [], early, now);
      if (JSON.stringify(nextEarly) !== JSON.stringify(early)) await saveEarlyTimes(nextEarly, asyncStorageStore);
      lastAllowed.current = allowed;
      // A question skipped in the background is asked when the app is back in front.
      lastPlan.current = inFront ? signature : null;
    }
    await clearShownReminders(findOpen);
  }, [exact, permission, refreshPermission]);
  const run = useCallback(() => { queue.current = queue.current.then(update).catch(() => { lastPlan.current = null; }); }, [update]);

  useEffect(() => {
    if (status !== 'ready' || !remindersCanNotify || exact === null || permission === null) return;
    // Android stops timers once the app leaves the screen, so a change made just before is not left waiting.
    if (AppState.currentState === 'background') { run(); return; }
    let timer: ReturnType<typeof setTimeout> | null = setTimeout(() => { timer = null; run(); }, 800);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background' && timer === null) return;
      if (timer !== null) clearTimeout(timer);
      timer = null;
      run();
    });
    return () => {
      if (timer !== null) clearTimeout(timer);
      subscription.remove();
    };
  }, [status, data, exact, permission, run]);

  useEffect(() => {
    return onOtherTabSave(() => {
      outdated.current = true;
      if (status === 'ready' && remindersCanNotify) run();
    });
  }, [status, run]);

  const finish = useCallback((press: ReminderAction) => {
    if (outdated.current) {
      outdated.current = false;
      pressToFinish.current = press;
      latest.current.retryLoad();
      return;
    }
    const id = taskToFinish(press.key, latest.current.data.tasks);
    if (id) latest.current.toggleTask(id, keyDueDate(press.key));
  }, []);
  useEffect(() => {
    const press = pressToFinish.current;
    if (!press || status !== 'ready') return;
    pressToFinish.current = null;
    finish(press);
  }, [status, data, finish]);

  useEffect(() => {
    if (status !== 'ready' || !remindersCanNotify) return;
    return onReminderAction((press) => {
      if (press.action === SNOOZE_ACTION) {
        // In the queue, so a rebuild running at the same moment cannot clear the new snooze.
        queue.current = queue.current.then(() => snoozeReminder(press, asyncStorageStore)).catch(() => {});
        return;
      }
      void dismissReminder(press.notificationId);
      finish(press);
    });
  }, [status, finish]);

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
    const stop = onReminderPermissionChange(refresh);
    return () => { subscription.remove(); stop(); };
  }, [refresh]);
  return { value, refresh };
}

/** A browser notification is easily missed or not allowed, so on the web due reminders are also listed on Home. */
export function InAppReminders() {
  const { data } = useApp();
  const { c } = useTheme();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const showing = useMemo(() => remindersShowingNow(data, now), [data, now]);
  if (remindersUseSystemNotifications || showing.length === 0) return null;
  const line = [typography.secondary, { color: c.warn, fontWeight: '500' as const }];
  return (
    <Banner tone="warn">
      {showing.slice(0, 5).map((r) => (
        // A long name is cut after two lines; the time or the amount after it stays.
        <View key={r.key} style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 4 }}>
          <Text numberOfLines={2} style={[line, { flexShrink: 1, maxWidth: '100%' }]}>{r.title}: {r.ending ? r.body.slice(0, -r.ending.length).trimEnd() : r.body}</Text>
          {r.ending ? <Text style={line}>{r.ending}</Text> : null}
        </View>
      ))}
      {showing.length > 5 ? <Text style={line}>and {showing.length - 5} more</Text> : null}
    </Banner>
  );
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

  const allowNotifications = async () => {
    const allowed = await allowReminderNotifications().catch(() => false);
    permission.refresh();
    if (allowed && !(await tryReminderNotification().catch(() => false))) {
      setMsg({ tone: 'danger', text: 'This device is holding back notifications from the browser. Allow them in its notification settings.' });
    }
    return allowed;
  };

  const turnOn = async () => {
    setMsg(null);
    // On the web reminders show on Home even if the browser's question is left unanswered.
    if (!remindersUseSystemNotifications) save({ enabled: true });
    const allowed = await allowNotifications();
    if (!remindersUseSystemNotifications) return;
    if (!allowed) {
      setMsg({ tone: 'danger', text: 'Notifications are blocked for Personal Assistant. Allow them in your phone settings, then try again.' });
      return;
    }
    save({ enabled: true });
  };

  const parsedTime = parseTimeInput(time);
  const timeError = time === current.time || parsedTime ? null : 'Use a time like 9:00 am or 18:30.';

  // A restore changes the saved time under the field. The field follows, or the autosave below
  // would take its old time for a typed one. The user's own "9:00 am" stays as written.
  const [savedTime, setSavedTime] = useState(current.time);
  if (savedTime !== current.time) {
    setSavedTime(current.time);
    if (parsedTime !== current.time) setTime(current.time);
  }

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
          ? 'Notifications for tasks with a due date and for unpaid Cycle bills. They are set on this phone only and update by themselves.'
          : remindersCanNotify
            ? 'Shown at the top of Home, and as notifications while the app is open.'
            : 'Shown at the top of Home while the app is open.'}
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
          {remindersCanNotify && (permission.value === 'ask' || permission.value === 'blocked') ? (
            <View style={{ gap: 8, marginBottom: 12 }}>
              <Text style={[typography.secondary, { color: c.sub }]}>
                Notifications are off, so reminders can&apos;t ring yet.
              </Text>
              {!remindersUseSystemNotifications && permission.value === 'blocked' ? (
                <Text style={[typography.secondary, { color: c.sub }]}>Allow them for this site in the browser&apos;s settings.</Text>
              ) : <Button
                kind="secondary"
                label="Allow notifications"
                onPress={() => {
                  if (permission.value === 'blocked') { Linking.openSettings().catch(() => setMsg({ tone: 'danger', text: 'Open Settings > Apps > Personal Assistant > Notifications.' })); return; }
                  setMsg(null);
                  void allowNotifications();
                }}
              />}
            </View>
          ) : null}
          {exact === false ? (
            <View style={{ gap: 8, marginBottom: 12 }}>
              <Text style={[typography.secondary, { color: c.sub }]}>
                Android may send reminders a few minutes late. For exact times, allow &quot;Alarms &amp; reminders&quot;.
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
