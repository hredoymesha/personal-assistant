import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const mockExport = jest.fn();
jest.mock('../src/services/files', () => ({ exportBinaryFile: (...args: unknown[]) => mockExport(...args) }));
jest.mock('react-native', () => ({ Image: 'Image', Modal: 'Modal', Pressable: 'Pressable', StyleSheet: { create: (s: unknown) => s }, View: 'View' }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('expo-status-bar', () => ({ StatusBar: 'StatusBar' }));
jest.mock('../src/ui/notify', () => ({ notify: jest.fn() }));
jest.mock('../src/ui/Text', () => ({ Text: 'Text' }));
jest.mock('../src/ui/theme', () => ({ type: {} }));

// eslint-disable-next-line import/first
import { isPhotoReceipt, shareReceipt } from '../src/ui/ReceiptViewer';

const receipt = {
  id: 'receipt-1',
  recordType: 'expense' as const,
  recordId: 'expense-1',
  fileName: 'lunch.pdf',
  mimeType: 'application/pdf',
  sizeBytes: 3,
  dataBase64: 'AQID',
  createdAt: '2026-12-14T00:00:00.000Z',
};

beforeEach(() => mockExport.mockReset().mockResolvedValue(undefined));

describe('Opening a receipt', () => {
  it('shows photos inside the app and hands other files to the phone', () => {
    expect(isPhotoReceipt({ mimeType: 'image/jpeg' })).toBe(true);
    expect(isPhotoReceipt({ mimeType: 'image/png' })).toBe(true);
    expect(isPhotoReceipt({ mimeType: 'application/pdf' })).toBe(false);
  });

  it('shares the stored bytes under the original name and type', async () => {
    await shareReceipt(receipt);
    expect(mockExport).toHaveBeenCalledWith('lunch.pdf', new Uint8Array([1, 2, 3]), 'application/pdf');
  });

  it('refuses a missing or damaged file instead of sharing an empty one', async () => {
    await expect(shareReceipt({ ...receipt, dataBase64: '' })).rejects.toThrow('missing or damaged');
    await expect(shareReceipt({ ...receipt, dataBase64: '@@not base64@@' })).rejects.toThrow('missing or damaged');
    expect(mockExport).not.toHaveBeenCalled();
  });

  it('gives each receipt a named View or Share button for screen readers', () => {
    const source = readFileSync(join(process.cwd(), 'src/ui/ReceiptAttachments.tsx'), 'utf8');
    expect(source).toContain("accessibilityLabel={`${isPhotoReceipt(receipt) ? 'View' : 'Share'} receipt ${receipt.fileName}`}");
    const viewer = readFileSync(join(process.cwd(), 'src/ui/ReceiptViewer.tsx'), 'utf8');
    expect(viewer).toContain('accessibilityLabel="Close receipt"');
    expect(viewer).toContain('onRequestClose={onClose}');
    expect(viewer).toContain('<StatusBar style="light" />');
  });

  it('shows the whole file name, and no explanation under every record', () => {
    const source = readFileSync(join(process.cwd(), 'src/ui/ReceiptAttachments.tsx'), 'utf8');
    const nameLine = source.split('\n').find((line) => line.includes('Receipt: {receipt.fileName}'));
    expect(nameLine).toContain('KB</Text>');
    expect(nameLine).not.toContain('numberOfLines');
    expect(source).not.toContain('Big photos are made smaller');
  });
});
