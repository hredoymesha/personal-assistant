import { useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text } from '../ui/Text';
import { addDays, dayOf, isValidDateStr, parseTimeInput, withDay } from '../domain/dates';
import { normalizeDigits } from '../domain/money';
import { countOf } from '../domain/plural';
import { firstPage, limitFor, pageOf, rowsOf, showMore, withKey } from '../domain/paging';
import { RECURRENCES, RECURRENCE_LABELS, repeatDayOptions, repeatDayUnsure } from '../domain/recurrence';
import { filterTasks, isOverdueTask, TASK_FILTERS, type TaskFilter } from '../domain/summaries';
import type { Priority, Recurrence, Task } from '../domain/types';
import { TASK_CATEGORIES } from '../domain/types';
import { useApp } from '../state/AppProvider';
import { Button, Card, Chips, EmptyState, Field, ListPart, Loading, Screen } from '../ui/components';
import { MIN_TOUCH, space, type as typography, useTheme } from '../ui/theme';
import { ignoreRepeat } from '../ui/useSaveLock';

const PRIORITIES: readonly Priority[] = ['low', 'medium', 'high'];
const PRIORITY_LABELS: Record<Priority, string> = { low: 'Low', medium: 'Medium', high: 'High' };

function repeatText(t: Task): string {
  if (t.recurrence === 'none') return '';
  if (t.recurrence !== 'monthly' || !t.dueDate || repeatDayUnsure(t)) return ` · repeats ${t.recurrence}`;
  return ` · repeats monthly on day ${t.repeatDay ?? dayOf(t.dueDate)}`;
}

/** A window gets one column of tasks for every 500 px. */
const COLUMN = 500;

const EMPTY_TITLES: Record<TaskFilter, string> = {
  All: 'No tasks yet', Overdue: 'No overdue tasks', Today: 'Nothing due today', Upcoming: 'No upcoming tasks', Done: 'No completed tasks',
};

const DAY_LABELS: Record<string, string> = { 28: 'Day 28', 29: 'Day 29', 30: 'Day 30', 31: 'Day 31' };

function RepeatDayQuestion({ dueDate, onAnswer }: { dueDate: string; onAnswer: (day: number) => void }) {
  return (
    <View style={{ marginTop: 8, marginBottom: -space.lg }}>
      <Chips label="Which day should this repeat on? Shorter months use their last day." options={repeatDayOptions(dueDate).map(String)}
        labels={DAY_LABELS} value="" onChange={(day) => onAnswer(Number(day))} />
    </View>
  );
}

export default function Tasks() {
  const { status, data, today, addTask, updateTask, toggleTask, deleteTask } = useApp();
  const { c } = useTheme();
  const { width } = useWindowDimensions();
  const columns = Math.max(1, Math.floor(width / COLUMN));
  const listWidth = columns > 1 ? columns * COLUMN : undefined;
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<TaskFilter>('All');
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [dueTime, setDueTime] = useState('');
  const [priority, setPriority] = useState<Priority>('medium');
  const [category, setCategory] = useState<string>('Personal');
  const [recurrence, setRecurrence] = useState<Recurrence>('none');
  const [repeatDay, setRepeatDay] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  const needle = q.trim().toLowerCase();

  const listKey = (text: string, shown: TaskFilter) => `${shown} ${text.trim().toLowerCase()}`;
  const key = listKey(q, filter);
  const [paging, setPaging] = useState(() => firstPage(key));

  const list = useMemo(() => filterTasks(data.tasks, filter, today)
    .filter((t) => !needle || (t.title + ' ' + t.notes + ' ' + t.category).toLowerCase().includes(needle)), [data.tasks, filter, needle, today]);
  const page = pageOf(list, limitFor(paging, key), 'task');

  function open(t?: Task) {
    setEditing(t ? t.id : 'new');
    setTitle(t?.title ?? ''); setNotes(t?.notes ?? ''); setDueDate(t?.dueDate ?? ''); setDueTime(t?.dueTime ?? '');
    setPriority(t?.priority ?? 'medium'); setCategory(t?.category ?? 'Personal'); setRecurrence(t?.recurrence ?? 'none'); setRepeatDay(t?.repeatDay ?? null); setError(null);
  }

  const original = data.tasks.find((t) => t.id === editing);
  const longTitle = (original?.title.length ?? 0) > 35;

  function changeDueDate(value: string) {
    setDueDate(value);
    setRepeatDay(original?.dueDate === value ? original.repeatDay ?? null : null);
  }

  // The last day of a short month can stand for a later day in the others.
  const monthEndDays = recurrence === 'monthly' && isValidDateStr(dueDate) && dayOf(dueDate) < 31 && withDay(dueDate, 31) === dueDate
    ? repeatDayOptions(dueDate) : [];
  const unanswered = original !== undefined && original.dueDate === dueDate && repeatDayUnsure(original);

  async function save() {
    if (savingRef.current) return;
    if (!title.trim()) return setError('Please enter a title.');
    if (dueDate && !isValidDateStr(dueDate)) return setError('Date must be a real date like 2026-10-31.');
    const time = dueTime.trim() ? parseTimeInput(dueTime) : null;
    if (dueTime.trim() && !time) return setError('Time must look like 4:15 pm or 16:15.');
    if (time && !dueDate) return setError('Add a date to use a time.');
    if (recurrence !== 'none' && !dueDate) return setError('Repeating tasks need a due date.');
    const fields = { title: title.trim(), notes: notes.trim(), dueDate: dueDate || null, dueTime: time, priority, category, recurrence, ...(repeatDay ? { repeatDay } : {}) };
    if (editing === 'new') {
      savingRef.current = true;
      setSaving(true);
      try {
        const saveError = await addTask(fields);
        if (saveError) { setError(saveError); return; }
        setEditing(null);
      } catch (saveError) {
        setError(saveError instanceof Error ? saveError.message : 'Could not save this task.');
      } finally {
        savingRef.current = false;
        setSaving(false);
      }
      return;
    }
    if (editing) {
      savingRef.current = true;
      setSaving(true);
      try {
        const saveError = await updateTask(editing, fields);
        if (saveError) { setError(saveError); return; }
        setEditing(null);
      } catch (saveError) {
        setError(saveError instanceof Error ? saveError.message : 'Could not save this task.');
      } finally {
        savingRef.current = false;
        setSaving(false);
      }
    }
  }

  if (status === 'loading') return <Screen title="Tasks" maxWidth={listWidth}><Loading /></Screen>;

  return (
    <Screen title="Tasks" right={editing ? null : <Button label="＋ New" onPress={() => open()} />} maxWidth={editing ? undefined : listWidth}
      footer={editing ? (
        <View style={{ paddingHorizontal: space.lg, paddingVertical: space.sm, backgroundColor: c.bg, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border }}>
          {/* Next to Save, so the reason a save failed is never hidden under the keyboard or the bar. */}
          {error ? <Text accessibilityRole="alert" style={{ color: c.danger, marginBottom: 8 }}>{error}</Text> : null}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button label={saving ? 'Saving…' : 'Save'} disabled={saving} onPress={save} style={{ flex: 1 }} />
            <Button kind="secondary" label="Cancel" disabled={saving} onPress={() => setEditing(null)} style={{ flex: 1 }} />
          </View>
        </View>
      ) : undefined}>
      {editing ? (
        <Card>
          {/* The list cuts a long title, so here it shows whole. */}
          <Field label="Title" value={title} onChangeText={(text) => setTitle(text.replace(/\n/g, ''))} maxLength={200}
            multiline={longTitle} submitBehavior="blurAndSubmit" rows={longTitle && Platform.OS === 'web' ? Math.ceil(title.length / 35) : undefined} />
          <Field label="Notes - optional" value={notes} onChangeText={setNotes} multiline maxLength={2000} />
          <Field label="Due date - YYYY-MM-DD, optional" value={dueDate} onChangeText={(text) => changeDueDate(normalizeDigits(text))} keyboardType="numbers-and-punctuation" maxLength={10} />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
            <Button kind="secondary" label="Today" onPress={() => changeDueDate(today)} />
            <Button kind="secondary" label="Tomorrow" onPress={() => changeDueDate(addDays(today, 1))} />
            <Button kind="secondary" label="None" onPress={() => { changeDueDate(''); setDueTime(''); }} />
          </View>
          <Field label="Time, optional (for example 4:15 pm or 16:15)" value={dueTime} onChangeText={setDueTime} keyboardType="default" maxLength={8} />
          <Chips label="Priority" options={PRIORITIES} labels={PRIORITY_LABELS} value={priority} onChange={setPriority} />
          <Chips label="Category" options={TASK_CATEGORIES} value={category as (typeof TASK_CATEGORIES)[number]} onChange={setCategory} />
          <Chips label="Repeat" options={RECURRENCES} labels={RECURRENCE_LABELS} value={recurrence} onChange={setRecurrence} />
          {monthEndDays.length ? (
            <Chips label="Repeat on day - shorter months use their last day" options={monthEndDays.map(String)} labels={DAY_LABELS}
              value={String(repeatDay ?? (unanswered ? '' : dayOf(dueDate)))} onChange={(day) => setRepeatDay(Number(day))} />
          ) : null}
        </Card>
      ) : (
        <>
          <Field label="Search tasks" value={q} placeholder="Search…"
            onChangeText={(text) => { setQ(text); setPaging((p) => withKey(p, listKey(text, filter))); }} />
          <Chips compact={width < 420} options={TASK_FILTERS} value={filter}
            onChange={(shown) => { setFilter(shown); setPaging((p) => withKey(p, listKey(q, shown))); }} />
          {list.length === 0 ? (
            <EmptyState title={needle ? 'No matching tasks' : EMPTY_TITLES[filter]}
              hint={filter !== 'All' ? 'Choose All to see every task.' : needle ? 'Try a different search.' : 'Tap ＋ New to add your first task.'} />
          ) : (
            <ListPart opened={page.visible.length} onPrevious={(limit) => setPaging({ key, limit })}>
              <View style={columns > 1 ? styles.columns : null}>
                {rowsOf(list, page.visible.length).map((t) => (
                  <View key={t.id} style={columns > 1 ? { width: `${100 / columns}%`, paddingHorizontal: 5 } : null}>
                    <Card style={styles.card}>
                      <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: t.done }} aria-checked={t.done} accessibilityLabel={`Complete ${t.title}`}
                        onPress={ignoreRepeat(() => toggleTask(t.id))} style={{ width: MIN_TOUCH, height: MIN_TOUCH, alignItems: 'center', justifyContent: 'center' }}>
                        <Text style={[typography.body, { fontSize: 26, lineHeight: 32, color: t.done ? c.success : c.sub }]}>{t.done ? '☑' : '☐'}</Text>
                      </Pressable>
                      <View style={{ flex: 1 }}>
                        <Pressable accessibilityRole="button" accessibilityLabel={`Edit ${t.title}`} onPress={() => open(t)} style={{ minHeight: MIN_TOUCH, justifyContent: 'center' }}>
                          <Text numberOfLines={2} style={[typography.cardTitle, { color: c.text, textDecorationLine: t.done ? 'line-through' : 'none' }]}>{t.title}</Text>
                          <Text style={[typography.secondary, { color: isOverdueTask(t, today) ? c.danger : c.sub }]}>
                            {PRIORITY_LABELS[t.priority]} · {t.category}{repeatText(t)}
                          </Text>
                          {/* On its own line, so a narrow screen never splits the date in two. */}
                          {t.dueDate ? (
                            <Text style={[typography.secondary, { color: isOverdueTask(t, today) ? c.danger : c.sub }]}>Due {t.dueDate}{t.dueTime ? ` at ${t.dueTime}` : ''}</Text>
                          ) : null}
                        </Pressable>
                        {t.dueDate && !t.done && repeatDayUnsure(t) ? (
                          <RepeatDayQuestion dueDate={t.dueDate} onAnswer={(day) => updateTask(t.id, { dueDate: withDay(t.dueDate!, day), repeatDay: day })} />
                        ) : null}
                      </View>
                      <Pressable accessibilityRole="button" accessibilityLabel={`Delete ${t.title}`} onPress={ignoreRepeat(() => deleteTask(t.id))} style={{ width: MIN_TOUCH, height: MIN_TOUCH, alignItems: 'center', justifyContent: 'center' }}>
                        <Text style={[typography.body, { fontSize: 20, lineHeight: 24, color: c.danger }]}>🗑</Text>
                      </Pressable>
                    </Card>
                  </View>
                ))}
              </View>
            </ListPart>
          )}
          {page.caption ? <Text style={[typography.caption, { color: c.sub, marginVertical: 8 }]}>{page.caption}</Text> : null}
          {page.hidden ? <Button kind="secondary" label={`Show ${page.nextCount} more`} accessibilityLabel={`Show ${countOf(page.nextCount, 'more task')}`} onPress={() => setPaging(showMore(paging, key))} /> : null}
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  columns: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -5 },
  card: { flexGrow: 1, flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, paddingHorizontal: 10, marginBottom: 10 },
});
