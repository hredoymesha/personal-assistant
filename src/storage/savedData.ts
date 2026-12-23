import type { AppData } from '../domain/types';
import { asyncStorageStore } from './asyncStorageStore';
import { Repository } from './repository';

/** What is saved on this device now, for a tab whose own copy is out of date. */
export async function savedData(): Promise<AppData> {
  const saved = await new Repository(asyncStorageStore).load();
  if (saved.status === 'error') throw new Error(saved.error);
  return saved.data;
}
