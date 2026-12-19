import { useState } from 'react';
import { View } from 'react-native';
import { normalizeDigits } from '../domain/money';
import { CalendarPicker } from './CalendarPicker';
import { Button, Field } from './components';

/** A date typed as YYYY-MM-DD, with a calendar and a Today shortcut for people who prefer tapping. */
export function DateField({ label = 'Date - YYYY-MM-DD', value, onChange, today, error }: {
  label?: string;
  value: string;
  onChange: (date: string) => void;
  today: string;
  error?: string | null;
}) {
  const [open, setOpen] = useState(false);
  return (
    <View>
      <Field label={label} value={value} onChangeText={(text) => onChange(normalizeDigits(text))} maxLength={10} placeholder={today} error={error} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: -6, marginBottom: 12 }}>
        <Button size="compact" kind="secondary" label={open ? 'Hide calendar' : 'Pick on calendar'} onPress={() => setOpen((v) => !v)} />
        <Button size="compact" kind="secondary" label="Today" onPress={() => { onChange(today); setOpen(false); }} />
      </View>
      {open ? (
        <View style={{ marginBottom: 12 }}>
          <CalendarPicker value={value} today={today} onChange={(picked) => { onChange(picked); setOpen(false); }} onClose={() => setOpen(false)} />
        </View>
      ) : null}
    </View>
  );
}
