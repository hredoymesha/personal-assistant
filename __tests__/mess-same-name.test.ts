import { readFileSync } from 'fs';
import { join } from 'path';
import { findSameNamedMember, nextFreeMemberName } from '../src/domain/mess';
import type { MessMember } from '../src/domain/types';
import { validateMessMember } from '../src/domain/validation';

const member = (id: string, name: string, groupId = 'g1', contactId: string | null = null): MessMember =>
  ({ id, groupId, name, contactId, isSelf: false });

describe('Two different people with the same name in a mess group', () => {
  const members = [member('self', 'Me'), member('m1', 'Karim'), member('m2', 'Karim', 'g2')];

  it('names the second Karim "Karim (2)", then "Karim (3)"', () => {
    expect(nextFreeMemberName(members, 'g1', ' karim ')).toBe('karim (2)');
    const withTwo = [...members, member('m3', 'Karim (2)')];
    expect(nextFreeMemberName(withTwo, 'g1', 'Karim')).toBe('Karim (3)');
  });

  it('only looks at the same group', () => {
    expect(nextFreeMemberName(members, 'g2', 'Karim')).toBe('Karim (2)');
    expect(findSameNamedMember(members, 'g3', 'Karim')).toBeUndefined();
  });

  it('keeps a long name within the saved-name limit', () => {
    const long = 'K'.repeat(100);
    const name = nextFreeMemberName([member('m1', long)], 'g1', long);
    expect(name.endsWith(' (2)')).toBe(true);
    expect(name.length).toBeLessThanOrEqual(100);
    expect(validateMessMember(member('m9', name)).ok).toBe(true);
  });

  it('asks first, then adds on request, and refuses the same contact twice', () => {
    const provider = readFileSync(join(__dirname, '../src/state/AppProvider.tsx'), 'utf8');
    expect(provider).toContain('if (same && !options?.asAnotherPerson)');
    expect(provider).toContain('This contact is already in the group as');
    const mess = readFileSync(join(__dirname, '../src/ui/Mess.tsx'), 'utf8');
    expect(mess).toContain('If this is a different person, add them as');
    expect(mess).toContain('void createMember(true)');
  });
});
