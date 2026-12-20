import { View } from 'react-native';
import { Text } from './Text';
import { addDays, timeNow } from '../domain/dates';
import { formatMoney, normalizeDigits, parseMoney } from '../domain/money';
import type { AmountChoice } from '../domain/parser/amount';
import { checkDraft, type DraftCheck } from '../domain/parser/draft';
import type { CommandDraft, CommandKind, DraftField } from '../domain/parser/parse';
import { RECURRENCES, RECURRENCE_LABELS } from '../domain/recurrence';
import { EXPENSE_CATEGORIES } from '../domain/types';
import { Button, Chips, Field } from './components';
import { CurrencyPicker } from './CurrencyPicker';
import { useTheme } from './theme';

export const KIND_LABEL: Record<CommandKind, string> = { expense: 'Expense', task: 'Task', reminder: 'Reminder' };
const KIND_BY_LABEL: Record<string, CommandKind> = { Expense: 'expense', Task: 'task', Reminder: 'reminder' };

/** Any change clears that field's parse-time question. */
export function changeDraft(d: CommandDraft, patch: Partial<CommandDraft>, field?: DraftField): CommandDraft {
  const next = { ...d, ...patch, questions: field ? { ...d.questions, [field]: undefined } : d.questions };
  // The ৳ or $ buttons follow the amount being typed.
  if (field === 'amount' && d.questions.currency) next.amountChoices = d.amountChoices.map((x) => ({ ...x, amountText: next.amountText }));
  return next;
}

export const withAmount = (d: CommandDraft, { amountText, currency }: AmountChoice): CommandDraft =>
  ({ ...d, amountText, currency: currency ?? d.currency, questions: { ...d.questions, amount: undefined, currency: undefined } });

/** Fields whose buttons on the card can settle what is missing, without the editor. */
export function settledByButton(d: CommandDraft): string[] {
  return [
    ...(d.amountChoices.length && d.amountChoices.every((x) => x.currency) ? ['amount', 'currency'] : []),
    ...(d.timeChoices.length ? ['time'] : []),
  ];
}

/** The editor opens by itself unless buttons can settle everything that is missing. */
export const needsEditor = (d: CommandDraft, today: string, customCurrencies: readonly string[], byButton = settledByButton(d)) =>
  Object.keys(checkDraft(d, today, customCurrencies, timeNow()).issues).some((f) => !byButton.includes(f));

export function AmountButtons({ draft: d, issues, onPick }: { draft: CommandDraft; issues: DraftCheck['issues']; onPick: (x: AmountChoice) => void }) {
  const isChosen = (x: AmountChoice) => d.amountText === x.amountText && !issues.currency && (!x.currency || d.currency === x.currency);
  if (!d.amountChoices.some((x) => x.amountText.trim() && !(d.amountChoices.length === 1 && isChosen(x)))) return null;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 6 }}>
      {d.amountChoices.map((x) => {
        const minor = x.currency ? parseMoney(x.amountText, x.currency) : null;
        const label = x.currency && minor ? formatMoney(minor, x.currency) : x.amountText;
        return <Button key={`${x.amountText}${x.currency}`} kind={isChosen(x) ? 'primary' : 'secondary'} label={label} accessibilityLabel={`Use ${label}`} onPress={() => onPick(x)} />;
      })}
    </View>
  );
}

const twelveHour = (time: string) => {
  const h = Number(time.slice(0, 2));
  return `${h % 12 || 12}${time.slice(2)} ${h < 12 ? 'am' : 'pm'}`;
};

export function TimeButtons({ draft: d, onPick }: { draft: CommandDraft; onPick: (time: string) => void }) {
  if (!d.timeChoices.length || d.kind === 'expense') return null;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 6 }}>
      {d.timeChoices.map((time) => (
        <Button key={time} kind={d.time === time ? 'primary' : 'secondary'} label={twelveHour(time)} accessibilityLabel={`Use ${twelveHour(time)}`} onPress={() => onPick(time)} />
      ))}
    </View>
  );
}

export function DraftEditor({ draft, issues, today, onChange }: {
  draft: CommandDraft; issues: DraftCheck['issues']; today: string; onChange: (patch: Partial<CommandDraft>, field?: DraftField) => void;
}) {
  const { c } = useTheme();
  const issue = (f: DraftField) => issues[f] ?? null;
  return (
    <View style={{ marginTop: 12 }}>
      <Chips label="Create a…" options={['Expense', 'Task', 'Reminder']} value={draft.kind ? KIND_LABEL[draft.kind] : ('' as 'Expense')}
        onChange={(v) => onChange({ kind: KIND_BY_LABEL[v] }, 'kind')} />
      <Field label={draft.kind === 'expense' ? 'Description - optional' : 'Title'} value={draft.title} onChangeText={(t) => onChange({ title: t }, 'title')} maxLength={500} error={issue('title')} />
      {draft.kind === 'expense' ? (
        <>
          <Field label="Amount" value={draft.amountText} onChangeText={(t) => onChange({ amountText: t }, 'amount')} keyboardType="decimal-pad" error={issue('amount')} />
          <CurrencyPicker label="Currency" value={draft.currency ?? ''} onChange={(v) => onChange({ currency: v }, 'currency')} />
          {issue('currency') ? <Text style={{ color: c.danger, marginBottom: 8 }}>{issue('currency')}</Text> : null}
          <Chips label="Category" options={EXPENSE_CATEGORIES} value={(draft.category ?? '') as (typeof EXPENSE_CATEGORIES)[number]} onChange={(v) => onChange({ category: v }, 'category')} />
          {issue('category') ? <Text style={{ color: c.danger, marginBottom: 8 }}>{issue('category')}</Text> : null}
        </>
      ) : null}
      <Field label="Date - YYYY-MM-DD" value={draft.date ?? ''} onChangeText={(t) => onChange({ date: normalizeDigits(t).trim() || null }, 'date')} maxLength={10} error={issue('date')} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
        <Button kind="secondary" label="Yesterday" onPress={() => onChange({ date: addDays(today, -1) }, 'date')} />
        <Button kind="secondary" label="Today" onPress={() => onChange({ date: today }, 'date')} />
        <Button kind="secondary" label="Tomorrow" onPress={() => onChange({ date: addDays(today, 1) }, 'date')} />
        {draft.kind === 'task' ? <Button kind="secondary" label="No date" onPress={() => onChange({ date: null, time: null }, 'date')} /> : null}
      </View>
      {draft.kind !== 'expense' ? (
        <>
          <Field label="Time - HH:mm, optional" value={draft.time ?? ''} onChangeText={(t) => onChange({ time: t.trim() ? t : null }, 'time')} maxLength={8} error={issue('time')} />
          <Chips label="Priority" options={['low', 'medium', 'high'] as const} value={draft.priority} onChange={(p) => onChange({ priority: p })} />
          <Chips label="Repeat" options={RECURRENCES} labels={RECURRENCE_LABELS} value={draft.recurrence} onChange={(recurrence) => onChange({ recurrence })} />
        </>
      ) : null}
    </View>
  );
}
