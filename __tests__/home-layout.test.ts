import { createElement } from 'react';
import { Dimensions } from 'react-native';
import Home from '../src/app/index';
import { sampleData } from '../src/domain/sample';

const { renderToStaticMarkup } = jest.requireActual<{ renderToStaticMarkup: (page: unknown) => string }>('react-dom/server');
const TODAY = '2026-12-27';
const mockData = sampleData(TODAY);
jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual('react-native-web').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('../src/state/AppProvider', () => ({ useApp: () => ({ status: 'ready', today: '2026-12-27', data: mockData }) }));
jest.mock('../src/ui/AutoBackup', () => ({ BackupWarning: () => null }));
jest.mock('../src/ui/CommandEntry', () => ({ CommandEntry: () => null }));
jest.mock('../src/ui/EmergencySOS', () => ({ EmergencySOSButton: () => null, EmergencySOSRow: () => null }));
jest.mock('../src/ui/Reminders', () => ({ InAppReminders: () => null }));

function homeAt(width: number) {
  const size = { width, height: 900, scale: 1, fontScale: 1 };
  Dimensions.set({ window: size, screen: size });
  return renderToStaticMarkup(createElement(Home));
}

describe('Home in a window', () => {
  it.each([639, 640, 1000, 1920, 2560])('has the cards of a phone at %i px, one below the other', (width) => {
    expect(homeAt(width)).toBe(homeAt(500));
  });

  it('keeps the order: today, this month, then the other totals', () => {
    const page = homeAt(1920);
    const places = ['Open Tasks', 'Open Cycle', 'Spending', 'Wallets', 'Debts', 'Savings', 'Task activity', 'Your data stays on this device'].map((text) => page.indexOf(text));
    expect(places).not.toContain(-1);
    expect(places).toEqual([...places].sort((a, b) => a - b));
  });
});
