import { mergeSelectedContacts, planContactImport, planFileImport } from '../src/domain/contacts';
import type { SyncedContact } from '../src/domain/types';
import { validateSyncedContact } from '../src/domain/validation';
import { decodeVcardBytes, parseVcards } from '../src/domain/vcard';

const NOW = '2026-12-23T10:00:00.000Z';
const read = (...lines: string[]) => parseVcards(lines.join('\r\n'), NOW);
const card = (...lines: string[]) => ['BEGIN:VCARD', 'VERSION:3.0', ...lines, 'END:VCARD'];
const short = (contacts: SyncedContact[]) => contacts.map((c) => [c.fullName, c.phones, c.emails]);

describe('reading a .vcf file', () => {
  it('reads a Google Contacts export', () => {
    expect(short(read(
      ...card('FN:Karim Uddin', 'N:Uddin;Karim;;;', 'TEL;TYPE=CELL:+880 1711-234567', 'EMAIL;TYPE=INTERNET;TYPE=HOME:karim@example.com', 'CATEGORIES:myContacts'),
      ...card('FN:রহিমা বেগম', 'N:বেগম;রহিমা;;;', 'item1.TEL:01811-000000', 'item1.X-ABLabel:বাসা'),
    ))).toEqual([
      ['Karim Uddin', ['+880 1711-234567'], ['karim@example.com']],
      ['রহিমা বেগম', ['01811-000000'], []],
    ]);
  });

  it('reads an older Android export with Bangla in quoted-printable over two lines', () => {
    expect(short(read(
      'BEGIN:VCARD',
      'VERSION:2.1',
      'N;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:;=E0=A6=B0=E0=A6=B9=E0=A6=BF=E0=A6=AE;;;',
      'FN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:=E0=A6=B0=E0=A6=B9=E0=A6=BF=',
      '=E0=A6=AE 100%',
      'TEL;CELL;PREF:01711234567',
      'END:VCARD',
    ))).toEqual([['রহিম 100%', ['01711234567'], []]]);
  });

  it('reads an iPhone card: photo skipped, invisible marks and links cleaned', () => {
    expect(short(read(...card(
      'N:Akter;Salma;Jahan;Dr.;',
      'item1.EMAIL;type=INTERNET;type=pref:mailto:Salma@example.com',
      'EMAIL:salma@example.com',
      'TEL;type=CELL;type=VOICE:\u202a+880 1911\u00a0222333\u202c',
      'PHOTO;ENCODING=b;TYPE=JPEG:/9j/4AAQSkZJRgABAQ',
      ' TEL:01999999999',
      ' BEGIN:VCARD',
    )))).toEqual([['Dr. Salma Jahan Akter', ['+880 1911 222333'], ['Salma@example.com']]]);
  });

  it('reads version 4.0 with a colon and semicolons inside quotes', () => {
    expect(short(read('BEGIN:VCARD', 'VERSION:4.0', 'FN:Tania\\, Shop\\; Dhaka', 'TEL;VALUE=uri;TYPE="voice;x:y,home":tel:+880-1711-111111', 'END:VCARD')))
      .toEqual([['Tania, Shop; Dhaka', ['+880-1711-111111'], []]]);
  });

  it('joins folded lines and takes files with plain line feeds or lower case', () => {
    expect(short(parseVcards('begin:vcard\nfn:Abdul\n  Karim\ntel:0171\n 1234567\nend:vcard\n', NOW))).toEqual([['Abdul Karim', ['01711234567'], []]]);
  });

  it('does not take a number out of a note', () => {
    expect(short(read(...card('FN:A', 'NOTE;ENCODING=QUOTED-PRINTABLE:old number=0D=0A=', 'TEL:01700000000', 'NOTE:x\\nTEL:01700000001')))).toEqual([['A', [], []]]);
  });

  it('uses the company when there is no name and leaves out groups and empty cards', () => {
    expect(short(read(
      ...card('N:;;;;', 'ORG:Desh Traders;Sales', 'TEL:09600000000'),
      ...card('FN:Family', 'X-ADDRESSBOOKSERVER-KIND:group'),
      ...card('N:;;;;', 'NOTE:nothing else'),
    ))).toEqual([['Desh Traders, Sales', ['09600000000'], []]]);
  });

  it('lists a repeated number once and ignores a card inside a card', () => {
    expect(short(read(...card('FN:Boss', 'TEL:01711234567', 'AGENT:', 'BEGIN:VCARD', 'FN:Helper', 'TEL:01800000000', 'END:VCARD', 'TEL:+8801711234567'))))
      .toEqual([['Boss', ['01711234567'], []]]);
  });

  it('refuses other files and one that is cut off', () => {
    for (const text of ['', 'Name,Phone\nKarim,01711234567\n', '{"tasks":[]}', 'please read BEGIN:VCARD']) {
      expect(() => parseVcards(text, NOW)).toThrow('This is not a contacts file (.vcf).');
    }
    expect(() => read(...card('FN:A', 'TEL:01711234567'), 'BEGIN:VCARD', 'FN:B', 'TEL:0181')).toThrow('This contacts file is cut off.');
  });

  it('keeps every contact inside the limits of the saved data', () => {
    const contacts = read(...card(`FN:${'ক'.repeat(500)}`, `TEL:${'1'.repeat(500)}`, `EMAIL:${'e'.repeat(500)}`, ...Array.from({ length: 150 }, (_, i) => `TEL:${1000 + i}`)));
    expect(contacts[0].phones).toHaveLength(100);
    expect(contacts.map((c) => validateSyncedContact(c).ok)).toEqual([true]);
  });

  it('reads letters that a line break cut in two', () => {
    const letters = new TextEncoder().encode('রহিম');
    const text = (s: string) => new TextEncoder().encode(s);
    const bytes = Uint8Array.from([...text('BEGIN:VCARD\r\nFN:'), ...letters.slice(0, 4), ...text('\r\n '), ...letters.slice(4), ...text('\r\nEND:VCARD\r\n')]);
    expect(parseVcards(decodeVcardBytes(bytes), NOW)[0].fullName).toBe('রহিম');
  });
});

describe('contacts from a file next to the saved ones', () => {
  const contact = (id: string, fullName: string, phones: string[], emails: string[] = [], photoUri: string | null = null): SyncedContact => ({ id, fullName, phones, emails, photoUri, syncedAt: '2026-11-01T00:00:00.000Z' });
  const bring = (saved: SyncedContact[], file: SyncedContact[]) => {
    const plan = planFileImport(saved, file);
    return { plan, merged: mergeSelectedContacts(saved, plan.candidates).merged };
  };

  it('adds nobody twice when the same file is imported again', () => {
    const lines = [...card('FN:Karim', 'TEL:01711234567'), ...card('FN:Only Mail', 'EMAIL:a@example.com'), ...card('FN:Only Name')];
    const first = bring([], read(...lines));
    expect(first.merged).toHaveLength(3);
    const again = bring(first.merged, read(...lines));
    expect(again.plan).toMatchObject({ newCount: 0, updateCount: 0, identicalCount: 3 });
    expect(again.merged).toEqual(first.merged);
  });

  it('knows a number written another way and keeps the photo, numbers and emails already saved', () => {
    const saved = [contact('7', 'Karim', ['+8801711234567', '01900000000'], ['old@example.com'], 'content://photo/7')];
    const { plan, merged } = bring(saved, [contact('f1', 'karim', ['01711-234567', '01811000000'], ['OLD@example.com'])]);
    expect(plan.candidates).toMatchObject([{ status: 'update', matchingExistingId: '7', changes: ['phones'] }]);
    expect(merged).toEqual([{ ...saved[0], phones: ['+8801711234567', '01900000000', '01811000000'] }]);
  });

  it('adds another person with the same name instead of changing the saved one', () => {
    const saved = [contact('7', 'Karim', ['01711234567'])];
    const { plan, merged } = bring(saved, [contact('f1', 'Karim', ['01999999999']), contact('f2', 'Rahim', ['01711234567'])]);
    expect(plan.newCount).toBe(2);
    expect(merged).toHaveLength(3);
    expect(merged).toContainEqual(saved[0]);
  });

  it('is known to a later Refresh on the phone, also without a number or with it written another way', () => {
    const saved = [contact('f1', 'Karim', ['01711-234567']), contact('f2', 'Only Name', []), contact('f3', 'Only Mail', [], ['A@example.com'])];
    const phone = [contact('1', 'Karim', ['+8801711234567']), contact('2', 'Only Name', []), contact('3', 'Only Mail', [], ['a@example.com'])];
    const plan = planContactImport(saved, phone);
    expect(plan.candidates.map((c) => [c.status, c.matchingExistingId, c.changes])).toEqual([['update', 'f1', ['phones']], ['identical', 'f2', undefined], ['identical', 'f3', undefined]]);
    const { merged } = mergeSelectedContacts(saved, plan.candidates);
    expect(merged).toHaveLength(3);
    expect(planContactImport(merged, phone).identicalCount).toBe(3);
  });

  it('keeps people apart on Refresh when the name is all they share', () => {
    const saved = [contact('f1', 'Karim', []), contact('f2', 'Rahim', [], ['r@example.com']), contact('f3', '', [])];
    expect(planContactImport(saved, [contact('1', 'Karim', ['01711234567']), contact('2', 'Rahim', [], ['other@example.com']), contact('3', '', [])]).newCount).toBe(3);
  });

  it('stays inside the limit of 100 numbers, or the saved data could not be opened again', () => {
    const numbers = (from: number) => Array.from({ length: 80 }, (_, i) => String(from + i));
    const { merged } = bring([contact('7', 'Shop', ['999', ...numbers(1000)])], [contact('f1', 'Shop', ['999', ...numbers(2000)])]);
    expect(merged[0].phones.slice(0, 81)).toEqual(['999', ...numbers(1000)]);
    expect(validateSyncedContact(merged[0]).ok).toBe(true);
  });

  it('leaves a saved contact that lists one number twice as it is', () => {
    const saved = [contact('7', 'Karim', ['01711234567', '+8801711234567'])];
    expect(bring(saved, [contact('f1', 'Karim', ['01711234567'])]).plan.identicalCount).toBe(1);
  });

  it('is quick with thousands of numbers that have no name', () => {
    const many = Array.from({ length: 8000 }, (_, i) => contact(`f${i}`, '', [String(1700000000 + i)]));
    const start = Date.now();
    expect(planFileImport(many, many).identicalCount).toBe(8000);
    expect(Date.now() - start).toBeLessThan(1500);
  });

  it('makes one person of cards for the same one, also when both add to a saved contact', () => {
    const twice = [contact('f1', 'Karim', ['01711234567', '01811000000']), contact('f2', 'Karim', ['+8801711234567'], ['k@example.com'])];
    expect(bring([], twice).merged).toMatchObject([{ phones: ['01711234567', '01811000000'], emails: ['k@example.com'] }]);
    expect(bring([contact('7', 'Karim', ['01711234567'])], twice).merged).toMatchObject([{ id: '7', phones: ['01711234567', '01811000000'], emails: ['k@example.com'] }]);
  });
});
