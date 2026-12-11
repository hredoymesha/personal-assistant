import { sampleData } from '../src/domain/sample';
import { emptyData } from '../src/domain/types';
import { makeBackupPlaintext, NOT_A_BACKUP_MESSAGE, parsePlainBackup } from '../src/storage/backup';
import { parseData } from '../src/storage/repository';

describe('Pasting or opening a plain JSON backup', () => {
  it.each([
    '{"not":"a backup"}',
    '{}',
    '{"name":"my-app","version":"1.0.0","dependencies":{}}',
  ])('refuses JSON that is not a Personal Assistant backup: %s', (text) => {
    expect(parsePlainBackup(text)).toEqual({ ok: false, error: NOT_A_BACKUP_MESSAGE });
  });

  it('still reads a real backup, empty or full', () => {
    const full = sampleData('2026-12-11');
    const read = parsePlainBackup(makeBackupPlaintext(full));
    expect(read.ok && read.data.tasks.length).toBe(full.tasks.length);
    expect(parsePlainBackup(makeBackupPlaintext(emptyData())).ok).toBe(true);
  });

  it('still reads the oldest backups, which have no schema version', () => {
    const read = parsePlainBackup('{"tasks":[],"expenses":[]}');
    expect(read.ok).toBe(true);
  });

  it('reports broken JSON the same way as before', () => {
    expect(parsePlainBackup('{"tasks": [')).toEqual(parseData('{"tasks": ['));
  });
});
