import { sampleData } from '../src/domain/sample';
import { emptyData } from '../src/domain/types';
import { isBinaryText, makeBackupPlaintext, NOT_A_BACKUP_MESSAGE, parsePlainBackup } from '../src/storage/backup';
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

describe('a picked file that is not text', () => {
  it.each([
    ['PNG', '\uFFFDPNG\r\n\u001a\n\u0000\u0000\u0000\rIHDR'],
    ['JPEG', '\uFFFD\uFFFD\uFFFD\uFFFD\u0000\u0010JFIF\u0000'],
    ['Excel or Word', 'PK\u0003\u0004\u0014\u0000'],
  ])('%s is noticed', (_name, text) => expect(isBinaryText(text)).toBe(true));

  it.each([
    ['an expenses CSV in Bangla', 'date,amount,note\r\n2026-12-22,50,"চা ☕\tবিকেলে"\r\n'],
    ['a CSV saved in an old Windows encoding', 'date,amount,note\n2026-12-22,50,caf\uFFFD\n'],
    ['a backup', '{"tasks":[]}'],
    ['a CSV with a byte order mark', '\uFEFFdate,amount\n2026-12-22,5'],
    ['nothing', ''],
  ])('%s is left alone', (_name, text) => expect(isBinaryText(text)).toBe(false));
});

it.each(['', 'date,amount\n2026-12-22,5', '\uFFFDPNG\r\n\u001a\u0000', '[{"tasks":[]}]'])('%j is not a plain backup', (text) => {
  expect(parsePlainBackup(text)).toEqual({ ok: false, error: NOT_A_BACKUP_MESSAGE });
});
