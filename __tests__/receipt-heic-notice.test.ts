import { act, createElement } from 'react';
import { Platform } from 'react-native';
import { AttachButtons } from '../src/ui/ReceiptAttachments';

const { JSDOM } = jest.requireActual<{ JSDOM: new () => { window: { document: Document } } }>('jsdom');
globalThis.document = new JSDOM().window.document;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { createRoot } = jest.requireActual<{ createRoot: (el: Element) => { render: (page: React.ReactElement) => void; unmount: () => void } }>('react-dom/client');

const mockButtons = new Map<string, () => void>();
const mockSave = jest.fn();
const mockPick = jest.fn();
const mockConverted = jest.fn();
const mockNotify = jest.fn();
jest.mock('react-native', () => ({ Platform: { OS: 'web' }, View: 'div', useWindowDimensions: () => ({ width: 400, fontScale: 1 }) }));
jest.mock('../src/ui/components', () => ({
  Button: ({ label, onPress }: { label: string; onPress: () => void }) => { mockButtons.set(label, onPress); return null; },
  ConfirmButton: () => null,
}));
jest.mock('../src/ui/Text', () => ({ Text: 'span' }));
jest.mock('../src/ui/theme', () => ({ type: {}, useTheme: () => ({ c: {} }) }));
jest.mock('../src/ui/ReceiptViewer', () => ({}));
jest.mock('../src/ui/notify', () => ({ notify: (...args: unknown[]) => mockNotify(...args) }));
jest.mock('../src/state/AppProvider', () => ({ useApp: () => ({ data: { receiptAttachments: [] }, addReceipt: mockSave }) }));
jest.mock('../src/services/files', () => ({ pickReceiptFile: () => mockPick() }));
jest.mock('../src/services/receiptCamera', () => ({ takeReceiptPhoto: jest.fn() }));
jest.mock('../src/services/convertPicture', () => ({ convertPicture: () => mockConverted() }));

const bytes = (start: string) => Uint8Array.from([...start.padEnd(400, ' ')], (c) => c.charCodeAt(0));
const heic = bytes('\x00\x00\x00\x18ftypheic');

async function attach(name: string, mimeType: string, content: Uint8Array) {
  mockPick.mockResolvedValue({ name, mimeType, bytes: content });
  const root = createRoot(document.createElement('div'));
  await act(async () => root.render(createElement(AttachButtons, { recordType: 'expense', recordId: 'e1' })));
  await act(async () => mockButtons.get('Attach receipt')!());
  await act(async () => root.unmount());
}

beforeEach(() => {
  Platform.OS = 'web';
  mockSave.mockReset().mockResolvedValue(null);
  mockConverted.mockReset().mockRejectedValue(new Error('cannot decode'));
  mockNotify.mockReset();
});

describe('attaching a HEIC photo in a browser', () => {
  it.each([['photo.heic', ''], ['photo.jpg', 'image/jpeg'], ['photo.heif', 'image/heif']])('keeps %s and says it cannot be shown', async (name, type) => {
    await attach(name, type, heic);
    expect(mockSave).toHaveBeenCalledWith(expect.objectContaining({ fileName: name, mimeType: 'image/heic', sizeBytes: 400 }), "Receipt attached. This browser can't show HEIC photos. The phone app can.");
    expect(mockNotify).not.toHaveBeenCalled();
  });

  it('says nothing where the browser can read it', async () => {
    mockConverted.mockResolvedValue(bytes('\xff\xd8'));
    await attach('photo.heic', 'image/heic', heic);
    expect(mockSave).toHaveBeenCalledWith(expect.objectContaining({ fileName: 'photo.jpg', mimeType: 'image/jpeg' }), undefined);
  });

  it('shows only the error when it could not be saved', async () => {
    mockSave.mockResolvedValue('Storage is full');
    await attach('photo.heic', 'image/heic', heic);
    expect(mockNotify.mock.calls).toEqual([['Receipt not attached', 'Storage is full']]);
  });

  it('says nothing about other files, or on the phone', async () => {
    for (const [name, type, start] of [['a.jpg', 'image/jpeg', '\xff\xd8'], ['a.gif', 'image/gif', 'GIF89a'], ['a.webp', 'image/webp', 'RIFF\x10\x00\x00\x00WEBPVP8 '], ['bill.pdf', 'application/pdf', '%PDF-1.7']]) await attach(name, type, bytes(start));
    Platform.OS = 'android';
    await attach('photo.heic', 'image/heic', heic);
    expect(mockSave.mock.calls.map(([, message]) => message)).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });
});
