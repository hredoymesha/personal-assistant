import { sampleData } from '../src/domain/sample';
import { isPasteTooLong, makeBackupPlaintext, MAX_PASTE_CHARS, PASTE_TOO_LONG_MESSAGE } from '../src/storage/backup';

describe('Paste box limit', () => {
  it('accepts text up to the limit and refuses anything longer', () => {
    expect(isPasteTooLong('')).toBe(false);
    expect(isPasteTooLong('x'.repeat(MAX_PASTE_CHARS))).toBe(false);
    expect(isPasteTooLong('x'.repeat(MAX_PASTE_CHARS + 1))).toBe(true);
  });

  it('still fits an ordinary backup without photos, even after encryption grows it', () => {
    const data = sampleData('2026-12-10');
    const plain = makeBackupPlaintext({ ...data, receiptAttachments: [] });
    // Base64 adds a third, the JSON envelope a little more.
    expect(Math.ceil(plain.length * 1.4)).toBeLessThan(MAX_PASTE_CHARS);
  });

  it('points to Restore from file', () => {
    expect(PASTE_TOO_LONG_MESSAGE).toContain('Restore from file');
  });
});
