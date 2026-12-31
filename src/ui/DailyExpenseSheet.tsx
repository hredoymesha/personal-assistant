import { useMemo, useState } from 'react';
import { Platform, Pressable, useWindowDimensions, View } from 'react-native';
import { Text } from './Text';
import { notify } from './notify';
import * as XLSX from 'xlsx';
import { getDateRangePreset } from '../domain/dates';
import { dailyExpenseEntriesToCsv, dayRows, expenseDays, filterDailyExpenseEntries, newestDayFirst, parseExpenseSheetDate, previewDailyExpenseCsv } from '../domain/expenseSheet';
import { formatMoney } from '../domain/money';
import { firstPage, limitFor, pageOf, rowsOf, showMore, withKey } from '../domain/paging';
import type { DailyExpenseFieldType } from '../domain/types';
import { useApp } from '../state/AppProvider';
import { exportDailyExpensePdf, exportDailyExpenseXlsx } from '../services/expenseSheetFiles';
import { ReceiptAttachments } from './ReceiptAttachments';
import { exportTextFile, pickBinaryFile } from '../services/files';
import { CalendarPicker } from './CalendarPicker';
import { Button, Card, Chips, ConfirmButton, EmptyState, Field, ListPart, SectionTitle } from './components';
import { DailyEntryForm } from './DailyEntryForm';
import { radiusSm, space, type as typography, useTheme } from './theme';
import { ignoreRepeat, useSaveLock } from './useSaveLock';
import { countOf } from '../domain/plural';

type PreviewRow = ReturnType<typeof previewDailyExpenseCsv>[number];

const FIELD_TYPES: DailyExpenseFieldType[] = ['text', 'number', 'choice'];
type RangePreset = 'all' | 'this_month' | 'last_7_days' | 'last_30_days';

export default function DailyExpenseSheet() {
  const app = useApp();
  const { c } = useTheme();
  const { width } = useWindowDimensions();
  const compact = width < 420;
  const [sheetId, setSheetId] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);

  // Filters
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [showFromPicker, setShowFromPicker] = useState(false);
  const [showToPicker, setShowToPicker] = useState(false);
  const [query, setQuery] = useState('');
  const [rangePreset, setRangePreset] = useState<RangePreset | null>('all');
  const [rangeDay, setRangeDay] = useState(app.today);
  if (rangeDay !== app.today) {
    setRangeDay(app.today);
    if (rangePreset && rangePreset !== 'all') fillRange(rangePreset);
  }
  const [paging, setPaging] = useState(() => firstPage(''));

  // Import / Export
  const [preview, setPreview] = useState<PreviewRow[] | null>(null);
  const [includeDuplicates, setIncludeDuplicates] = useState(false);
  const [busy, setBusy] = useState(false);

  // Sheet & Column Management
  const [newSheetName, setNewSheetName] = useState('');
  const [showNewSheet, setShowNewSheet] = useState(false);
  const [renameName, setRenameName] = useState<string | null>(null);
  const [newFieldName, setNewFieldName] = useState('');
  const [newFieldType, setNewFieldType] = useState<DailyExpenseFieldType>('text');
  const [newFieldOptions, setNewFieldOptions] = useState('');
  const [savingSheet, runSheet] = useSaveLock();
  const [savingName, runName] = useSaveLock();
  const [savingField, runField] = useSaveLock();
  const [importing, runImport] = useSaveLock();

  const sheet = app.data.dailyExpenseSheets.find((item) => item.id === sheetId) ?? app.data.dailyExpenseSheets[0];
  const fields = useMemo(() => app.data.dailyExpenseFields.filter((field) => sheet?.fieldIds.includes(field.id)), [app.data.dailyExpenseFields, sheet]);

  // A date still being typed filters nothing.
  const fromDate = parseExpenseSheetDate(from) ?? undefined;
  const toDate = parseExpenseSheetDate(to) ?? undefined;
  const sheetEntries = useMemo(() => app.data.dailyExpenseEntries.filter((item) => item.sheetId === sheet?.id), [app.data.dailyExpenseEntries, sheet?.id]);
  const entries = useMemo(
    () => filterDailyExpenseEntries(sheetEntries, { from: fromDate, to: toDate, query: query || undefined }),
    [sheetEntries, fromDate, query, toDate],
  );
  const sheetEntryCount = sheetEntries.length;

  const totalByCurrency = useMemo(() => {
    const totals = new Map<string, number>();
    for (const entry of entries) totals.set(entry.currency, (totals.get(entry.currency) ?? 0) + entry.amountMinor);
    return [...totals.entries()];
  }, [entries]);

  const pageKey = [sheet?.id, fromDate, toDate, query.trim().toLowerCase()].join('|');
  const current = withKey(paging, pageKey);
  if (current !== paging) setPaging(current);
  const sorted = useMemo(() => newestDayFirst(entries), [entries]);
  const page = pageOf(sorted, limitFor(current, pageKey), 'entry', 'entries');
  const days = dayRows(expenseDays(sorted, page.visible.length), rowsOf(sorted, page.visible.length, [editingId]));

  async function createSheet() {
    const error = await app.addDailyExpenseSheet({ name: newSheetName.trim() || 'Daily Expenses', currency: app.data.settings.currency, fieldIds: [] });
    if (error) return notify('Could not create sheet', error);
    setNewSheetName('');
    setShowNewSheet(false);
  }

  if (!sheet) {
    return (
      <Card>
        <SectionTitle>Create a daily expense sheet</SectionTitle>
        <Text style={[typography.secondary, { color: c.sub, marginBottom: space.md }]}>
          A separate sheet for daily spending. Your Cycle records are not changed.
        </Text>
        <Field label="Sheet name" value={newSheetName} onChangeText={setNewSheetName} placeholder="Daily travel expenses" />
        <Button label="Create sheet" disabled={savingSheet} onPress={() => void runSheet(createSheet)} />
      </Card>
    );
  }

  function applyRangePreset(preset: RangePreset) {
    setRangePreset(preset);
    setShowFromPicker(false);
    setShowToPicker(false);
    if (preset === 'all') {
      setFrom('');
      setTo('');
    } else fillRange(preset);
  }

  function fillRange(preset: Exclude<RangePreset, 'all'>) {
    const { from: pFrom, to: pTo } = getDateRangePreset(preset, app.today);
    setFrom(pFrom);
    setTo(pTo);
  }

  async function exportCsv() {
    try {
      const receipts = sheetReceipts();
      // One file: receipt file names go in their own column, so there is no second download or share sheet.
      await exportTextFile(`personal-assistant-daily-expenses-${sheet.id}.csv`, `\uFEFF${dailyExpenseEntriesToCsv(entries, fields, receipts)}`, 'text/csv', { moveBeforeShare: true });
      notify('CSV export ready', receipts.length > 0
        ? 'Receipt file names are in the last column; the photos are in Excel and PDF.'
        : 'CSV file ready.');
    } catch (error) {
      notify('Export failed', error instanceof Error ? error.message : 'Could not export the CSV file.');
    }
  }

  function sheetReceipts() {
    const entryIds = new Set(entries.map((entry) => entry.id));
    return app.data.receiptAttachments.filter((receipt) => receipt.recordType === 'daily_expense' && entryIds.has(receipt.recordId));
  }

  // One file per button: two exports in a row stacked two share sheets on Android, and
  // browsers block the second automatic download.
  async function exportFile(kind: 'excel' | 'pdf') {
    setBusy(true);
    const name = `personal-assistant-daily-expenses-${sheet.id}.${kind === 'excel' ? 'xlsx' : 'pdf'}`;
    try {
      if (kind === 'excel') await exportDailyExpenseXlsx(name, sheet, entries, fields, sheetReceipts());
      else await exportDailyExpensePdf(name, sheet, entries, fields, sheetReceipts(), { from: fromDate ?? '', to: toDate ?? '' });
      notify(kind === 'excel' ? 'Excel file ready' : 'PDF ready', Platform.OS === 'web' ? 'It is in your downloads.' : 'Choose where to save or share it.');
    } catch (error) {
      notify('Export failed', error instanceof Error ? error.message : 'Could not export the sheet.');
    } finally {
      setBusy(false);
    }
  }

  async function importFile() {
    setBusy(true);
    try {
      const picked = await pickBinaryFile();
      if (!picked) return;
      const isCsv = picked.name.toLowerCase().endsWith('.csv');
      let text: string;
      if (isCsv) {
        text = new TextDecoder().decode(picked.bytes);
      } else {
        const workbook = XLSX.read(picked.bytes, { type: 'array' });
        const worksheetName = workbook.SheetNames[0];
        if (!worksheetName || !workbook.Sheets[worksheetName]) {
          throw new Error('The XLSX file has no readable worksheet.');
        }
        text = XLSX.utils.sheet_to_csv(workbook.Sheets[worksheetName]);
      }
      const rows = previewDailyExpenseCsv(text, sheet.currency, sheetEntries, fields, app.data.settings.customCurrencies);
      if (!rows.some((row) => row.entry)) return notify('Import failed', rows[0]?.error ?? 'The file has no entries.');
      setPreview(rows);
    } catch (error) {
      notify('Import failed', error instanceof Error ? error.message : 'Could not read the file.');
    } finally {
      setBusy(false);
    }
  }

  async function importPreview() {
    if (!preview) return;
    const rows = preview.filter((row) => row.entry && (!row.duplicate || includeDuplicates));
    for (const row of rows) {
      if (!row.entry) continue;
      const error = await app.addDailyExpenseEntry({ ...row.entry, sheetId: sheet.id });
      if (error) return notify('Import stopped', error);
    }
    notify('Import complete', `${rows.length} added, ${preview.length - rows.length} skipped.`);
    setPreview(null);
  }

  async function saveSheetName() {
    if (renameName === null) return;
    const error = await app.updateDailyExpenseSheet(sheet.id, { name: renameName.trim() });
    if (error) return notify('Could not rename sheet', error);
    setRenameName(null);
  }

  async function addField() {
    const name = newFieldName.trim();
    if (!name) return;
    const options = newFieldType === 'choice'
      ? newFieldOptions.split(',').map((s) => s.trim()).filter(Boolean)
      : [];
    if (newFieldType === 'choice' && options.length === 0) {
      return notify('Options required', 'Enter at least one option separated by commas for choice fields.');
    }
    const error = await app.addDailyExpenseField({ name, type: newFieldType, options, required: false });
    if (error) return notify('Could not add field', error);
    setNewFieldName('');
    setNewFieldOptions('');
  }

  return (
    <View style={{ gap: space.md }}>
      <Card>
        <SectionTitle action={<Button size="compact" label="New sheet" onPress={() => setShowNewSheet((value) => !value)} />}>Daily Expense Sheet</SectionTitle>
        <Text style={[typography.secondary, { color: c.sub }]}>Sheet: {sheet.name}</Text>
        {showNewSheet ? (
          <View style={{ marginTop: space.sm }}>
            <Field label="New sheet name" value={newSheetName} onChangeText={setNewSheetName} placeholder="November travel" />
            <Button size="compact" label="Create" disabled={savingSheet} onPress={() => void runSheet(createSheet)} />
          </View>
        ) : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: space.sm }}>
          {app.data.dailyExpenseSheets.map((item) => (
            <Button key={item.id} size="compact" kind={item.id === sheet.id ? 'primary' : 'secondary'} label={item.name} onPress={() => { setSheetId(item.id); setRenameName(null); setEditingId(null); }} />
          ))}
        </View>
        {renameName !== null ? (
          <View style={{ marginTop: space.sm }}>
            <Field label="Sheet name" value={renameName} onChangeText={setRenameName} />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <Button size="compact" label="Save name" disabled={savingName} onPress={() => void runName(saveSheetName)} />
              <Button size="compact" kind="secondary" label="Cancel" disabled={savingName} onPress={() => setRenameName(null)} />
            </View>
          </View>
        ) : (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: space.sm }}>
            <Button size="compact" kind="secondary" label="Rename sheet" accessibilityLabel={`Rename sheet ${sheet.name}`} onPress={() => setRenameName(sheet.name)} />
            <ConfirmButton
              size="compact"
              label="Delete sheet"
              confirmLabel={sheetEntryCount ? `Tap again to move the sheet and ${countOf(sheetEntryCount, 'entry', 'entries')} to Trash` : 'Tap again to move the sheet to Trash'}
              accessibilityLabel={`Delete sheet ${sheet.name}`}
              onConfirm={async () => {
                const error = await app.deleteDailyExpenseSheet(sheet.id);
                if (error) notify('Could not delete sheet', error);
                else {
                  setSheetId('');
                  setEditingId(null);
                }
              }}
            />
          </View>
        )}
      </Card>

      <DailyEntryForm sheetId={sheet.id} fields={fields} />

      <Card>
        <SectionTitle>Custom columns</SectionTitle>
        <Text style={[typography.secondary, { color: c.sub, marginBottom: space.sm }]}>
          Add your own columns to this sheet.
        </Text>
        <Field label="Column name" value={newFieldName} onChangeText={setNewFieldName} placeholder="e.g. Vehicle" />
        <Chips label="Column type" options={FIELD_TYPES} value={newFieldType} onChange={setNewFieldType} />
        {newFieldType === 'choice' ? (
          <Field
            label="Options - comma separated"
            value={newFieldOptions}
            onChangeText={setNewFieldOptions}
            placeholder="Cash, bKash, Card, Nagad"
          />
        ) : null}
        <Button size="compact" label="Add column" disabled={savingField} onPress={() => void runField(addField)} />

        {fields.length > 0 ? (
          <View style={{ marginTop: space.md, gap: space.xs }}>
            <Text style={[typography.secondary, { fontWeight: '600', color: c.text }]}>Active columns for this sheet:</Text>
            {fields.map((f) => (
              <View key={f.id} style={{ flexDirection: compact ? 'column' : 'row', alignItems: compact ? 'stretch' : 'center', justifyContent: 'space-between', gap: 6, paddingVertical: 4 }}>
                <Text style={[typography.secondary, { color: c.text, flexShrink: 1 }]}>
                  • {f.name} <Text style={{ color: c.sub }}>- {f.type}{f.options.length ? ` - ${f.options.join(', ')}` : ''}</Text>
                </Text>
                <Button
                  size="compact"
                  kind="danger"
                  label="Remove"
                  accessibilityLabel={`Remove column ${f.name}`}
                  onPress={ignoreRepeat(() => void app.deleteDailyExpenseField(f.id))}
                  style={compact ? { width: '100%' } : undefined}
                />
              </View>
            ))}
          </View>
        ) : null}
      </Card>

      <Card>
        <SectionTitle>Filter and export</SectionTitle>

        <View style={{ gap: space.xs, marginBottom: space.sm }}>
          <Text style={[typography.secondary, { fontWeight: '600', color: c.text }]}>Date range presets:</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {(['all', 'this_month', 'last_7_days', 'last_30_days'] as const).map((pr) => {
              const labels: Record<RangePreset, string> = {
                all: 'All dates',
                this_month: 'This month',
                last_7_days: 'Last 7 days',
                last_30_days: 'Last 30 days',
              };
              const isSelected = rangePreset === pr;
              return (
                <Pressable
                  key={pr}
                  accessibilityRole="button"
                  accessibilityLabel={`Filter ${labels[pr]}`}
                  onPress={() => applyRangePreset(pr)}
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
                    {labels[pr]}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Field label="From" value={from} onChangeText={(text) => { setFrom(text); setRangePreset(null); }} placeholder="YYYY-MM-DD" />
            <Button
              size="compact"
              kind="secondary"
              label={showFromPicker ? 'Hide ▲' : '📅 Calendar'}
              onPress={() => { setShowToPicker(false); setShowFromPicker((v) => !v); }}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Field label="To" value={to} onChangeText={(text) => { setTo(text); setRangePreset(null); }} placeholder="YYYY-MM-DD" />
            <Button
              size="compact"
              kind="secondary"
              label={showToPicker ? 'Hide ▲' : '📅 Calendar'}
              onPress={() => { setShowFromPicker(false); setShowToPicker((v) => !v); }}
            />
          </View>
        </View>
        {/* Full width below the row: inside a half-width column the month grid is too narrow on phones. */}
        {showFromPicker ? (
          <CalendarPicker
            value={from}
            today={app.today}
            onChange={(p) => { setFrom(p); setShowFromPicker(false); setRangePreset(null); }}
            onClose={() => setShowFromPicker(false)}
          />
        ) : null}
        {showToPicker ? (
          <CalendarPicker
            value={to}
            today={app.today}
            onChange={(p) => { setTo(p); setShowToPicker(false); setRangePreset(null); }}
            onClose={() => setShowToPicker(false)}
          />
        ) : null}

        <View style={{ marginTop: space.md }}>
          <Field
            label="Search by place, note or custom value"
            value={query}
            onChangeText={setQuery}
            placeholder="Filter by keyword…"
          />
        </View>

        <Text style={[typography.cardTitle, { color: c.text, marginVertical: space.sm }]}>
          Totals: {totalByCurrency.map(([key, value]) => formatMoney(value, key)).join(' / ') || '—'}
          <Text style={[typography.secondary, { color: c.sub, fontWeight: '400' }]}> - {countOf(entries.length, 'entry', 'entries')}</Text>
        </Text>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Button size="compact" label="Export CSV" style={{ flexGrow: 1, minWidth: 120 }} onPress={() => void exportCsv()} />
          <Button size="compact" label={busy ? 'Working…' : 'Export Excel'} style={{ flexGrow: 1, minWidth: 120 }} onPress={() => void exportFile('excel')} disabled={busy} />
          <Button size="compact" label={busy ? 'Working…' : 'Export PDF'} style={{ flexGrow: 1, minWidth: 120 }} onPress={() => void exportFile('pdf')} disabled={busy} />
          <Button size="compact" kind="secondary" label={busy ? 'Working…' : 'Import CSV or Excel'} style={{ flexGrow: 1, minWidth: 160 }} onPress={() => void importFile()} disabled={busy} />
        </View>

        {preview ? (
          <View style={{ marginTop: space.md, gap: 8 }}>
            <Text style={[typography.secondary, { color: c.text }]}>
              Preview: {preview.filter((row) => row.entry).length} valid, {preview.filter((row) => row.error).length} invalid, {preview.filter((row) => row.duplicate).length} duplicate.
            </Text>
            <Button size="compact" kind="secondary" label={includeDuplicates ? 'Duplicates included' : 'Skip duplicates'} onPress={() => setIncludeDuplicates((value) => !value)} />
            <Button label="Import preview" disabled={importing} onPress={() => void runImport(importPreview)} />
          </View>
        ) : null}
      </Card>

      {days.length === 0 ? (
        <EmptyState title="No daily entries found" hint="Change the dates or search, or add an entry above." />
      ) : (
        <ListPart opened={page.visible.length} onPrevious={(limit) => setPaging({ key: pageKey, limit })} style={{ gap: space.md }}>
          {days.map((day) => (
            <View key={day.date} style={{ gap: 8 }}>
              <SectionTitle>{day.date}</SectionTitle>
              {day.entries.map((entry) => editingId === entry.id ? (
                <DailyEntryForm key={entry.id} sheetId={sheet.id} fields={fields} entry={entry} onDone={() => setEditingId(null)} />
              ) : (
                <Card key={entry.id}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                    <View style={{ flex: 1 }}>
                      <Text style={[typography.cardTitle, { color: c.text }]}>{entry.category}</Text>
                      <Text style={[typography.secondary, { color: c.sub }]}>{formatMoney(entry.amountMinor, entry.currency)}</Text>
                      {entry.note ? (
                        <Text style={[typography.caption, { color: c.sub, fontStyle: 'italic', marginTop: 2 }]}>
                          {entry.note}
                        </Text>
                      ) : null}
                      {fields.map((field) =>
                        entry.customValues[field.id] ? (
                          <Text key={field.id} style={[typography.caption, { color: c.sub }]}>
                            {field.name}: {entry.customValues[field.id]}
                          </Text>
                        ) : null
                      )}
                    </View>
                    <View style={{ gap: 4 }}>
                      <Button size="compact" label="Edit" accessibilityLabel={`Edit entry ${formatMoney(entry.amountMinor, entry.currency)}, ${entry.date}`} onPress={() => setEditingId(entry.id)} />
                      <Button size="compact" kind="danger" label="Delete" accessibilityLabel={`Delete entry ${formatMoney(entry.amountMinor, entry.currency)}, ${entry.date}`} onPress={ignoreRepeat(() => void app.deleteDailyExpenseEntry(entry.id))} />
                    </View>
                  </View>
                  <ReceiptAttachments recordType="daily_expense" recordId={entry.id} />
                </Card>
              ))}
              {day.totals ? (
                <Text style={[typography.cardTitle, { color: c.primary, textAlign: 'right' }]}>
                  Total for {day.date}: {day.totals.map(([key, value]) => formatMoney(value, key)).join(' / ')}
                </Text>
              ) : null}
            </View>
          ))}
        </ListPart>
      )}
      {page.caption ? <Text style={[typography.caption, { color: c.sub }]}>{page.caption}</Text> : null}
      {page.hidden ? <Button kind="secondary" label={`Show ${page.nextCount} more`} accessibilityLabel={`Show ${countOf(page.nextCount, 'more entry', 'more entries')}`} onPress={() => setPaging(showMore(current, pageKey))} /> : null}
    </View>
  );
}
