import { type DBSchema, openDB } from 'idb';
import type { DirectoryHandleLike } from './fs-loader';
import type { ReadingProgress } from './types';

interface GalleryDB extends DBSchema {
  handles: {
    key: string;
    value: DirectoryHandleLike;
  };
  progress: {
    key: string;
    value: ReadingProgress;
  };
}

const LAST_HANDLE_KEY = 'last-root';

const dbPromise = openDB<GalleryDB>('local-gallery-db', 1, {
  upgrade(db) {
    if (!db.objectStoreNames.contains('handles')) {
      db.createObjectStore('handles');
    }
    if (!db.objectStoreNames.contains('progress')) {
      db.createObjectStore('progress');
    }
  },
});

export async function saveLastDirectoryHandle(handle: DirectoryHandleLike): Promise<void> {
  const db = await dbPromise;
  await db.put('handles', handle, LAST_HANDLE_KEY);
}

export async function getLastDirectoryHandle(): Promise<DirectoryHandleLike | undefined> {
  const db = await dbPromise;
  return db.get('handles', LAST_HANDLE_KEY);
}

export async function saveProgress(collectionId: string, pageIndex: number): Promise<void> {
  const db = await dbPromise;
  await db.put('progress', { pageIndex, updatedAt: Date.now() }, collectionId);
}

export async function getProgress(collectionId: string): Promise<ReadingProgress | undefined> {
  const db = await dbPromise;
  return db.get('progress', collectionId);
}
