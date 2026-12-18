import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MAX_PLAINTEXT_CHARS } from '../src/crypto/backup';
import { createTrashRecord } from '../src/domain/trash';
import { emptyData, type AppData, type ReceiptAttachment } from '../src/domain/types';
import { backupRoom, makeBackupPlaintext } from '../src/storage/backup';

function receipt(id: string, recordId: string, chars = 4): ReceiptAttachment {
  return { id, recordType: 'expense', recordId, fileName: `${id}.jpg`, mimeType: 'image/jpeg', sizeBytes: (chars / 4) * 3, dataBase64: 'A'.repeat(chars), createdAt: '2026-12-18T00:00:00.000Z' };
}

const withReceipt = (chars: number): AppData => ({ ...emptyData(), expenses: [{ id: 'e1' }], receiptAttachments: [receipt('r1', 'e1', chars)] } as never);

describe('What goes into a backup', () => {
  it('leaves out receipts whose record is only in Trash, and keeps the rest', () => {
    const d = { ...emptyData(), expenses: [{ id: 'e1' }], trash: [createTrashRecord('expense', { id: 'e2' }, 'e2', 'Food')] } as never as AppData;
    d.receiptAttachments = [receipt('live', 'e1'), receipt('trashed', 'e2')];
    const doc = JSON.parse(makeBackupPlaintext(d)) as AppData;
    expect(doc.receiptAttachments.map((r) => r.id)).toEqual(['live']);
    expect(doc.trash).toEqual([]);
  });

  it('writes the plain-text file without spaces, so it uses less of the room', () => {
    const source = readFileSync(join(process.cwd(), 'src/app/settings.tsx'), 'utf8');
    expect(source).toContain('const text = makeBackupPlaintext(data);');
    expect(makeBackupPlaintext(emptyData())).not.toContain('\n');
  });
});

describe('Backup room shown in Settings', () => {
  it('is fine when small', () => {
    expect(backupRoom(emptyData())).toMatchObject({ state: 'ok', limit: MAX_PLAINTEXT_CHARS });
  });

  it('warns from 80% and says too large past the limit', () => {
    expect(backupRoom(withReceipt(MAX_PLAINTEXT_CHARS * 0.8)).state).toBe('nearly_full');
    expect(backupRoom(withReceipt(MAX_PLAINTEXT_CHARS * 0.78)).state).toBe('ok');
    expect(backupRoom(withReceipt(MAX_PLAINTEXT_CHARS)).state).toBe('too_large');
  });

  it('counts the same text a backup is made from', () => {
    const d = withReceipt(400);
    expect(backupRoom(d).used).toBe(makeBackupPlaintext(d).length);
  });
});
