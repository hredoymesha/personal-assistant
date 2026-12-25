import { useRef, useState } from 'react';
import { View } from 'react-native';
import { Text } from './Text';
import { addDays, timeNow } from '../domain/dates';
import { findDuplicateExpense } from '../domain/duplicates';
import { formatMoney, parseMoney } from '../domain/money';
import { CURRENCY_QUESTION, type AmountChoice } from '../domain/parser/amount';
import { checkDraft, type CommandAction } from '../domain/parser/draft';
import { DATE_QUESTION, fillDay, type CommandDraft, type DraftField } from '../domain/parser/parse';
import { countOf } from '../domain/plural';
import { RECURRENCE_LABELS } from '../domain/recurrence';
import { EXPENSE_CATEGORIES } from '../domain/types';
import { useApp } from '../state/AppProvider';
import { Banner, Button, Card, Chips } from './components';
import { AmountButtons, DraftEditor, KIND_LABEL, TimeButtons, changeDraft, needsEditor, settledByButton, withAmount } from './DraftParts';
import { useTheme } from './theme';
import { ignoreRepeat } from './useSaveLock';

interface Item { id: number; draft: CommandDraft; editing: boolean }
const OPEN_QUESTION: Partial<Record<DraftField, string>> = { date: DATE_QUESTION, currency: CURRENCY_QUESTION };

/** Several entries from one sentence. They are saved together, so one Undo takes them all back. */
export function DraftList({ drafts, onDone, onCancel }: { drafts: CommandDraft[]; onDone: () => void; onCancel: () => void }) {
  const { data, today, addEntries } = useApp();
  const customCurrencies = data.settings.customCurrencies ?? [];
  const { c } = useTheme();
  const hasButtons = (d: CommandDraft) => [...settledByButton(d), 'date', 'category'];
  const [items, setItems] = useState<Item[]>(() => drafts.map((draft, id) => ({ id, draft, editing: needsEditor(draft, today, customCurrencies, hasButtons(draft)) })));
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);

  const checks = items.map((x) => checkDraft(x.draft, today, customCurrencies, timeNow()));
  const actions = checks.flatMap((x) => (x.action ? [x.action] : []));
  const ready = actions.length === items.length;
  const kinds = new Set(items.map((x) => x.draft.kind));
  const noun = kinds.size === 1 && items[0].draft.kind ? items[0].draft.kind : 'item';

  const change = (id: number, patch: Partial<CommandDraft>, field?: DraftField) =>
    setItems((list) => list.map((x) => {
      if (x.id !== id) return x;
      const draft = changeDraft(x.draft, patch, field);
      return { ...x, draft: patch.kind ? fillDay(draft, today, timeNow()) : draft };
    }));

  /** The same day or currency goes to the other expenses that were left open in the same way. */
  function answer(id: number, field: 'date' | 'currency', apply: (d: CommandDraft) => CommandDraft) {
    setItems((list) => {
      const asked = list.find((x) => x.id === id)!.draft;
      const alike = (d: CommandDraft) => asked.kind === 'expense' && d.kind === 'expense' && !!d.questions[field]
        && (d.questions[field] === OPEN_QUESTION[field] || d.questions[field] === asked.questions[field]);
      return list.map((x) => (x.id === id || alike(x.draft) ? { ...x, draft: apply(x.draft) } : x));
    });
  }
  function pickAmount(id: number, draft: CommandDraft, x: AmountChoice) {
    const { currency } = x;
    if (!currency || !draft.questions.currency) { change(id, withAmount(draft, x)); return; }
    answer(id, 'currency', (d) => withAmount(d, { amountText: d.amountText, currency }));
  }

  function remove(id: number) {
    if (items.length === 1) onCancel();
    else setItems(items.filter((x) => x.id !== id));
  }

  async function save(list: CommandAction[]) {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    try {
      const err = await addEntries(list);
      if (err) setSaveError(err);
      else onDone();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Could not save these entries.');
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  return (
    <Card style={{ borderColor: c.primary, borderWidth: 1.5 }}>
      <Text accessibilityRole="header" style={{ color: c.text, fontSize: 17, fontWeight: '800', marginBottom: 6 }}>Review before saving</Text>
      <Text style={{ color: c.sub, fontSize: 14 }}>Your words</Text>
      <Text selectable style={{ color: c.text, fontSize: 15, fontStyle: 'italic' }}>{`"${drafts[0].original}"`}</Text>

      {items.map(({ id, draft: d, editing }, i) => {
        const { issues, action } = checks[i];
        const minor = d.amountText ? parseMoney(d.amountText, d.currency ?? 'BDT') : null;
        const amount = minor && !issues.currency ? formatMoney(minor, d.currency!) : d.amountText;
        const dup = action?.type === 'addExpense' ? findDuplicateExpense(data.expenses, action.value) : null;
        const name = d.title.trim() || KIND_LABEL[d.kind ?? 'expense'];
        const days: [string, number][] = d.kind === 'expense' ? [['Today', 0], ['Yesterday', -1]] : [['Today', 0], ['Tomorrow', 1]];
        return (
          <View key={id} style={{ borderWidth: 1, borderColor: c.border, borderRadius: 12, padding: 12, marginTop: 12 }}>
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <Text style={{ color: c.text, flex: 1, fontSize: 16, fontWeight: '700' }}>{name}</Text>
              {d.kind === 'expense' && amount ? <Text style={{ color: c.text, fontSize: 18, fontWeight: '800' }}>{amount}</Text> : null}
            </View>
            <Text style={{ color: c.sub, fontSize: 14, marginTop: 2 }}>
              {[d.kind ? KIND_LABEL[d.kind] : null, d.kind === 'expense' ? d.category : null, d.date,
                ...(d.kind === 'expense' ? [] : [d.time, d.recurrence === 'none' ? null : RECURRENCE_LABELS[d.recurrence], d.priority === 'medium' ? null : `${d.priority} priority`])].filter(Boolean).join(' · ')}
            </Text>
            {d.assumptions.map((a, n) => <Text key={n} style={{ color: c.warn, fontSize: 14, marginTop: 4 }}>Assumption: {a}</Text>)}
            {dup ? <View style={{ marginTop: 8 }}><Banner tone="warn" text={`The same expense already exists (${formatMoney(dup.amountMinor, dup.currency)} on ${dup.date}). Saving adds another.`} /></View> : null}

            {editing ? <DraftEditor draft={d} issues={issues} today={today} onChange={(patch, field) => change(id, patch, field)} /> : (
              <>
                {Object.entries(issues).filter(([f]) => f !== 'category').map(([f, message]) => <Text key={f} style={{ color: c.danger, fontSize: 14, marginTop: 6 }}>{message}</Text>)}
                {d.kind === 'expense' ? <AmountButtons draft={d} issues={issues} onPick={(x) => pickAmount(id, d, x)} /> : null}
                <TimeButtons draft={d} onPick={(time) => change(id, { time }, 'time')} />
                {issues.date ? (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 6 }}>
                    {days.map(([label, offset]) => (
                      <Button key={label} kind="secondary" label={label} accessibilityLabel={`${label} for ${name}`}
                        onPress={() => answer(id, 'date', (x) => changeDraft(x, { date: addDays(today, offset) }, 'date'))} />
                    ))}
                  </View>
                ) : null}
                {issues.category ? (
                  <View style={{ marginTop: 8 }}>
                    <Chips label="Category" options={EXPENSE_CATEGORIES} value={'' as (typeof EXPENSE_CATEGORIES)[number]} onChange={(category) => change(id, { category }, 'category')} />
                  </View>
                ) : null}
              </>
            )}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
              <Button kind="secondary" size="compact" label={editing ? 'Done editing' : 'Edit'} accessibilityLabel={`${editing ? 'Done editing' : 'Edit'} ${name}`}
                onPress={() => setItems((list) => list.map((x) => (x.id === id ? { ...x, editing: !editing } : x)))} />
              <Button kind="danger" size="compact" label="Remove" accessibilityLabel={`Remove ${name}`} onPress={ignoreRepeat(() => remove(id))} />
            </View>
          </View>
        );
      })}

      {saveError ? <View style={{ marginTop: 8 }}><Banner tone="danger" text={saveError} /></View> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
        <Button label={saving ? 'Saving…' : `Save ${countOf(items.length, noun)}`} disabled={!ready || saving} onPress={() => save(actions)} style={{ flex: 2, minWidth: 160 }} />
        <Button kind="secondary" label="Cancel" onPress={onCancel} style={{ flex: 1, minWidth: 100 }} />
      </View>
      {!ready ? <Text style={{ color: c.sub, fontSize: 13, marginTop: 8 }}>Save unlocks when every item is complete.</Text> : null}
    </Card>
  );
}
