import { type DBSchema, openDB } from 'idb';
import type { DirectoryHandleLike } from './fs-loader';
import type { ReadingProgress, SectionId, SectionType, UserSection } from './types';

interface GalleryDB extends DBSchema {
  handles: {
    key: string;
    value: DirectoryHandleLike | DirectoryHandleLike[];
  };
  progress: {
    key: string;
    value: ReadingProgress;
  };
}

const LEGACY_SINGLE_HANDLE_KEY = 'last-root';
const TAGS_KEY = 'arrhythmia-tags';
const LEGACY_HANDLES_KEY = 'saved-roots';
const LEGACY_REMOVED_IDS_KEY = 'arrhythmia-removed-collections';
const SECTIONS_KEY = 'arrhythmia-sections';

const handlesKey = (sectionId: SectionId) => `saved-roots:${sectionId}`;
const removedKey = (sectionId: SectionId) => `arrhythmia-removed-collections:${sectionId}`;

const VALID_TYPES = new Set<SectionType>(['comics', 'photos']);

function createDefaultSections(): UserSection[] {
  const now = Date.now();
  return [
    { id: 'comics', name: 'Comics / Manga', type: 'comics', createdAt: now },
    { id: 'photos', name: 'Photos & Videos', type: 'photos', createdAt: now + 1 },
  ];
}

export function getUserSections(): UserSection[] {
  try {
    const raw = localStorage.getItem(SECTIONS_KEY);
    if (!raw) return createDefaultSections();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (s): s is UserSection =>
          typeof s === 'object' &&
          s !== null &&
          typeof s.id === 'string' &&
          typeof s.name === 'string' &&
          (s.displayTitle === undefined || typeof s.displayTitle === 'string') &&
          typeof s.type === 'string' &&
          VALID_TYPES.has(s.type as SectionType) &&
          typeof s.createdAt === 'number',
      );
    }
  } catch {
    // Ignore storage errors
  }
  return createDefaultSections();
}

export function saveUserSections(sections: UserSection[]): void {
  try {
    localStorage.setItem(SECTIONS_KEY, JSON.stringify(sections));
  } catch {
    // Ignore storage errors
  }
}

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

export async function getSavedDirectoryHandles(
  sectionId: SectionId,
): Promise<DirectoryHandleLike[]> {
  const db = await dbPromise;
  const scoped = await db.get('handles', handlesKey(sectionId));
  if (Array.isArray(scoped)) return scoped;

  // One-time fallback so previously saved folders remain in the default 'comics' section
  if (sectionId === 'comics') {
    const legacyList = await db.get('handles', LEGACY_HANDLES_KEY);
    if (Array.isArray(legacyList)) return legacyList;

    const legacySingle = await db.get('handles', LEGACY_SINGLE_HANDLE_KEY);
    if (legacySingle && !Array.isArray(legacySingle)) return [legacySingle];
  }

  return [];
}

export async function addSavedDirectoryHandle(
  sectionId: SectionId,
  handle: DirectoryHandleLike,
): Promise<void> {
  const existing = await getSavedDirectoryHandles(sectionId);
  for (const h of existing) {
    if (await h.isSameEntry(handle)) return;
  }
  const db = await dbPromise;
  await db.put('handles', [...existing, handle], handlesKey(sectionId));
}

export async function saveProgress(collectionId: string, pageIndex: number): Promise<void> {
  const db = await dbPromise;
  await db.put('progress', { pageIndex, updatedAt: Date.now() }, collectionId);
}

export async function getProgress(collectionId: string): Promise<ReadingProgress | undefined> {
  const db = await dbPromise;
  return db.get('progress', collectionId);
}

export function getRemovedCollectionIds(sectionId: SectionId): Set<string> {
  try {
    let raw = localStorage.getItem(removedKey(sectionId));
    if (raw === null && sectionId === 'comics') {
      raw = localStorage.getItem(LEGACY_REMOVED_IDS_KEY);
    }
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((id): id is string => typeof id === 'string'));
    }
  } catch {
    // Ignore storage errors
  }
  return new Set();
}

function writeRemovedCollectionIds(sectionId: SectionId, ids: Set<string>): void {
  try {
    localStorage.setItem(removedKey(sectionId), JSON.stringify([...ids]));
  } catch {
    // Ignore storage errors
  }
}

export function markCollectionRemoved(sectionId: SectionId, collectionId: string): void {
  const ids = getRemovedCollectionIds(sectionId);
  ids.add(collectionId);
  writeRemovedCollectionIds(sectionId, ids);
}

export function unmarkCollectionsRemoved(sectionId: SectionId, collectionIds: string[]): void {
  const ids = getRemovedCollectionIds(sectionId);
  let changed = false;
  for (const id of collectionIds) {
    if (ids.delete(id)) changed = true;
  }
  if (changed) writeRemovedCollectionIds(sectionId, ids);
}

export async function clearSectionData(
  sectionId: SectionId,
  collectionIdsToClearProgress: string[] = [],
): Promise<void> {
  const db = await dbPromise;
  await db.delete('handles', handlesKey(sectionId));

  if (sectionId === 'comics') {
    await db.delete('handles', LEGACY_HANDLES_KEY);
    await db.delete('handles', LEGACY_SINGLE_HANDLE_KEY);
  }

  // Only clear progress for collections belonging to this section
  for (const colId of collectionIdsToClearProgress) {
    await db.delete('progress', colId);
  }

  if (collectionIdsToClearProgress.length > 0) {
    const tagMap = readAllTags();
    let tagsChanged = false;
    for (const colId of collectionIdsToClearProgress) {
      if (colId in tagMap) {
        delete tagMap[colId];
        tagsChanged = true;
      }
    }
    if (tagsChanged) writeAllTags(tagMap);
  }

  try {
    localStorage.removeItem(removedKey(sectionId));
    if (sectionId === 'comics') {
      localStorage.removeItem(LEGACY_REMOVED_IDS_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export async function nukeAllData(): Promise<void> {
  const db = await dbPromise;
  await db.clear('handles');
  await db.clear('progress');

  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith('arrhythmia-') || key.startsWith('local-gallery-')) {
        localStorage.removeItem(key);
      }
    }
    // Keep sections explicitly empty so defaults aren't recreated now or on reload
    localStorage.setItem(SECTIONS_KEY, '[]');
  } catch {
    // Ignore storage errors
  }
}

export function parseTagsInput(raw: string): string[] {
  const seen = new Set<string>();
  for (const part of raw.split(',')) {
    const tag = part.trim().toLowerCase();
    if (tag.length > 0) seen.add(tag);
  }
  return [...seen];
}

function readAllTags(): Record<string, string[]> {
  try {
    const raw = localStorage.getItem(TAGS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, string[]>;
    }
  } catch {
    // Ignore storage errors
  }
  return {};
}

function writeAllTags(map: Record<string, string[]>): void {
  try {
    localStorage.setItem(TAGS_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors
  }
}

export function getCollectionTags(collectionId: string): string[] {
  const map = readAllTags();
  const list = map[collectionId];
  return Array.isArray(list) ? list.filter((t): t is string => typeof t === 'string') : [];
}

export function setCollectionTags(collectionId: string, tags: string[]): string[] {
  const map = readAllTags();
  const normalized = parseTagsInput(tags.join(','));
  if (normalized.length === 0) {
    delete map[collectionId];
  } else {
    map[collectionId] = normalized;
  }
  writeAllTags(map);
  return normalized;
}