import { cleanPhone, MAX_CONTACT_VALUES, uniquePhones } from './contacts';
import { newId } from './ids';
import type { SyncedContact } from './types';

const READ = new Set(['BEGIN', 'END', 'FN', 'N', 'ORG', 'TEL', 'EMAIL', 'KIND', 'X-ADDRESSBOOKSERVER-KIND']);
// Same limits as validateSyncedContact
const MAX_NAME = 200;
const MAX_PHONE = 200;
const MAX_EMAIL = 320;

interface Property {
  name: string;
  value: string;
}

/** Everything before the value: `item1.TEL;TYPE="voice,home":` */
const HEAD = /^(?:[\w-]+\.)?([\w-]+)((?:;(?:"[^"]*"|[^":])*)?):/;

function* physicalLines(text: string): Generator<string> {
  for (let start = 0; start < text.length;) {
    let end = text.indexOf('\n', start);
    if (end < 0) end = text.length;
    yield text.slice(start, text[end - 1] === '\r' ? end - 1 : end);
    start = end + 1;
  }
}

function decodeQuotedPrintable(value: string): string {
  try {
    return decodeURIComponent(value.replace(/%/g, '%25').replace(/=([0-9A-F]{2})/gi, '%$1'));
  } catch {
    // Old phones also wrote Latin-1
    return value.replace(/=([0-9A-F]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  }
}

/** Joins folded lines and gives only the properties the app keeps, so photos cost no memory. */
function* properties(text: string): Generator<Property> {
  let line: string | null = null;
  let quoted = false;
  let softBreak = false;

  const finish = (): Property | null => {
    const head = line === null ? null : HEAD.exec(line);
    if (line === null || !head) return null;
    const value = line.slice(head[0].length);
    return { name: head[1].toUpperCase(), value: quoted ? decodeQuotedPrintable(value) : value };
  };

  for (const raw of physicalLines(text)) {
    if (softBreak) {
      if (line !== null) line = line.slice(0, -1) + raw;
      softBreak = raw.endsWith('=');
      continue;
    }
    if (raw.startsWith(' ') || raw.startsWith('\t')) {
      if (line !== null) line += raw.slice(1);
      continue;
    }
    const property = finish();
    if (property) yield property;
    const name = /^(?:[\w-]+\.)?([\w-]+)[;:]/.exec(raw)?.[1].toUpperCase();
    quoted = /^[^:]*QUOTED-PRINTABLE/i.test(raw);
    softBreak = quoted && raw.endsWith('=');
    line = name && READ.has(name) ? raw : null;
  }
  const property = finish();
  if (property) yield property;
}

const unescape = (value: string) => value.replace(/\\([\\,;:nN])/g, (_, c: string) => (c === 'n' || c === 'N' ? ' ' : c));
const tidy = (value: string) => value.replace(/\s+/g, ' ').trim();

/** Splits on the semicolons that are not escaped. */
function parts(value: string): string[] {
  const out = [''];
  for (const token of value.match(/\\.|[^\\;]+|;/g) ?? []) {
    if (token === ';') out.push('');
    else out[out.length - 1] += token;
  }
  return out.map((part) => tidy(unescape(part)));
}

/** `Family;Given;Additional;Prefix;Suffix` */
function nameFromParts(value: string): string {
  const [family = '', given = '', additional = '', prefix = '', suffix = ''] = parts(value);
  return [prefix, given, additional, family, suffix].filter(Boolean).join(' ');
}

/**
 * Reads a .vcf file (vCard 2.1, 3.0 and 4.0). Throws when it is not one or when its end is missing,
 * because the last number could then be cut short.
 */
export function parseVcards(text: string, syncedAt: string): SyncedContact[] {
  const contacts: SyncedContact[] = [];
  let depth = 0;
  let seen = false;
  let card = { full: '', name: '', company: '', phones: [] as string[], emails: [] as string[], group: false };

  for (const { name, value } of properties(text)) {
    if (name === 'BEGIN' && /^\s*VCARD\s*$/i.test(value)) {
      seen = true;
      depth++;
      if (depth === 1) card = { full: '', name: '', company: '', phones: [], emails: [], group: false };
      continue;
    }
    if (name === 'END' && /^\s*VCARD\s*$/i.test(value)) {
      if (depth !== 1) {
        depth = Math.max(0, depth - 1);
        continue;
      }
      depth = 0;
      const fullName = (card.full || card.name || card.company).slice(0, MAX_NAME).trim();
      if (card.group || (!fullName && !card.phones.length && !card.emails.length)) continue;
      contacts.push({
        id: newId('contact'),
        fullName,
        phones: uniquePhones(card.phones).slice(0, MAX_CONTACT_VALUES),
        emails: card.emails.slice(0, MAX_CONTACT_VALUES),
        photoUri: null,
        syncedAt,
      });
      continue;
    }
    // A card can hold another one, for example an assistant's
    if (depth !== 1) continue;
    if (name === 'FN') card.full ||= tidy(unescape(value));
    else if (name === 'N') card.name ||= nameFromParts(value);
    else if (name === 'ORG') card.company ||= parts(value).filter(Boolean).join(', ');
    else if (name === 'TEL') {
      // iPhones put invisible direction marks around numbers
      const phone = cleanPhone(tidy(unescape(value).replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')).replace(/^tel:/i, ''));
      if (phone && phone.length <= MAX_PHONE) card.phones.push(phone);
    } else if (name === 'EMAIL') {
      const email = tidy(unescape(value)).replace(/^mailto:/i, '');
      if (email && email.length <= MAX_EMAIL && !card.emails.some((e) => e.toLowerCase() === email.toLowerCase())) card.emails.push(email);
    } else card.group ||= /^\s*group\s*$/i.test(value);
  }

  if (!seen) throw new Error('This is not a contacts file (.vcf).');
  if (depth > 0) throw new Error('This contacts file is cut off. Export it again.');
  return contacts;
}

/** Some programs fold a line in the middle of a letter, so such a file is joined before it is decoded. */
export function decodeVcardBytes(bytes: Uint8Array): string {
  const text = new TextDecoder().decode(bytes);
  if (!text.includes('\ufffd')) return text;
  const joined = new Uint8Array(bytes.length);
  let length = 0;
  for (let i = 0; i < bytes.length; i++) {
    const next = bytes[i] === 13 && bytes[i + 1] === 10 ? i + 2 : bytes[i] === 10 ? i + 1 : 0;
    if (next && (bytes[next] === 32 || bytes[next] === 9)) i = next;
    else joined[length++] = bytes[i];
  }
  return new TextDecoder().decode(joined.subarray(0, length));
}
