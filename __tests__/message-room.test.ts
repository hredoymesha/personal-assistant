import { createElement, type ReactElement } from 'react';
import { DOUBLE_TAP_MS, isDoubleTap } from '../src/ui/useSaveLock';
import { Screen, ToastHost } from '../src/ui/components';

const { renderToStaticMarkup } = jest.requireActual<{ renderToStaticMarkup: (page: ReactElement) => string }>('react-dom/server');
let mockToast: { message: string; undo?: () => void } | null = null;
jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual('react-native-web').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../src/state/AppProvider', () => ({
  TOAST_MS: 8000,
  useApp: () => ({ toast: mockToast, dismissToast: () => {}, data: { settings: { theme: 'light' } } }),
}));

const page = (toast: typeof mockToast) => {
  mockToast = toast;
  const footer = createElement('b', null, 'Save and Cancel');
  const screen = createElement(Screen as React.FC<{ title: string; footer: ReactElement }>, { title: 'Tasks', footer });
  return renderToStaticMarkup(createElement(ToastHost as React.FC<React.PropsWithChildren>, null, screen));
};
const roomBelowFooter = (html: string) => Number(/Save and Cancel<\/b><div[^>]*height:(\d+)px/.exec(html)?.[1]);

describe('The Undo message and the buttons near it', () => {
  it('gets its own room below the last button', () => {
    expect(roomBelowFooter(page({ message: 'Task added', undo: () => {} }))).toBeGreaterThan(0);
  });

  it('leaves room for a message without Undo too', () => {
    expect(roomBelowFooter(page({ message: 'Change rejected' }))).toBeGreaterThan(0);
  });

  it('takes no room when there is no message', () => {
    expect(roomBelowFooter(page(null))).toBe(0);
  });

  it('is on the page once', () => {
    expect(page({ message: 'Task added', undo: () => {} }).split('Task added')).toHaveLength(2);
  });

  it('ignores the second tap of a double tap, not a later one', () => {
    const now = Date.now();
    jest.spyOn(Date, 'now').mockReturnValue(now);
    expect(isDoubleTap(now - 130)).toBe(true);
    expect(isDoubleTap(now - DOUBLE_TAP_MS)).toBe(false);
    jest.restoreAllMocks();
  });
});
