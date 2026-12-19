import { readFileSync } from 'fs';
import { join } from 'path';
import { normalizeWhatsAppNumber, whatsAppNumberProblem } from '../src/domain/debts';
import { findSameNamedMember } from '../src/domain/mess';
import { parseCommand } from '../src/domain/parser/parse';
import type { MessMember } from '../src/domain/types';

const source = (file: string) => readFileSync(join(__dirname, '..', file), 'utf8');

describe('Quick command with no action word', () => {
  it('names the words it looks for instead of saying "action word"', () => {
    const r = parseCommand('meeting at 10.30', '2026-12-11');
    if (!r.ok) throw new Error('parse failed');
    expect(r.draft.questions.kind).toContain('"spent", "task" or "remind"');
    expect(r.draft.questions.kind).not.toContain('action word');
  });
});

describe('WhatsApp number check in the debt reminder', () => {
  it.each(['01711000001', '+880 1711-000001', '(+880) 1711 000001', '০১৭১১০০০০০১', '001-555-123-4567'])('accepts %s', (phone) => {
    expect(whatsAppNumberProblem(phone)).toBeNull();
  });

  it('says why a number cannot be used', () => {
    expect(whatsAppNumberProblem('12ab')).toMatch(/digits only/);
    expect(whatsAppNumberProblem('017-11ab0001')).toMatch(/digits only/);
    expect(whatsAppNumberProblem('12345')).toMatch(/too short/);
    expect(whatsAppNumberProblem('1234567890123456')).toMatch(/too long/);
  });

  it('reads Bangla digits the same as English ones', () => {
    expect(normalizeWhatsAppNumber('০১৭১১০০০০০১')).toBe('8801711000001');
  });
});

describe('Mess member names', () => {
  const members: MessMember[] = [
    { id: 'self', groupId: 'g1', name: 'Me', contactId: null, isSelf: true },
    { id: 'm1', groupId: 'g1', name: 'Karim', contactId: null, isSelf: false },
    { id: 'm2', groupId: 'g2', name: 'Rahim', contactId: null, isSelf: false },
  ];

  it('finds the same name whatever the case or spacing', () => {
    expect(findSameNamedMember(members, 'g1', 'karim')?.id).toBe('m1');
    expect(findSameNamedMember(members, 'g1', '  KARIM ')?.id).toBe('m1');
  });

  it('lets different names and other groups through', () => {
    expect(findSameNamedMember(members, 'g1', 'Karim Uddin')).toBeUndefined();
    expect(findSameNamedMember(members, 'g1', 'Rahim')).toBeUndefined();
  });

  it('is checked when a member is added', () => {
    expect(source('src/state/AppProvider.tsx')).toContain('is already in this group.');
  });
});

describe('Screen reader names on list buttons', () => {
  it('passes the item name through ConfirmButton, armed or not', () => {
    expect(source('src/ui/components.tsx')).toContain('armed ? `${confirmLabel}: ${accessibilityLabel}` : accessibilityLabel');
  });

  it.each([
    ['src/app/money.tsx', ['Edit expense', 'Delete expense', 'Edit goal', 'Delete goal', 'Delete debt with']],
    ['src/app/cycle.tsx', ['Edit bill', 'Delete bill', 'Delete income', 'Delete group ${g.name}', 'Undo payment of']],
    ['src/ui/Mess.tsx', ['Delete meals of', 'Delete mess expense', 'from this group`', 'Delete empty group ${group.name}']],
    ['src/ui/Wallets.tsx', ['`Edit ${movement.text}', '`Delete ${movement.text}', 'Delete wallet ${wallet.name}']],
    ['src/ui/DailyExpenseSheet.tsx', ['Edit entry', 'Delete entry', 'Remove column']],
    ['src/ui/ReceiptAttachments.tsx', ['Remove receipt']],
    ['src/app/settings.tsx', ['`Restore ${trashTitle(item)}', 'forever`']],
  ])('%s', (file, labels) => {
    const text = source(file);
    for (const label of labels) expect(text).toContain(label);
  });
});

describe('Android permissions', () => {
  const android = JSON.parse(source('app.json')).expo.android;

  it('does not ask to change contacts or draw over other apps', () => {
    expect(android.permissions).not.toContain('android.permission.WRITE_CONTACTS');
    expect(android.blockedPermissions).toEqual(expect.arrayContaining([
      'android.permission.WRITE_CONTACTS',
      'android.permission.SYSTEM_ALERT_WINDOW',
    ]));
  });

  it('keeps the permissions the app uses', () => {
    expect(android.permissions).toEqual(expect.arrayContaining([
      'android.permission.READ_CONTACTS',
      'android.permission.ACCESS_FINE_LOCATION',
      'android.permission.SCHEDULE_EXACT_ALARM',
    ]));
  });
});
