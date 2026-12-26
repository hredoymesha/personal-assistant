import AsyncStorage from '@react-native-async-storage/async-storage';
import { blobStore } from './blobStore';
import { BLOB_THRESHOLD_CHARS, createFileBackedStore } from './fileBackedStore';
import { RECEIPT_KEY_PREFIX } from './repository';

/**
 * App-sandboxed AsyncStorage, with large values and every receipt in files in the app's own folder:
 * a hundred small receipts would fill AsyncStorage.
 * Not encrypted by this app.
 */
export const asyncStorageStore = createFileBackedStore({
  getItem: (k) => AsyncStorage.getItem(k),
  setItem: (k, v) => AsyncStorage.setItem(k, v),
  removeItem: (k) => AsyncStorage.removeItem(k),
  getAllKeys: () => AsyncStorage.getAllKeys(),
}, blobStore, BLOB_THRESHOLD_CHARS, (key) => key.startsWith(RECEIPT_KEY_PREFIX));
