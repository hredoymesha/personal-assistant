import { act, createElement } from 'react';
import { fitInside, ReceiptViewer } from '../src/ui/ReceiptViewer';

const { JSDOM } = jest.requireActual<{ JSDOM: new () => { window: { document: Document } } }>('jsdom');
globalThis.document = new JSDOM().window.document;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { createRoot } = jest.requireActual<{ createRoot: (el: Element) => { render: (page: React.ReactElement) => void; unmount: () => void } }>('react-dom/client');

type Props = { children?: React.ReactNode; style?: unknown; onLayout?: (e: unknown) => void; onLoad?: () => void; onError?: () => void };
let mockPhoto: Props = {};
let mockLayout: Props['onLayout'];
let mockStyles: unknown[] = [];
const mockGetSize = jest.fn();
jest.mock('react-native', () => ({
  Image: Object.assign((props: Props) => { mockPhoto = props; return null; }, { getSize: (...args: unknown[]) => mockGetSize(...args) }),
  Modal: ({ children }: Props) => children,
  Pressable: () => null,
  StyleSheet: { create: (s: unknown) => s },
  View: ({ children, style, onLayout }: Props) => { if (onLayout) mockLayout = onLayout; mockStyles.push(...[style].flat()); return children ?? null; },
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('../src/services/files', () => ({ exportBinaryFile: jest.fn() }));
jest.mock('../src/ui/notify', () => ({ notify: jest.fn() }));
jest.mock('../src/ui/Text', () => ({ Text: () => null }));
jest.mock('../src/ui/theme', () => ({ type: {} }));

/** Draws the viewer, runs the steps and returns the size of the white behind the picture. */
async function paperFor(mimeType: string, after: () => void = () => mockPhoto.onLoad?.()) {
  const root = createRoot(document.createElement('div'));
  const receipt = { id: 'r1', recordType: 'expense' as const, recordId: 'e1', fileName: 'a', mimeType, sizeBytes: 3, dataBase64: 'AQID', createdAt: '2026-12-28T00:00:00.000Z' };
  await act(async () => root.render(createElement(ReceiptViewer, { receipt, onClose: () => {} })));
  await act(async () => mockLayout!({ nativeEvent: { layout: { x: 0, y: 0, width: 380, height: 760 } } }));
  mockStyles = [];
  await act(async () => after());
  await act(async () => root.unmount());
  const at = mockStyles.findIndex((s) => (s as { backgroundColor?: string } | undefined)?.backgroundColor === '#FFFFFF');
  return at < 0 ? null : mockStyles[at + 1];
}

beforeEach(() => { mockPhoto = {}; mockGetSize.mockReset().mockImplementation((_uri, done) => done(700, 900)); });

describe('white behind a see-through receipt', () => {
  it.each(['image/png', 'image/gif', 'image/webp'])('is as big as the picture for %s', async (type) => {
    expect(await paperFor(type)).toEqual({ width: 380, height: 488 });
    expect(mockGetSize).toHaveBeenCalledWith(`data:${type};base64,AQID`, expect.any(Function), expect.any(Function));
  });

  it('is not there for a JPEG, before the picture or without its size', async () => {
    expect(await paperFor('image/jpeg')).toBeNull();
    expect(mockGetSize).not.toHaveBeenCalled();
    expect(await paperFor('image/png', () => {})).toBeNull();
    mockGetSize.mockImplementation((_uri, _done, failed) => failed(new Error('no size')));
    expect(await paperFor('image/png')).toBeNull();
  });

  it('never sticks out', () => {
    expect(fitInside({ width: 1400, height: 500 }, { width: 380, height: 760 })).toEqual({ width: 380, height: 135 });
    expect(fitInside({ width: 400, height: 1800 }, { width: 380, height: 760 })).toEqual({ width: 168, height: 760 });
    expect(fitInside({ width: 60, height: 80 }, { width: 380, height: 760 })).toEqual({ width: 380, height: 506 });
  });
});
