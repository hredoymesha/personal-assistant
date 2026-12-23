import { AppState, Platform } from 'react-native';

const mockReload = jest.fn(async (_reason: string) => undefined);
jest.mock('expo', () => ({ reloadAppAsync: (reason: string) => mockReload(reason) }));
jest.mock('react', () => ({ ...jest.requireActual('react'), useEffect: (run: () => void) => run() }));

// eslint-disable-next-line import/first
import { useRestartOnNewTimeZone } from '../src/ui/timeZone';

const started = Intl.DateTimeFormat().resolvedOptions().timeZone;
let comeBack: (state: 'active' | 'background') => void = () => {};
let listen: jest.SpyInstance;

function phoneIsIn(timeZone: string) {
  jest.spyOn(Intl, 'DateTimeFormat').mockReturnValue({ resolvedOptions: () => ({ timeZone }) } as unknown as Intl.DateTimeFormat);
}

beforeEach(() => {
  mockReload.mockClear();
  Platform.OS = 'android';
  listen = jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, handler) => {
    comeBack = handler as typeof comeBack;
    return { remove: () => {} } as ReturnType<typeof AppState.addEventListener>;
  });
});
afterEach(() => jest.restoreAllMocks());

it('starts again when the app comes back in another time zone', () => {
  useRestartOnNewTimeZone();
  phoneIsIn('Pacific/Chatham');
  comeBack('background');
  expect(mockReload).not.toHaveBeenCalled();
  comeBack('active');
  expect(mockReload).toHaveBeenCalledTimes(1);
});

it('carries on when the time zone is the same', () => {
  useRestartOnNewTimeZone();
  phoneIsIn(started);
  comeBack('active');
  expect(mockReload).not.toHaveBeenCalled();
});

it('leaves the browser alone, which follows the time zone by itself', () => {
  Platform.OS = 'web';
  listen.mockClear();
  useRestartOnNewTimeZone();
  expect(listen).not.toHaveBeenCalled();
});
