import { type DBSchema, openDB } from 'idb';
import type { DirectoryHandleLike } from './fs-loader';
import { applyTheme, getSavedTheme, isValidTheme, type ThemeId } from './theme';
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
const LEGACY_HANDLES_KEY = 'saved-roots';
const LEGACY_REMOVED_IDS_KEY = 'arrhythmia-removed-collections';
const SECTIONS_KEY = 'arrhythmia-sections';
const TAGS_KEY = 'arrhythmia-tags';
const COLLECTION_NAMES_KEY = 'arrhythmia-collection-names';
const READER_PREFS_KEY = 'local-gallery-reader-prefs';

const handlesKey = (sectionId: SectionId) => `saved-roots:${sectionId}`;
const removedKey = (sectionId: SectionId) => `arrhythmia-removed-collections:${sectionId}`;

const VALID_TYPES = new Set<SectionType>(['comics', 'photos', 'books']);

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

export async function saveProgress(
  collectionId: string,
  pageIndex: number,
  completed?: boolean,
): Promise<void> {
  const db = await dbPromise;
  const value: ReadingProgress = {
    pageIndex,
    updatedAt: Date.now(),
    ...(completed !== undefined ? { completed } : {}),
  };
  await db.put('progress', value, collectionId);
}

export async function getProgress(collectionId: string): Promise<ReadingProgress | undefined> {
  const db = await dbPromise;
  return db.get('progress', collectionId);
}

export async function deleteProgress(collectionId: string): Promise<void> {
  const db = await dbPromise;
  await db.delete('progress', collectionId);
}

export async function getAllProgress(): Promise<Record<string, ReadingProgress>> {
  const db = await dbPromise;
  const tx = db.transaction('progress', 'readonly');
  const out: Record<string, ReadingProgress> = {};
  let cursor = await tx.store.openCursor();
  while (cursor) {
    out[cursor.key] = cursor.value;
    cursor = await cursor.continue();
  }
  return out;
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
    const prefix = `${id}::`;
    for (const entry of [...ids]) {
      if (entry.startsWith(prefix)) {
        ids.delete(entry);
        changed = true;
      }
    }
  }
  if (changed) writeRemovedCollectionIds(sectionId, ids);
}

// ---------- Tags ----------
export function parseTagsInput(raw: string): string[] {
  const seen = new Set<string>();
  for (const part of raw.split(',')) {
    const tag = part.trim().toLowerCase();
    if (tag.length > 0) seen.add(tag);
  }
  return [...seen];
}

function readStringArrayMap(key: string): Record<string, string[]> {
  try {
    const raw = localStorage.getItem(key);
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

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage errors
  }
}

export function getCollectionTags(collectionId: string): string[] {
  const list = readStringArrayMap(TAGS_KEY)[collectionId];
  return Array.isArray(list) ? list.filter((t): t is string => typeof t === 'string') : [];
}

export function setCollectionTags(collectionId: string, tags: string[]): string[] {
  const map = readStringArrayMap(TAGS_KEY);
  const normalized = parseTagsInput(tags.join(','));
  if (normalized.length === 0) {
    delete map[collectionId];
  } else {
    map[collectionId] = normalized;
  }
  writeJson(TAGS_KEY, map);
  return normalized;
}

// ---------- Per-gallery custom display names ----------
function readStringMap(key: string): Record<string, string> {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, string>;
    }
  } catch {
    // Ignore storage errors
  }
  return {};
}

export function getCollectionDisplayName(collectionId: string, fallback: string): string {
  const custom = readStringMap(COLLECTION_NAMES_KEY)[collectionId];
  return typeof custom === 'string' && custom.trim().length > 0 ? custom.trim() : fallback;
}

export function getCustomCollectionName(collectionId: string): string {
  const custom = readStringMap(COLLECTION_NAMES_KEY)[collectionId];
  return typeof custom === 'string' ? custom : '';
}

export function setCollectionDisplayName(collectionId: string, name: string): string {
  const map = readStringMap(COLLECTION_NAMES_KEY);
  const trimmed = name.trim();
  if (trimmed.length === 0) {
    delete map[collectionId];
  } else {
    map[collectionId] = trimmed;
  }
  writeJson(COLLECTION_NAMES_KEY, map);
  return trimmed;
}

// ---------- Cleanup ----------
export async function clearSectionData(
  sectionId: SectionId,
  itemKeysToClear: string[] = [],
): Promise<void> {
  const db = await dbPromise;
  await db.delete('handles', handlesKey(sectionId));

  if (sectionId === 'comics') {
    await db.delete('handles', LEGACY_HANDLES_KEY);
    await db.delete('handles', LEGACY_SINGLE_HANDLE_KEY);
  }

  for (const key of itemKeysToClear) {
    await db.delete('progress', key);
  }

  if (itemKeysToClear.length > 0) {
    const tagMap = readStringArrayMap(TAGS_KEY);
    const nameMap = readStringMap(COLLECTION_NAMES_KEY);
    let tagsChanged = false;
    let namesChanged = false;

    for (const key of itemKeysToClear) {
      if (key in tagMap) {
        delete tagMap[key];
        tagsChanged = true;
      }
      if (key in nameMap) {
        delete nameMap[key];
        namesChanged = true;
      }
    }

    if (tagsChanged) writeJson(TAGS_KEY, tagMap);
    if (namesChanged) writeJson(COLLECTION_NAMES_KEY, nameMap);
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

// ---------- Export / Import Backup ----------
export interface ArrhythmiaBackup {
  app: 'arrhythmia';
  version: 1;
  exportedAt: string;
  theme?: ThemeId;
  sections: UserSection[];
  tags: Record<string, string[]>;
  collectionNames: Record<string, string>;
  removedCollections: Record<string, string[]>;
  readerPrefs: unknown;
  progress: Record<string, ReadingProgress>;
}

export async function exportBackupData(): Promise<ArrhythmiaBackup> {
  const sections = getUserSections();
  const removedCollections: Record<string, string[]> = {};
  for (const s of sections) {
    const ids = [...getRemovedCollectionIds(s.id)];
    if (ids.length > 0) removedCollections[s.id] = ids;
  }

  let readerPrefs: unknown = null;
  try {
    const raw = localStorage.getItem(READER_PREFS_KEY);
    if (raw) readerPrefs = JSON.parse(raw);
  } catch {
    readerPrefs = null;
  }

  return {
    app: 'arrhythmia',
    version: 1,
    exportedAt: new Date().toISOString(),
    theme: getSavedTheme(),
    sections,
    tags: readStringArrayMap(TAGS_KEY),
    collectionNames: readStringMap(COLLECTION_NAMES_KEY),
    removedCollections,
    readerPrefs,
    progress: await getAllProgress(),
  };
}

export async function importBackupData(
  rawJson: string,
): Promise<{ sectionsCount: number; progressCount: number; tagsCount: number }> {
  const parsed = JSON.parse(rawJson) as Partial<ArrhythmiaBackup>;
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('Invalid backup file format.');
  }

  if (isValidTheme(parsed.theme)) {
    applyTheme(parsed.theme);
  }

  let sectionsCount = 0;
  if (Array.isArray(parsed.sections)) {
    const valid = parsed.sections.filter(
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
    saveUserSections(valid);
    sectionsCount = valid.length;
  }

  let tagsCount = 0;
  if (typeof parsed.tags === 'object' && parsed.tags !== null && !Array.isArray(parsed.tags)) {
    const mergedTags = readStringArrayMap(TAGS_KEY);
    for (const [id, list] of Object.entries(parsed.tags)) {
      if (Array.isArray(list)) {
        const norm = parseTagsInput(list.filter((t): t is string => typeof t === 'string').join(','));
        if (norm.length > 0) {
          mergedTags[id] = norm;
          tagsCount++;
        }
      }
    }
    writeJson(TAGS_KEY, mergedTags);
  }

  if (
    typeof parsed.collectionNames === 'object' &&
    parsed.collectionNames !== null &&
    !Array.isArray(parsed.collectionNames)
  ) {
    const mergedNames = readStringMap(COLLECTION_NAMES_KEY);
    for (const [id, name] of Object.entries(parsed.collectionNames)) {
      if (typeof name === 'string' && name.trim().length > 0) {
        mergedNames[id] = name.trim();
      }
    }
    writeJson(COLLECTION_NAMES_KEY, mergedNames);
  }

  if (
    typeof parsed.removedCollections === 'object' &&
    parsed.removedCollections !== null &&
    !Array.isArray(parsed.removedCollections)
  ) {
    for (const [sectionId, list] of Object.entries(parsed.removedCollections)) {
      if (Array.isArray(list)) {
        const ids = new Set(list.filter((id): id is string => typeof id === 'string'));
        writeRemovedCollectionIds(sectionId, ids);
      }
    }
  }

  if (parsed.readerPrefs && typeof parsed.readerPrefs === 'object') {
    writeJson(READER_PREFS_KEY, parsed.readerPrefs);
  }

  let progressCount = 0;
  if (
    typeof parsed.progress === 'object' &&
    parsed.progress !== null &&
    !Array.isArray(parsed.progress)
  ) {
    const db = await dbPromise;
    for (const [id, entry] of Object.entries(parsed.progress)) {
      if (
        typeof entry === 'object' &&
        entry !== null &&
        typeof entry.pageIndex === 'number' &&
        typeof entry.updatedAt === 'number'
      ) {
        await db.put(
          'progress',
          {
            pageIndex: entry.pageIndex,
            updatedAt: entry.updatedAt,
            ...(typeof entry.completed === 'boolean' ? { completed: entry.completed } : {}),
          },
          id,
        );
        progressCount++;
      }
    }
  }

  return { sectionsCount, progressCount, tagsCount };
}