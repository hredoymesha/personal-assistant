import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

/** The phone's secure key store (iOS Keychain / Android Keystore-backed storage). No web implementation exists. */
export interface Vault {
  isAvailable(): Promise<boolean>;
  set(key: string, value: string, options?: SecureStore.SecureStoreOptions): Promise<void>;
  get(key: string): Promise<string | null>;
  remove(key: string): Promise<void>;
}

// React Native defines `window` too, so it can't tell web from the phone. Checking it here sent
// Android to sessionStorage, which doesn't exist there, and broke Drive sign-in.
const isWeb = () => Platform.OS === 'web';

export const secureVault: Vault = {
  isAvailable: async () => {
    if (isWeb()) {
      try {
        const key = '__aio_vault_check';
        window.sessionStorage.setItem(key, '1');
        window.sessionStorage.removeItem(key);
        return true;
      } catch {
        return false;
      }
    }
    try {
      return await SecureStore.isAvailableAsync();
    } catch {
      return false;
    }
  },
  set: async (k, v, options) => {
    if (isWeb()) {
      window.sessionStorage.setItem(k, v);
      return;
    }
    await SecureStore.setItemAsync(k, v, options);
  },
  get: async (k) => {
    if (isWeb()) {
      return window.sessionStorage.getItem(k);
    }
    return SecureStore.getItemAsync(k);
  },
  remove: async (k) => {
    if (isWeb()) {
      window.sessionStorage.removeItem(k);
      return;
    }
    await SecureStore.deleteItemAsync(k);
  },
};
