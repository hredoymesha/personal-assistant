import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { secureVault } from '../src/services/vault';

jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));
jest.mock('expo-secure-store', () => {
  const m = new Map<string, string>();
  return {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
    isAvailableAsync: jest.fn(async () => true),
    setItemAsync: jest.fn(async (k: string, v: string) => { m.set(k, v); }),
    getItemAsync: jest.fn(async (k: string) => m.get(k) ?? null),
    deleteItemAsync: jest.fn(async (k: string) => { m.delete(k); }),
  };
});

describe('secure vault', () => {
  const g = globalThis as { window?: unknown };
  const saved = g.window;
  // React Native has a global `window` but no sessionStorage, which is what the phone looks like.
  beforeEach(() => { g.window = {}; jest.clearAllMocks(); });
  afterAll(() => { g.window = saved; });

  it('uses the phone key store on Android even though window exists', async () => {
    Platform.OS = 'android';
    const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
    expect(await secureVault.isAvailable()).toBe(true);
    await secureVault.set('token', 'abc', options);
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith('token', 'abc', options);
    expect(await secureVault.get('token')).toBe('abc');
    await secureVault.remove('token');
    expect(await secureVault.get('token')).toBeNull();
  });

  it('keeps using sessionStorage in the browser', async () => {
    Platform.OS = 'web';
    const m = new Map<string, string>();
    g.window = { sessionStorage: {
      setItem: (k: string, v: string) => m.set(k, v), getItem: (k: string) => m.get(k) ?? null, removeItem: (k: string) => m.delete(k),
    } };
    await secureVault.set('token', 'abc');
    expect(m.get('token')).toBe('abc');
    expect(await secureVault.get('token')).toBe('abc');
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });
});
