import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, View } from 'react-native';
import { isValidTimeStr } from '../domain/dates';
import { reminderSettings, remindersShowingNow, remindersToSchedule } from '../domain/reminders';
import type { ReminderSettings } from '../domain/types';
import {
  allowExactReminders,
  allowReminderNotifications,
  exactRemindersAllowed,
  remindersUseSystemNotifications,
  scheduleReminders,
} from '../services/reminders';
import { useApp } from '../state/AppProvider';
import { Banner, Button, Card, Chips, Field } from './components';
import { Text } from './Text';
import { type as typography, useTheme } from './theme';

/** Rebuilds the phone's scheduled reminders whenever tasks, bills or reminder settings change. */
export function ReminderSync() {
  const { status, data } = useApp();
  const lastPlan = useRef<string | null>(null);
  // Runs one rebuild at a time so a slow one cannot leave old reminders behind a newer one.
  const queue = useRef<Promise<void>>(Promise.resolve());
  const exact = useExactReminders();

  useEffect(() => {
    if (status !== 'ready' || !remindersUseSystemNotifications || exact === null) return;
    const handle = setTimeout(() => {
      const plan = remindersToSchedule(data, new Date());
      // Alarms set before exact timing was allowed (or after it was taken away) are set again.
      const signature = JSON.stringify([exact, plan]);
      if (signature === lastPlan.current) return;
      lastPlan.current = signature;
      queue.current = queue.current
        .then(() => scheduleReminders(plan))
        .catch(() => { lastPlan.current = null; });
    }, 800);
    return () => clearTimeout(handle);
  }, [status, data, exact]);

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

  const timeError = time === current.time || isValidTimeStr(time) ? null : 'Use 24-hour time, for example 09:00 or 18:30.';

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
            label="Time of day (24-hour)"
            value={time}
            onChangeText={setTime}
            onBlur={() => { if (isValidTimeStr(time)) save({ time }); }}
            onSubmitEditing={() => { if (isValidTimeStr(time)) save({ time }); }}
            error={timeError}
            placeholder="09:00"
            maxLength={5}
            keyboardType="numbers-and-punctuation"
          />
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
