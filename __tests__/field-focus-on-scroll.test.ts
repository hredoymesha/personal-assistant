import { createElement, type ReactElement } from 'react';
import { Platform } from 'react-native';
import { Screen } from '../src/ui/components';

const { renderToStaticMarkup } = jest.requireActual<{ renderToStaticMarkup: (page: ReactElement) => string }>('react-dom/server');
let mockOnScroll: string | undefined;
jest.mock('react-native', () => ({
  ...jest.requireActual('react-native-web'),
  ScrollView: ({ keyboardDismissMode }: { keyboardDismissMode?: string }) => {
    mockOnScroll = keyboardDismissMode;
    return null;
  },
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual('react-native-web').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../src/state/AppProvider', () => ({
  TOAST_MS: 8000,
  useApp: () => ({ data: { settings: { theme: 'light' } } }),
}));

const web = Platform.OS;
const whenScrolledOn = (os: typeof Platform.OS) => {
  Platform.OS = os;
  mockOnScroll = undefined;
  renderToStaticMarkup(createElement(Screen as React.FC<{ title: string }>, { title: 'Tasks' }));
  return mockOnScroll;
};

describe('The keyboard while a page scrolls', () => {
  afterEach(() => { Platform.OS = web; });

  it('leaves the cursor in the field on the web', () => {
    expect(whenScrolledOn('web')).toBe('none');
  });

  it('goes away on Android and follows the finger on iPhone', () => {
    expect(whenScrolledOn('android')).toBe('on-drag');
    expect(whenScrolledOn('ios')).toBe('interactive');
  });
});
