import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { parseExpenseSheetDate } from '../domain/expenseSheet';
import { parseMoney, toDecimalString } from '../domain/money';
import type { DailyExpenseEntry, DailyExpenseField } from '../domain/types';
import { useApp } from '../state/AppProvider';
import { CalendarPicker } from './CalendarPicker';
import { CurrencyPicker } from './CurrencyPicker';
import { Text } from './Text';
import { Button, Card, Field, SectionTitle } from './components';
import { notify } from './notify';
import { radiusSm, space, type as typography, useTheme } from './theme';
import { useEntryDate } from './useEntryDate';
import { useSaveLock } from './useSaveLock';

const QUICK_PLACES = ['Food', 'Rickshaw', 'Transport', 'Groceries', 'Snacks', 'Medicine', 'Shopping', 'Other'] as const;

/** Adds an entry to the sheet, or edits the given one in its place in the list. */
export function DailyEntryForm({ sheetId, fields, entry, onDone }: {
  sheetId: string;
  fields: DailyExpenseField[];
  entry?: DailyExpenseEntry;
  onDone?: () => void;
}) {
  const app = useApp();
  const { c } = useTheme();
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [place, setPlace] = useState(entry?.category ?? '');
  const [amount, setAmount] = useState(entry ? toDecimalString(entry.amountMinor, entry.currency) : '');
  const [currency, setCurrency] = useState(entry?.currency ?? app.data.settings.currency);
  const [note, setNote] = useState(entry?.note ?? '');
  const [customValues, setCustomValues] = useState<Record<string, string>>(entry?.customValues ?? {});
  const filling = Boolean(entry || place || amount || note || Object.values(customValues).some(Boolean));
  const [date, setDate] = useEntryDate(app.today, filling, entry?.date);
  const [saving, run] = useSaveLock();

  async function saveEntry() {
    const parsedDate = parseExpenseSheetDate(date);
    const amountMinor = parseMoney(amount, currency);
    if (!parsedDate) return notify('Invalid date', 'Use YYYY-MM-DD, DD/MM/YYYY, Bengali digits, or pick from the calendar.');
    if (amountMinor === null || amountMinor <= 0) return notify('Invalid amount', 'Enter a positive amount without too many decimal places.');
    const payload = {
      sheetId,
      date: parsedDate,
      amountMinor,
      currency,
      category: place.trim() || 'Other',
      note: note.trim(),
      customValues,
    };
    const error = entry ? await app.updateDailyExpenseEntry(entry.id, payload) : await app.addDailyExpenseEntry(payload);
    if (error) return notify('Could not save entry', error);
    if (entry) return onDone?.();
    setPlace('');
    setAmount('');
    setNote('');
    setCustomValues({});
    setShowDatePicker(false);
  }

  return (
    <Card>
      <SectionTitle>{entry ? 'Edit entry' : 'Add entry'}</SectionTitle>

      <View style={{ gap: space.xs }}>
        <Field label="Date - YYYY-MM-DD or Bengali digits" value={date} onChangeText={setDate} placeholder="2026-11-15" />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: space.xs }}>
          <Button
            size="compact"
            kind="secondary"
            label={showDatePicker ? 'Hide calendar ▲' : '📅 Calendar ▼'}
            onPress={() => setShowDatePicker((v) => !v)}
          />
          <Button size="compact" kind="secondary" label="Today" onPress={() => { setDate(app.today); setShowDatePicker(false); }} />
        </View>
        {showDatePicker ? (
          <CalendarPicker
            value={date}
            today={app.today}
            onChange={(picked) => { setDate(picked); setShowDatePicker(false); }}
            onClose={() => setShowDatePicker(false)}
          />
        ) : null}
      </View>

      <View style={{ gap: space.xs }}>
        <Field label="Place / category" value={place} onChangeText={setPlace} placeholder="Lunch, Rickshaw" />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: space.xs }}>
          {QUICK_PLACES.map((qp) => (
            <Pressable
              key={qp}
              accessibilityRole="button"
              accessibilityLabel={`Select category ${qp}`}
              onPress={() => setPlace(qp)}
              style={({ pressed }) => [
                {
                  paddingHorizontal: 8,
                  paddingVertical: 4,
                  borderRadius: radiusSm,
                  borderWidth: 1,
                  borderColor: place === qp ? c.primary : c.border,
                  backgroundColor: place === qp ? c.chip : pressed ? c.chip : 'transparent',
                },
              ]}
            >
              <Text style={[typography.caption, { color: place === qp ? c.primary : c.text, fontWeight: place === qp ? '700' : '400' }]}>
                {qp}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      <Field label={`Amount - ${currency}`} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="456.5" />
      <CurrencyPicker label="Currency" value={currency} onChange={setCurrency} />

      <Field label="Note / memo - optional" value={note} onChangeText={setNote} placeholder="e.g. With Fahim" />

      {fields.map((field) => {
        const val = customValues[field.id] ?? '';
        if (field.type === 'choice' && field.options.length > 0) {
          return (
            <View key={field.id} style={{ gap: space.xs, marginBottom: space.xs }}>
              <Text style={[typography.secondary, { fontWeight: '600', color: c.text }]}>{field.name}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {field.options.map((opt) => {
                  const isSelected = val === opt;
                  return (
                    <Pressable
                      key={opt}
                      accessibilityRole="button"
                      accessibilityLabel={`Select ${opt}`}
                      onPress={() => setCustomValues((cur) => ({ ...cur, [field.id]: opt }))}
                      style={[
                        {
                          paddingHorizontal: 10,
                          paddingVertical: 6,
                          borderRadius: radiusSm,
                          borderWidth: 1,
                          borderColor: isSelected ? c.primary : c.border,
                          backgroundColor: isSelected ? c.primary : c.chip,
                        },
                      ]}
                    >
                      <Text style={[typography.caption, { color: isSelected ? c.onPrimary : c.text, fontWeight: isSelected ? '700' : '500' }]}>
                        {opt}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          );
        }
        return (
          <Field
            key={field.id}
            label={field.name}
            value={val}
            keyboardType={field.type === 'number' ? 'numeric' : 'default'}
            onChangeText={(v) => setCustomValues((cur) => ({ ...cur, [field.id]: v }))}
          />
        );
      })}

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: space.xs }}>
        <Button label={entry ? 'Update entry' : 'Add entry'} onPress={() => void run(saveEntry)} disabled={saving} />
        {entry ? <Button kind="secondary" label="Cancel" disabled={saving} onPress={() => onDone?.()} /> : null}
      </View>
    </Card>
  );
}
