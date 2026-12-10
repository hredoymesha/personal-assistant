import { Directory, File, Paths } from 'expo-file-system';
import type { BlobStore } from './fileBackedStore';

// The documents folder, not the cache: Android may clear the cache when space runs low.
const folder = () => {
  const dir = new Directory(Paths.document, 'aio-store');
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
};

export const blobStore: BlobStore = {
  async read(name) {
    const file = new File(folder(), name);
    return file.exists ? file.text() : null;
  },
  async write(name, text) {
    const file = new File(folder(), name);
    file.create({ overwrite: true });
    await file.write(text);
    if (file.size === 0 && text.length > 0) throw new Error('The storage file could not be written.');
  },
  async remove(name) {
    const file = new File(folder(), name);
    if (file.exists) file.delete();
  },
  async list() {
    return folder().list().filter((entry) => entry instanceof File).map((entry) => entry.name);
  },
};
