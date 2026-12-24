import AsyncStorage from '@react-native-async-storage/async-storage';
import { browserCopies } from './browserCopies';
import { createBrowserStore } from './browserStore';
import { isPersonalData } from './repository';

/**
 * The person's data and receipts in IndexedDB, small settings in localStorage, both for this origin.
 * Neither is encrypted by this app.
 */
export const asyncStorageStore = createBrowserStore({
  getItem: (k) => AsyncStorage.getItem(k),
  setItem: (k, v) => AsyncStorage.setItem(k, v),
  removeItem: (k) => AsyncStorage.removeItem(k),
  getAllKeys: () => AsyncStorage.getAllKeys(),
}, browserCopies, isPersonalData);
