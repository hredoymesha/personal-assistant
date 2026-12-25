import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { Text } from './Text';
import {
  Contact,
  ContactField,
  ContactsSortOrder,
  getPermissionsAsync,
  requestPermissionsAsync,
} from 'expo-contacts';
import {
  CACHED_CONTACTS_DISPLAY_LIMIT,
  cleanPhone,
  mergeDuplicateContacts,
  uniquePhones,
  filterContacts,
  hasPlanDrifted,
  mergeSelectedContacts,
  planContactImport,
  planFileImport,
  summarizeCachedContactsView,
  type StagingPlan,
} from '../domain/contacts';
import type { SyncedContact } from '../domain/types';
import { countOf } from '../domain/plural';
import { decodeVcardBytes, parseVcards } from '../domain/vcard';
import { pickBinaryFile } from '../services/files';
import { useApp } from '../state/AppProvider';
import { partStart } from '../domain/paging';
import { Banner, Button, Card, ConfirmButton, ExpandableSection, Field, ListPart } from './components';
import { type as typography, useTheme } from './theme';

const BATCH_SIZE = 200;
const PAGE_SIZE = 25;
const MAX_FILE_BYTES = 30 * 1024 * 1024;
const FIELDS = [ContactField.FULL_NAME, ContactField.PHONES, ContactField.EMAILS, ContactField.IMAGE] as const;

export default function ContactsSync() {
  const app = useApp();
  const { c } = useTheme();
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const [busy, setBusy] = useState<'phone' | 'file' | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ tone: 'info' | 'danger'; text: string } | null>(null);
  const [search, setSearch] = useState('');

  // Staging / review state for native import
  const [stagedPlan, setStagedPlan] = useState<StagingPlan | null>(null);
  const [rawFetched, setRawFetched] = useState<SyncedContact[] | null>(null);
  const [fromFile, setFromFile] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [candidateFilter, setCandidateFilter] = useState('');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const contacts = useMemo(
    () => [...app.data.syncedContacts].sort((a, b) => a.fullName.localeCompare(b.fullName)),
    [app.data.syncedContacts],
  );

  const matchedContacts = useMemo(
    () => filterContacts(contacts, search),
    [contacts, search],
  );

  const visible = useMemo(
    () => matchedContacts.slice(0, CACHED_CONTACTS_DISPLAY_LIMIT),
    [matchedContacts],
  );

  const searchSummary = useMemo(
    () =>
      summarizeCachedContactsView(
        contacts.length,
        matchedContacts.length,
        visible.length,
        search,
      ),
    [contacts.length, matchedContacts.length, visible.length, search],
  );

  // Filtered candidate list in staging view
  const candidateQuery = candidateFilter.trim().toLocaleLowerCase();
  const filteredCandidates = useMemo(() => {
    if (!stagedPlan) return [];
    if (!candidateQuery) return stagedPlan.candidates;
    return stagedPlan.candidates.filter((cand) =>
      `${cand.contact.fullName} ${cand.contact.phones.join(' ')} ${cand.contact.emails.join(' ')}`
        .toLocaleLowerCase()
        .includes(candidateQuery),
    );
  }, [stagedPlan, candidateQuery]);
  const openedCount = Math.min(visibleCount, filteredCandidates.length);

  function review(plan: StagingPlan, contactsRead: SyncedContact[], isFile: boolean) {
    setRawFetched(contactsRead);
    setStagedPlan(plan);
    setFromFile(isFile);
    // Default selection: select all candidates except conflicts
    setSelectedIds(
      new Set(
        plan.candidates
          .filter((c) => c.status !== 'conflict')
          .map((c) => c.contact.id),
      ),
    );
    setCandidateFilter('');
    setVisibleCount(PAGE_SIZE);
  }

  async function importFile() {
    if (busy || saving) return;
    setBusy('file');
    setMessage(null);
    try {
      const picked = await pickBinaryFile(MAX_FILE_BYTES);
      if (!picked || !isMountedRef.current) return;
      const read = parseVcards(decodeVcardBytes(picked.bytes), new Date().toISOString());
      if (!read.length) throw new Error('This file has no contacts.');
      const plan = planFileImport(app.data.syncedContacts, read);
      review(plan, read, true);
      setMessage({
        tone: 'info',
        text: `Found ${countOf(plan.candidates.length, 'contact')} in this file. Choose which ones to import below.`,
      });
    } catch (error) {
      if (isMountedRef.current) {
        setMessage({ tone: 'danger', text: error instanceof Error ? error.message : 'Could not read this file.' });
      }
    } finally {
      if (isMountedRef.current) setBusy(null);
    }
  }

  async function startNativeRefresh() {
    if (busy || saving) return;
    setBusy('phone');
    setMessage(null);

    try {
      const current = await getPermissionsAsync();
      const permission = current.granted ? current : await requestPermissionsAsync();
      if (!permission.granted) {
        if (isMountedRef.current) {
          setMessage({
            tone: 'danger',
            text: 'Contacts permission was not given. Saved contacts were not changed.',
          });
        }
        return;
      }

      const syncedAt = new Date().toISOString();
      const fetched: SyncedContact[] = [];

      for (let offset = 0; ; offset += BATCH_SIZE) {
        const page = await Contact.getAllDetails(FIELDS, {
          limit: BATCH_SIZE,
          offset,
          sortOrder: ContactsSortOrder.GivenName,
        });

        fetched.push(
          ...page.map((contact) => ({
            id: contact.id,
            fullName: contact.fullName?.trim() ?? '',
            phones: uniquePhones(contact.phones.map((phone) => cleanPhone(phone.number ?? '')).filter(Boolean)),
            emails: contact.emails.map((email) => email.address?.trim() ?? '').filter(Boolean),
            photoUri: contact.image ?? null,
            syncedAt,
          })),
        );

        if (page.length < BATCH_SIZE) break;
      }

      const merged = mergeDuplicateContacts(fetched);
      const plan = planContactImport(app.data.syncedContacts, merged);

      if (isMountedRef.current) {
        review(plan, merged, false);
        const limited = permission.accessPrivileges === 'limited';
        setMessage({
          tone: 'info',
          text: `Found ${plan.candidates.length} contacts on this phone${limited ? ' (you allowed access to only some of them)' : ''}. Choose which ones to import below.`,
        });
      }
    } catch (error) {
      if (isMountedRef.current) {
        setMessage({
          tone: 'danger',
          text: error instanceof Error
            ? `Could not read device contacts: ${error.message}. The existing cache was kept.`
            : 'Could not read device contacts. The existing cache was kept.',
        });
      }
    } finally {
      if (isMountedRef.current) {
        setBusy(null);
      }
    }
  }

  async function applyStagedImport() {
    if (!stagedPlan || !rawFetched || saving) return;
    setSaving(true);
    setMessage(null);

    try {
      // The cache may have changed since the preview, so check again
      const freshPlan = (fromFile ? planFileImport : planContactImport)(app.data.syncedContacts, rawFetched);

      // Check candidate-by-candidate if status, target ID, diffs, or counts drifted from what was previewed
      if (hasPlanDrifted(stagedPlan, freshPlan)) {
        if (isMountedRef.current) {
          setStagedPlan(freshPlan);
          setSelectedIds((prev) => {
            const allowed = new Set(
              freshPlan.candidates
                .filter((c) => c.status !== 'conflict')
                .map((c) => c.contact.id),
            );
            const next = new Set<string>();
            for (const id of prev) {
              if (allowed.has(id)) next.add(id);
            }
            return next;
          });
          setMessage({
            tone: 'danger',
            text: 'Your saved contacts changed meanwhile. The list was updated; check it again before importing.',
          });
        }
        return;
      }

      const selectedCandidates = freshPlan.candidates.filter((c) =>
        selectedIds.has(c.contact.id),
      );

      const { merged, addedCount, updatedCount, skippedConflictCount } = mergeSelectedContacts(
        app.data.syncedContacts,
        selectedCandidates,
      );

      const error = await app.replaceSyncedContacts(merged);

      if (error) {
        if (isMountedRef.current) {
          setMessage({
            tone: 'danger',
            text: `Could not save contacts: ${error}. Prior cache kept.`,
          });
        }
        return;
      }

      if (isMountedRef.current) {
        setStagedPlan(null);
        setRawFetched(null);
        setSelectedIds(new Set());
        setCandidateFilter('');
        setMessage({
          tone: 'info',
          text: `Added ${addedCount}, updated ${updatedCount}${skippedConflictCount ? `, skipped ${skippedConflictCount} that did not match` : ''}. ${merged.length} contacts saved.`,
        });
      }
    } catch (err) {
      if (isMountedRef.current) {
        setMessage({
          tone: 'danger',
          text: err instanceof Error
            ? `Failed to apply import: ${err.message}. Prior cache kept.`
            : 'Failed to apply import. Prior cache kept.',
        });
      }
    } finally {
      if (isMountedRef.current) {
        setSaving(false);
      }
    }
  }

  function toggleCandidate(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function selectAllCandidates() {
    if (!stagedPlan) return;
    setSelectedIds(new Set(stagedPlan.candidates.map((c) => c.contact.id)));
  }

  function deselectAllCandidates() {
    setSelectedIds(new Set());
  }

  function selectNewAndUpdatesOnly() {
    if (!stagedPlan) return;
    setSelectedIds(
      new Set(
        stagedPlan.candidates
          .filter((c) => c.status !== 'identical')
          .map((c) => c.contact.id),
      ),
    );
  }

  const importButton = stagedPlan ? null : (
    <Button
      kind="secondary"
      label={busy === 'file' ? 'Reading file…' : 'Import from file (.vcf)'}
      disabled={busy !== null || saving}
      style={{ marginTop: 8 }}
      onPress={() => {
        void importFile();
      }}
    />
  );

  return (
    <ExpandableSection title="Device contacts">

      {Platform.OS === 'web' ? (
        <Card>
          <Text style={[typography.body, { color: c.sub }]}>
            A browser cannot read phone contacts. Export them from Google Contacts or your phone as a .vcf file.
          </Text>
          {importButton}
        </Card>
      ) : (
        <Card>
          <Text style={[typography.secondary, { color: c.sub, marginBottom: 8 }]}>
            Refresh reads names, numbers, emails and photos from your contacts, only when you tap it.
            They stay on this phone.
          </Text>
          {!stagedPlan ? (
            <Button
              label={busy === 'phone' ? 'Reading device contacts…' : 'Refresh contacts now'}
              disabled={busy !== null || saving}
              onPress={() => {
                void startNativeRefresh();
              }}
            />
          ) : null}
          {importButton}
        </Card>
      )}

      {message ? (
        <Banner text={message.text} tone={message.tone} />
      ) : null}

      {stagedPlan ? (
        <Card>
          <Text style={[typography.cardTitle, { color: c.text, marginBottom: 4 }]}>
            Review contacts to import
          </Text>
          <Text style={[typography.secondary, { color: c.sub, marginBottom: 8 }]}>
            {stagedPlan.newCount} new, {stagedPlan.updateCount} changed, {stagedPlan.identicalCount} already saved{stagedPlan.conflictCount ? `, ${stagedPlan.conflictCount} skipped` : ''}.
            {'\n'}
            Selected: {selectedIds.size} of {stagedPlan.candidates.length}. Contacts you leave unselected are not changed.
          </Text>
          {stagedPlan.conflictCount > 0 ? (
            <Text style={{ color: c.danger, fontSize: 13, marginBottom: 8 }}>
              {stagedPlan.conflictCount === 1 ? 'One contact matches' : `${stagedPlan.conflictCount} contacts match`} a saved contact with a different name or number. They will be skipped so the saved contact is not overwritten.
            </Text>
          ) : null}

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
            <Button
              kind="secondary"
              label={`Select all (${stagedPlan.candidates.length})`}
              disabled={saving}
              onPress={selectAllCandidates}
            />
            <Button
              kind="secondary"
              label="Deselect all"
              disabled={saving}
              onPress={deselectAllCandidates}
            />
            {stagedPlan.identicalCount > 0 ? (
              <Button
                kind="secondary"
                label={`Select new and changed (${stagedPlan.newCount + stagedPlan.updateCount})`}
                disabled={saving}
                onPress={selectNewAndUpdatesOnly}
              />
            ) : null}
          </View>

          <Field
            label="Search candidates"
            value={candidateFilter}
            onChangeText={(text) => { setCandidateFilter(text); setVisibleCount(PAGE_SIZE); }}
          />

          {/* Drawn in pages of 25; drawing hundreds at once was slow on phones. */}
          <View style={{ marginTop: 8 }}>
            <ListPart opened={openedCount} onPrevious={setVisibleCount}>
              {filteredCandidates.slice(partStart(openedCount), openedCount).map((cand) => {
                const isSelected = selectedIds.has(cand.contact.id);
                return (
                  <Pressable
                    key={cand.contact.id}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: isSelected }}
                    onPress={() => toggleCandidate(cand.contact.id)}
                    style={{
                      paddingVertical: 8,
                      borderTopWidth: 1,
                      borderTopColor: c.border,
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 10,
                    }}
                  >
                    <Text style={{ color: isSelected ? c.primary : c.sub, fontSize: 18, fontWeight: '700' }}>
                      {isSelected ? '☑' : '☐'}
                    </Text>
                    <View style={{ flex: 1 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <Text style={{ color: c.text, fontWeight: '600', fontSize: 15, flexShrink: 1 }}>
                          {cand.contact.fullName || 'No name'}
                        </Text>
                        <Text
                          style={{
                            fontSize: 11,
                            fontWeight: '700',
                            paddingHorizontal: 5,
                            paddingVertical: 1,
                            borderRadius: 4,
                            backgroundColor:
                              cand.status === 'new'
                                ? c.success + '22'
                                : cand.status === 'update'
                                ? c.warn + '22'
                                : cand.status === 'conflict'
                                ? c.danger + '22'
                                : c.sub + '22',
                            color:
                              cand.status === 'new'
                                ? c.success
                                : cand.status === 'update'
                                ? c.warn
                                : cand.status === 'conflict'
                                ? c.danger
                                : c.sub,
                          }}
                        >
                          {cand.status.toUpperCase()}
                        </Text>
                      </View>
                      {cand.conflictReason ? (
                        <Text style={{ color: c.danger, fontSize: 12 }}>
                          {cand.conflictReason}
                        </Text>
                      ) : null}
                      {cand.changes?.length ? (
                        <Text style={{ color: c.warn, fontSize: 12 }}>
                          Changes: {cand.changes.join(', ')}
                        </Text>
                      ) : null}
                      {uniquePhones(cand.contact.phones).map((phone, i) => (
                        <Text key={i} style={{ color: c.sub, fontSize: 13 }}>
                          {phone}
                        </Text>
                      ))}
                    </View>
                  </Pressable>
                );
              })}
            </ListPart>
            {filteredCandidates.length > visibleCount ? (
              <View style={{ marginTop: 8, gap: 6 }}>
                <Text style={[typography.caption, { color: c.sub }]}>
                  Showing {partStart(openedCount) ? `${partStart(openedCount) + 1} to ` : ''}{openedCount} of {filteredCandidates.length}.
                </Text>
                <Button
                  kind="secondary"
                  size="compact"
                  label={`Show ${Math.min(PAGE_SIZE, filteredCandidates.length - visibleCount)} more`}
                  onPress={() => setVisibleCount((count) => count + PAGE_SIZE)}
                />
              </View>
            ) : null}
          </View>

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
            <Button
              label={saving ? 'Saving…' : `Import ${selectedIds.size}`}
              disabled={selectedIds.size === 0 || saving}
              style={{ flexGrow: 2, minWidth: 140 }}
              onPress={() => {
                void applyStagedImport();
              }}
            />
            <Button
              kind="secondary"
              label="Cancel"
              disabled={saving}
              style={{ flexGrow: 1, minWidth: 110 }}
              onPress={() => {
                setStagedPlan(null);
                setRawFetched(null);
                setSelectedIds(new Set());
                setCandidateFilter('');
                setMessage({
                  tone: 'info',
                  text: 'Import cancelled. Saved contacts were not changed.',
                });
              }}
            />
          </View>
        </Card>
      ) : null}

      <Card>
        <Text style={{ color: c.text, fontWeight: '700', fontSize: 15, marginBottom: 4 }}>
          {contacts.length} cached contacts
        </Text>
        {contacts.length > 0 ? (
          <>
            <Field
              label="Search cached contacts"
              value={search}
              onChangeText={setSearch}
            />
            {searchSummary.emptySearch ? (
              <Text style={{ color: c.sub, marginTop: 8, fontSize: 13 }}>
                {searchSummary.noticeText}
              </Text>
            ) : null}
            {visible.map((contact) => (
              <View
                key={contact.id}
                style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: c.border }}
              >
                <Text style={{ color: c.text, fontWeight: '600', flexShrink: 1 }}>
                  {contact.fullName || 'No name'}
                </Text>
                {uniquePhones(contact.phones).map((phone, index) => (
                  <Text key={`${contact.id}-phone-${index}`} style={{ color: c.sub, fontSize: 13 }}>
                    {phone}
                  </Text>
                ))}
                {contact.emails.map((email, index) => (
                  <Text key={`${contact.id}-email-${index}`} style={{ color: c.sub, fontSize: 13 }}>
                    {email}
                  </Text>
                ))}
              </View>
            ))}
            {searchSummary.truncated ? (
              <Text style={{ color: c.sub, marginTop: 6, fontSize: 13 }}>
                {searchSummary.noticeText}
              </Text>
            ) : null}
            <View style={{ marginTop: 12 }}>
              <ConfirmButton
                label="Clear Personal Assistant cached contacts"
                confirmLabel="Tap again to clear cache"
                onConfirm={async () => {
                  const error = await app.clearSyncedContacts();
                  setMessage(
                    error
                      ? { tone: 'danger', text: `Could not clear cached contacts: ${error}` }
                      : {
                          tone: 'info',
                          text: "Saved contacts cleared. Your phone's contacts were not changed.",
                        },
                  );
                }}
              />
            </View>
          </>
        ) : (
          <Text style={[typography.body, { color: c.sub, marginTop: 4 }]}>
            {Platform.OS === 'web'
              ? 'There are no cached contacts here.'
              : 'No contacts are cached. Tap "Refresh contacts now" above to import contacts from this phone.'}
          </Text>
        )}
      </Card>
    </ExpandableSection>
  );
}
