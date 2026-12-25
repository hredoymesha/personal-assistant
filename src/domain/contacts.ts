import type { SyncedContact } from './types';

export type ContactCandidateStatus = 'new' | 'update' | 'identical' | 'conflict';

export interface ContactCandidate {
  contact: SyncedContact;
  status: ContactCandidateStatus;
  matchingExistingId?: string;
  changes?: string[];
  conflictReason?: string;
}

export interface StagingPlan {
  candidates: ContactCandidate[];
  newCount: number;
  updateCount: number;
  identicalCount: number;
  conflictCount: number;
}

/** Strips whitespace only. Country codes and digits are left alone. */
export function cleanPhone(phone: string): string {
  return phone.trim();
}

// Compare numbers by digits, and treat Bangladesh's +880 01... the same as the local 01...
function phoneKey(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  return /^8801\d{9}$/.test(digits) ? digits.slice(2) : digits;
}

/** Drops repeats of the same number (phones often list it once per linked account). */
export function uniquePhones(phones: string[]): string[] {
  const seen = new Set<string>();
  return phones.filter((phone) => {
    const key = phoneKey(phone) || phone;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Phones often keep the same person twice, once on the SIM and once in a Google account. Entries
 * with the same name and the same numbers become one; the first keeps its id and gains any
 * emails or photo the other had.
 */
export function mergeDuplicateContacts(contacts: SyncedContact[]): SyncedContact[] {
  const byKey = new Map<string, SyncedContact>();
  const out: SyncedContact[] = [];
  for (const contact of contacts) {
    const numbers = [...new Set(contact.phones.map((phone) => phoneKey(phone) || phone))].sort().join(',');
    const key = `${contact.fullName.trim().toLowerCase()}|${numbers}`;
    const first = byKey.get(key);
    if (!numbers || !first) {
      if (numbers) byKey.set(key, contact);
      out.push(contact);
      continue;
    }
    const emails = [...first.emails];
    for (const email of contact.emails) {
      if (!emails.some((e) => e.toLowerCase() === email.toLowerCase())) emails.push(email);
    }
    const merged = { ...first, emails, photoUri: first.photoUri ?? contact.photoUri ?? null };
    byKey.set(key, merged);
    out[out.indexOf(first)] = merged;
  }
  return out;
}

function areFieldsEqual(a: SyncedContact, b: SyncedContact): boolean {
  if (a.fullName.trim() !== b.fullName.trim()) return false;
  if ((a.photoUri ?? null) !== (b.photoUri ?? null)) return false;

  const aPhones = a.phones.map(cleanPhone).filter(Boolean).sort();
  const bPhones = b.phones.map(cleanPhone).filter(Boolean).sort();
  if (aPhones.length !== bPhones.length) return false;
  for (let i = 0; i < aPhones.length; i++) {
    if (aPhones[i] !== bPhones[i]) return false;
  }

  const aEmails = a.emails.map((e) => e.trim().toLowerCase()).filter(Boolean).sort();
  const bEmails = b.emails.map((e) => e.trim().toLowerCase()).filter(Boolean).sort();
  if (aEmails.length !== bEmails.length) return false;
  for (let i = 0; i < aEmails.length; i++) {
    if (aEmails[i] !== bEmails[i]) return false;
  }

  return true;
}

function numbersOrEmails(contact: SyncedContact): string {
  const phones = contact.phones.map(cleanPhone).filter(Boolean).map((phone) => phoneKey(phone) || phone);
  const values = phones.length ? phones : contact.emails.map((email) => `@${email.trim().toLowerCase()}`);
  return [...new Set(values)].sort().join(',');
}

/**
 * Compares device contacts with the cached ones and decides what importing each would do.
 *
 * An existing record is only updated when it's clearly the same person: same ID, same name
 * and at least one phone number in common, or (across devices) the same name and the same set
 * of phones, or of emails when neither has a phone. A matching name alone is never enough, and
 * two different names sharing one number (a family or office line) is a conflict, not an
 * overwrite. Anything else is new. Conflicts are shown to the user and change nothing.
 */
export function planContactImport(
  existing: readonly SyncedContact[],
  incoming: readonly SyncedContact[],
): StagingPlan {
  const existingById = new Map<string, SyncedContact>();
  const existingByName = new Map<string, SyncedContact[]>();
  for (const c of existing) {
    existingById.set(c.id, c);
    const name = c.fullName.trim().toLowerCase();
    const sameName = existingByName.get(name);
    if (sameName) sameName.push(c);
    else existingByName.set(name, [c]);
  }

  const candidates: ContactCandidate[] = [];
  let newCount = 0;
  let updateCount = 0;
  let identicalCount = 0;
  let conflictCount = 0;

  for (const inc of incoming) {
    const matchById = existingById.get(inc.id);

    if (matchById) {
      if (areFieldsEqual(matchById, inc)) {
        candidates.push({
          contact: inc,
          status: 'identical',
          matchingExistingId: matchById.id,
        });
        identicalCount++;
        continue;
      }

      const sameName =
        matchById.fullName.trim().toLowerCase() === inc.fullName.trim().toLowerCase();

      const incPhones = inc.phones.map(cleanPhone).filter(Boolean);
      const matchPhones = matchById.phones.map(cleanPhone).filter(Boolean);
      const sharedPhoneCount = incPhones.filter((p) => matchPhones.includes(p)).length;
      const hasSharedPhone = sharedPhoneCount > 0;

      // Same name but no phone in common (or no phones): not proof of the same person
      if (sameName && !hasSharedPhone) {
        candidates.push({
          contact: inc,
          status: 'conflict',
          matchingExistingId: matchById.id,
          conflictReason: `Same name as your saved contact "${matchById.fullName}", but the phone numbers are different. It may be a different person, so it was not changed.`,
        });
        conflictCount++;
        continue;
      }

      // Different name under the same ID, or a shared phone line
      if (!sameName) {
        candidates.push({
          contact: inc,
          status: 'conflict',
          matchingExistingId: matchById.id,
          conflictReason: `This phone contact now has a different name than your saved contact "${matchById.fullName}". It may be a different person, so it was not changed.`,
        });
        conflictCount++;
        continue;
      }

      // Same name and at least one shared phone: safe to update
      const changes: string[] = [];
      if (JSON.stringify(matchById.phones) !== JSON.stringify(inc.phones)) changes.push('phones');
      if (JSON.stringify(matchById.emails) !== JSON.stringify(inc.emails)) changes.push('emails');
      if ((matchById.photoUri ?? null) !== (inc.photoUri ?? null)) changes.push('photo');

      candidates.push({
        contact: inc,
        status: 'update',
        matchingExistingId: matchById.id,
        changes,
      });
      updateCount++;
    } else {
      // No ID match. Across devices, accept only an identical name and the same numbers, or the
      // same emails when neither has a number.
      let contentMatch: SyncedContact | undefined;
      if (inc.fullName.trim()) {
        const incValues = numbersOrEmails(inc);
        contentMatch = existingByName.get(inc.fullName.trim().toLowerCase())?.find((ex) => numbersOrEmails(ex) === incValues);
      }

      if (contentMatch) {
        if (areFieldsEqual(contentMatch, inc)) {
          candidates.push({
            contact: inc,
            status: 'identical',
            matchingExistingId: contentMatch.id,
          });
          identicalCount++;
        } else {
          const changes: string[] = [];
          if (JSON.stringify(contentMatch.phones) !== JSON.stringify(inc.phones)) changes.push('phones');
          if (JSON.stringify(contentMatch.emails) !== JSON.stringify(inc.emails)) changes.push('emails');
          if ((contentMatch.photoUri ?? null) !== (inc.photoUri ?? null)) changes.push('photo');

          candidates.push({
            contact: inc,
            status: 'update',
            matchingExistingId: contentMatch.id,
            changes,
          });
          updateCount++;
        }
      } else {
        // Completely new contact (including same name with different phones)
        candidates.push({
          contact: inc,
          status: 'new',
        });
        newCount++;
      }
    }
  }

  return {
    candidates,
    newCount,
    updateCount,
    identicalCount,
    conflictCount,
  };
}

/** The most numbers, and the most emails, one saved contact can hold. */
export const MAX_CONTACT_VALUES = 100;

/** Adds the numbers and emails `to` does not have yet, and removes nothing. */
function withMore(to: SyncedContact, from: SyncedContact): SyncedContact {
  const add = (list: string[], more: string[], keyOf: (value: string) => string) => {
    const known = new Set(list.map(keyOf));
    const extra = more.filter((value) => !known.has(keyOf(value))).slice(0, Math.max(0, MAX_CONTACT_VALUES - list.length));
    return extra.length ? [...list, ...extra] : list;
  };
  const phones = add(to.phones, from.phones, (phone) => phoneKey(phone) || phone);
  const emails = add(to.emails, from.emails, (email) => email.toLowerCase());
  return phones === to.phones && emails === to.emails ? to : { ...to, phones, emails };
}

/**
 * The plan for contacts from a file. A file has no ids of this phone, so a saved contact is the
 * same person when the name matches and so does a number or an email. Updates only add to it.
 */
export function planFileImport(
  existing: readonly SyncedContact[],
  incoming: readonly SyncedContact[],
): StagingPlan {
  interface Person { saved: SyncedContact | null; contact: SyncedContact; inFile: boolean }
  const known = new Map<string, Person>();
  const people: Person[] = [];
  const keysOf = (contact: SyncedContact) => {
    const values = [...contact.phones.map((phone) => phoneKey(phone) || phone), ...contact.emails.map((email) => email.toLowerCase())];
    const name = contact.fullName.trim().toLowerCase();
    return (values.length ? values : ['']).map((value) => JSON.stringify([name, value]));
  };
  const remember = (person: Person) => {
    for (const key of keysOf(person.contact)) if (!known.has(key)) known.set(key, person);
  };

  for (const contact of existing) {
    const person = { saved: contact, contact, inFile: false };
    people.push(person);
    remember(person);
  }
  for (const contact of incoming) {
    const key = keysOf(contact).find((k) => known.has(k));
    const person = key === undefined ? { saved: null, contact, inFile: true } : known.get(key)!;
    if (key === undefined) people.push(person);
    person.contact = withMore(person.contact, contact);
    person.inFile = true;
    remember(person);
  }

  const candidates = people.filter((person) => person.inFile).map(({ saved, contact }): ContactCandidate => {
    if (!saved) return { contact, status: 'new' };
    if (contact === saved) return { contact, status: 'identical', matchingExistingId: saved.id };
    const changes: string[] = [];
    if (contact.phones !== saved.phones) changes.push('phones');
    if (contact.emails !== saved.emails) changes.push('emails');
    return { contact, status: 'update', matchingExistingId: saved.id, changes };
  });
  const count = (status: ContactCandidateStatus) => candidates.filter((candidate) => candidate.status === status).length;
  return { candidates, newCount: count('new'), updateCount: count('update'), identicalCount: count('identical'), conflictCount: 0 };
}

/**
 * Applies the selected rows of a plan. New rows are appended, updates replace only their
 * matching record, and conflicts and identical rows change nothing. Contacts that weren't
 * selected, or are no longer on the device, are kept.
 */
export function mergeSelectedContacts(
  existing: readonly SyncedContact[],
  selectedCandidates: readonly ContactCandidate[],
): {
  merged: SyncedContact[];
  addedCount: number;
  updatedCount: number;
  skippedConflictCount: number;
} {
  const map = new Map<string, SyncedContact>();
  for (const c of existing) {
    map.set(c.id, c);
  }

  let addedCount = 0;
  let updatedCount = 0;
  let skippedConflictCount = 0;

  for (const cand of selectedCandidates) {
    if (cand.status === 'conflict') {
      // A conflict never overwrites the existing contact
      skippedConflictCount++;
      continue;
    }

    if (cand.status === 'new') {
      map.set(cand.contact.id, cand.contact);
      addedCount++;
    } else if (cand.status === 'update') {
      const targetId = cand.matchingExistingId ?? cand.contact.id;
      const prev = map.get(targetId);
      if (prev) {
        map.set(targetId, {
          ...cand.contact,
          id: targetId,
        });
        updatedCount++;
      }
    } else if (cand.status === 'identical') {
      // Kept as-is
    }
  }

  return { merged: sortedByName([...map.values()]), addedCount, updatedCount, skippedConflictCount };
}

/** One collator for the whole list: localeCompare sets one up for every pair, seconds on the phone with thousands of names. */
export function sortedByName(contacts: readonly SyncedContact[]): SyncedContact[] {
  const { compare } = new Intl.Collator();
  return [...contacts].sort((a, b) => compare(a.fullName, b.fullName));
}

export function filterContacts(
  contacts: readonly SyncedContact[],
  query: string,
): SyncedContact[] {
  const q = query.trim().toLocaleLowerCase();
  if (!q) return [...contacts];
  return contacts.filter((c) =>
    `${c.fullName} ${c.phones.join(' ')} ${c.emails.join(' ')}`.toLocaleLowerCase().includes(q),
  );
}

export const CACHED_CONTACTS_DISPLAY_LIMIT = 20;

export interface CachedContactsViewSummary {
  totalCachedCount: number;
  totalMatchedCount: number;
  displayedCount: number;
  isSearching: boolean;
  emptySearch: boolean;
  truncated: boolean;
  noticeText: string | null;
}

/** Counts for the cached-contacts list: all cached, matching the search, and shown on this page. */
export function summarizeCachedContactsView(
  totalCached: number,
  totalMatched: number,
  displayed: number,
  rawQuery: string,
  limit: number = CACHED_CONTACTS_DISPLAY_LIMIT,
): CachedContactsViewSummary {
  const isSearching = rawQuery.trim().length > 0;
  const emptySearch = isSearching && totalMatched === 0;
  const truncated = totalMatched > limit;

  let noticeText: string | null = null;
  if (emptySearch) {
    noticeText = 'No contacts match your search.';
  } else if (truncated) {
    if (isSearching) {
      noticeText = `Showing ${displayed} of ${totalMatched} matches. Refine search to find others.`;
    } else {
      noticeText = `Showing first ${displayed} of ${totalCached} cached contacts. Refine search to find others.`;
    }
  }

  return {
    totalCachedCount: totalCached,
    totalMatchedCount: totalMatched,
    displayedCount: displayed,
    isSearching,
    emptySearch,
    truncated,
    noticeText,
  };
}

/** True if the plan changed between preview and apply, compared row by row rather than by totals. */
export function hasPlanDrifted(
  stagedPlan: StagingPlan,
  freshPlan: StagingPlan,
): boolean {
  if (stagedPlan.candidates.length !== freshPlan.candidates.length) return true;
  if (
    stagedPlan.newCount !== freshPlan.newCount ||
    stagedPlan.updateCount !== freshPlan.updateCount ||
    stagedPlan.identicalCount !== freshPlan.identicalCount ||
    stagedPlan.conflictCount !== freshPlan.conflictCount
  ) {
    return true;
  }

  const freshMap = new Map<string, ContactCandidate>();
  for (const c of freshPlan.candidates) {
    freshMap.set(c.contact.id, c);
  }

  for (const s of stagedPlan.candidates) {
    const f = freshMap.get(s.contact.id);
    if (!f) return true;
    if (s.status !== f.status) return true;
    if (s.matchingExistingId !== f.matchingExistingId) return true;
    if ((s.conflictReason ?? '') !== (f.conflictReason ?? '')) return true;

    const sChanges = s.changes ?? [];
    const fChanges = f.changes ?? [];
    if (sChanges.length !== fChanges.length) return true;
    for (let j = 0; j < sChanges.length; j++) {
      if (sChanges[j] !== fChanges[j]) return true;
    }
  }

  return false;
}
