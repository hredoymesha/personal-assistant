import { useRef, useState } from 'react';
import { Platform, View } from 'react-native';
import { Text } from './Text';
import { timeNow } from '../domain/dates';
import { findDuplicateExpense } from '../domain/duplicates';
import { formatMoney, parseMoney } from '../domain/money';
import { checkDraft } from '../domain/parser/draft';
import { readParts } from '../domain/parser/heard';
import { SUPPORTED_HELP, asPlanned, fillCurrency, fillDay, type CommandDraft, type CommandKind, type DraftField } from '../domain/parser/parse';
import { parseCommands, type SplitResult } from '../domain/parser/split';
import { RECURRENCE_LABELS } from '../domain/recurrence';
import { useApp } from '../state/AppProvider';
import { Banner, Button, Card, Field } from './components';
import { DraftList } from './DraftList';
import { AmountButtons, DraftEditor, KIND_LABEL, TimeButtons, changeDraft, needsEditor, withAmount } from './DraftParts';
import { SpeakButtons, canSpeak } from './SpeakButtons';
import { type as typography, useTheme } from './theme';

/**
 * Turns a typed or spoken sentence into a draft on this device. Parsing never saves anything: the user must
 * press Confirm on the review card, and Confirm is only enabled when `checkDraft` finds the draft valid.
 */
export function CommandEntry() {
  const { data, today, addExpense, addTask } = useApp();
  const customCurrencies = data.settings.customCurrencies ?? [];
  const { c } = useTheme();
  const [text, setText] = useState('');
  const [draft, setDraft] = useState<CommandDraft | null>(null);
  const [several, setSeveral] = useState<{ key: number; drafts: CommandDraft[] } | null>(null);
  const [rejected, setRejected] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [speech] = useState(canSpeak);
  const busy = useRef(false); // blocks a double-tap from saving twice
  const reviews = useRef(0);
  const reviewed = useRef(''); // newer text typed under an open card is kept after saving
  const parsed = useRef<CommandDraft | null>(null); // the draft as it was read, before any edit

  const check = draft ? checkDraft(draft, today, customCurrencies, timeNow()) : null;
  const dup = check?.action?.type === 'addExpense' ? findDuplicateExpense(data.expenses, check.action.value) : null;

  function hear(parts: string[][]) {
    const heard = readParts(parts, today, customCurrencies);
    setText(heard.text);
    show(heard.result, heard.text);
  }

  const fill = (drafts: CommandDraft[]) => fillCurrency(drafts, data.settings.currency, customCurrencies).map((d) => fillDay(d, today, timeNow()));

  function show(r: SplitResult, from: string) {
    reviewed.current = from;
    setSaveError(null);
    setDraft(null);
    setSeveral(null);
    if (!r.ok) { setRejected(r.error); return; }
    setRejected(null);
    const drafts = fill(r.drafts);
    if (drafts.length > 1) { setSeveral({ key: ++reviews.current, drafts }); return; }
    const [only] = drafts;
    parsed.current = only;
    setDraft(only);
    setEditing(needsEditor(only, today, customCurrencies));
  }

  /** A button answered a question. The editor opens if something else is still missing. */
  function settle(next: CommandDraft) {
    setDraft(next);
    if (needsEditor(next, today, customCurrencies)) setEditing(true);
  }

  function acceptKind(kind: CommandKind) {
    if (!draft) return;
    const next = fillDay({ ...draft, kind, questions: { ...draft.questions, kind: undefined } }, today, timeNow());
    setDraft(next);
    setEditing(needsEditor(next, today, customCurrencies));
  }

  function edit(patch: Partial<CommandDraft>, field?: DraftField) {
    if (patch.kind === 'expense' && draft && !draft.kind && draft === parsed.current) {
      const r = parseCommands(draft.original, today, customCurrencies, 'expense');
      if (r.ok && r.drafts.length > 1) { setDraft(null); setSeveral({ key: ++reviews.current, drafts: fill(r.drafts) }); return; }
    }
    if (patch.kind && patch.kind !== 'expense' && draft && !draft.kind && draft === parsed.current) {
      const planned = asPlanned(draft, patch.kind, today);
      if (planned) return setDraft(fillDay(planned, today, timeNow()));
    }
    setDraft((d) => d && (patch.kind ? fillDay(changeDraft(d, patch, field), today, timeNow()) : changeDraft(d, patch, field)));
  }

  function finish() { setText((t) => (t === reviewed.current ? '' : t)); cancel(); }
  function cancel() { setDraft(null); setSeveral(null); setRejected(null); setEditing(false); setSaveError(null); }

  async function confirm() {
    if (busy.current || !check?.action) return;
    busy.current = true;
    setSaving(true);
    try {
      const a = check.action;
      const err = a.type === 'addExpense' ? await addExpense(a.value) : await addTask(a.value);
      if (err) { setSaveError(err); return; }
      finish();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Could not save this entry.');
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  const doubted = draft && !draft.kind && draft.candidates.length === 1 ? draft.candidates[0] : null;
  const issue = (f: DraftField) => check?.issues[f] ?? null;
  const amountMinor = draft ? parseMoney(draft.amountText, draft.currency ?? 'BDT') : null;
  const row = (label: string, value: string | null, field?: DraftField, large = false) => (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', paddingVertical: 3 }}>
      <Text style={{ color: c.sub, width: 96, fontSize: 15 }}>{label}</Text>
      <Text style={{ color: value ? c.text : c.danger, flex: 1, fontSize: value && large ? 20 : 15, fontWeight: value && large ? '800' : '600' }}>
        {value ?? `Needs input${field && issue(field) ? `: ${issue(field)}` : ''}`}
      </Text>
    </View>
  );

  return (
    <>
      <Card>
        <Text accessibilityRole="header" style={[typography.cardTitle, { color: c.text, marginBottom: 8 }]}>Quick command</Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Field inline label="Type or paste a command" value={text} onChangeText={(t) => { setText(t); if (rejected) setRejected(null); }}
            multiline maxLength={500} placeholder="Type a command" />
          <Button label="Review" disabled={!text.trim()} onPress={() => show(parseCommands(text, today, customCurrencies), text)} />
        </View>
        {speech ? <SpeakButtons onHeard={hear} /> : null}
        <Text style={[typography.caption, { color: c.sub, marginTop: 8 }]}>
          English, বাংলা or Banglish, e.g. &quot;I spent 120 taka on transport&quot;. Nothing is saved until you confirm.
          {speech ? ` Speaking needs internet and uses your ${Platform.OS === 'web' ? 'browser' : 'phone'}'s speech service (usually Google).` : ''}
        </Text>
        {rejected ? <View style={{ marginTop: 8 }}><Banner tone="warn" text={rejected.includes(SUPPORTED_HELP) ? rejected : `${rejected} ${SUPPORTED_HELP}`} /></View> : null}
      </Card>

      {several ? <DraftList key={several.key} drafts={several.drafts} onDone={finish} onCancel={cancel} /> : null}

      {draft && check ? (
        <Card style={{ borderColor: c.primary, borderWidth: 1.5 }}>
          <Text accessibilityRole="header" style={{ color: c.text, fontSize: 17, fontWeight: '800', marginBottom: 6 }}>Review before saving</Text>
          <View style={{ paddingVertical: 3 }}>
            <Text style={{ color: c.sub, fontSize: 14 }}>Your words</Text>
            <Text selectable style={{ color: c.text, fontSize: 15, fontStyle: 'italic' }}>{`"${draft.original}"`}</Text>
          </View>
          {doubted ? (
            <>
              <Text style={{ color: c.warn, fontSize: 15, fontWeight: '700', marginTop: 8 }}>{draft.questions.kind}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
                <Button label="Don't add" onPress={cancel} style={{ flex: 1, minWidth: 110 }} />
                <Button kind="secondary" label={`Add as ${doubted}`} onPress={() => acceptKind(doubted)} style={{ flex: 1, minWidth: 150 }} />
              </View>
            </>
          ) : (
            <>
              {row('Action', draft.kind ? `Add ${KIND_LABEL[draft.kind].toLowerCase()}` : null, 'kind')}
              {row(draft.kind === 'expense' ? 'Description' : 'Title', draft.title.trim() || (draft.kind === 'expense' ? 'None' : null), 'title')}
              {draft.kind === 'expense' ? (
                <>
                  {row('Amount', draft.amountText && amountMinor && !(draft.currency && issue('currency')) ? (draft.currency ? formatMoney(amountMinor, draft.currency) : `${draft.amountText} - currency not chosen`) : null, issue('currency') && draft.amountText ? 'currency' : 'amount', true)}
                  <AmountButtons draft={draft} issues={check.issues} onPick={(x) => settle(withAmount(draft, x))} />
                  {row('Category', draft.category, 'category')}
                </>
              ) : null}
              {draft.kind ? row('Date', draft.date ?? (draft.kind === 'task' && !issue('date') ? 'None' : null), 'date') : null}
              {draft.time || issue('time') ? row('Time', draft.time, 'time') : null}
              {draft.kind ? <TimeButtons draft={draft} onPick={(time) => settle(changeDraft(draft, { time }, 'time'))} /> : null}

              {draft.kind && draft.kind !== 'expense' && draft.recurrence !== 'none' ? row('Repeat', RECURRENCE_LABELS[draft.recurrence]) : null}
              {draft.kind && draft.kind !== 'expense' && draft.priority !== 'medium' ? row('Priority', draft.priority === 'high' ? 'High' : 'Low') : null}

              {draft.assumptions.map((a, i) => <Text key={i} style={{ color: c.warn, fontSize: 14, marginTop: 4 }}>Assumption: {a}</Text>)}
              {Object.entries(check.issues).filter(([f]) => !['kind', 'title', 'amount', 'currency', 'category', 'date', 'time'].includes(f)).map(([f, m]) => <Text key={f} style={{ color: c.danger, marginTop: 4 }}>{m}</Text>)}
              {dup ? <View style={{ marginTop: 8 }}><Banner tone="warn" text={`The same expense already exists (${formatMoney(dup.amountMinor, dup.currency)} on ${dup.date}). Confirming adds another.`} /></View> : null}
              {saveError ? <View style={{ marginTop: 8 }}><Banner tone="danger" text={saveError} /></View> : null}

              {editing ? <DraftEditor draft={draft} issues={check.issues} today={today} onChange={edit} /> : null}

              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
                <Button label={saving ? 'Saving…' : dup ? 'Add anyway' : 'Confirm'} disabled={!check.action || saving} onPress={confirm} style={{ flex: 1, minWidth: 110 }} />
                <Button kind="secondary" label={editing ? 'Done editing' : 'Edit'} onPress={() => setEditing((e) => !e)} style={{ flex: 1, minWidth: 110 }} />
                <Button kind="secondary" label="Cancel" onPress={cancel} style={{ flex: 1, minWidth: 110 }} />
              </View>
              {!check.action ? <Text style={{ color: c.sub, fontSize: 13, marginTop: 8 }}>Confirm unlocks when every required detail is filled in.</Text> : null}
            </>
          )}
        </Card>
      ) : null}
    </>
  );
}
