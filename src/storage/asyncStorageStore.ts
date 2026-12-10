import AsyncStorage from '@react-native-async-storage/async-storage';
import { blobStore } from './blobStore';
import { createFileBackedStore } from './fileBackedStore';

/**
 * Native: app-sandboxed AsyncStorage, with large values in files in the app's own folder.
 * Web: localStorage for this origin, with large values in IndexedDB.
 * Neither is encrypted by this app.
 */
export const asyncStorageStore = createFileBackedStore({
  getItem: (k) => AsyncStorage.getItem(k),
  setItem: (k, v) => AsyncStorage.setItem(k, v),
  removeItem: (k) => AsyncStorage.removeItem(k),
  getAllKeys: () => AsyncStorage.getAllKeys(),
}, blobStore);
