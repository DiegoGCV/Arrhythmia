import { compareNatural, getMediaKind } from './image-utils';
import type { LoadedLibrary, MediaCollection, MediaItem } from './types';

interface FileSystemPermissionDescriptor {
  mode?: 'read' | 'readwrite';
}

export interface DirectoryHandleLike extends FileSystemDirectoryHandle {
  queryPermission(desc?: FileSystemPermissionDescriptor): Promise<PermissionState>;
  requestPermission(desc?: FileSystemPermissionDescriptor): Promise<PermissionState>;
}

interface DirectoryPickerWindow extends Window {
  showDirectoryPicker?: (options?: { id?: string; mode?: 'read' }) => Promise<DirectoryHandleLike>;
}

interface DataTransferItemWithHandle extends DataTransferItem {
  getAsFileSystemHandle?: () => Promise<FileSystemHandle | null>;
}

export interface DroppedLoadResult {
  handles: DirectoryHandleLike[];
  library: LoadedLibrary | null;
}

export function supportsDirectoryPicker(): boolean {
  return typeof (window as DirectoryPickerWindow).showDirectoryPicker === 'function';
}

export async function pickDirectoryHandle(): Promise<DirectoryHandleLike | null> {
  const win = window as DirectoryPickerWindow;
  if (!win.showDirectoryPicker) return null;

  try {
    return await win.showDirectoryPicker({ id: 'local-gallery-root', mode: 'read' });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return null;
    throw err;
  }
}

export async function ensureReadPermission(handle: DirectoryHandleLike): Promise<boolean> {
  if ((await handle.queryPermission({ mode: 'read' })) === 'granted') {
    return true;
  }
  return (await handle.requestPermission({ mode: 'read' })) === 'granted';
}

async function collectMediaRecursive(
  dir: FileSystemDirectoryHandle,
  prefix: string,
  out: MediaItem[],
): Promise<void> {
  for await (const entry of dir.values()) {
    const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.kind === 'file') {
      const kind = getMediaKind(entry.name);
      if (!kind) continue;
      out.push({
        path: relPath,
        name: entry.name,
        kind,
        getFile: () => entry.getFile(),
      });
    } else if (entry.kind === 'directory') {
      await collectMediaRecursive(entry, relPath, out);
    }
  }
}

export async function scanDirectoryHandle(root: FileSystemDirectoryHandle): Promise<LoadedLibrary> {
  const collections: MediaCollection[] = [];
  const rootMedia: MediaItem[] = [];

  for await (const entry of root.values()) {
    if (entry.kind === 'directory') {
      const items: MediaItem[] = [];
      await collectMediaRecursive(entry, '', items);
      if (items.length > 0) {
        items.sort((a, b) => compareNatural(a.path, b.path));
        collections.push({
          id: `${root.name}::${entry.name}`,
          name: entry.name,
          items,
        });
      }
    } else if (entry.kind === 'file') {
      const kind = getMediaKind(entry.name);
      if (!kind) continue;
      rootMedia.push({
        path: entry.name,
        name: entry.name,
        kind,
        getFile: () => entry.getFile(),
      });
    }
  }

  if (rootMedia.length > 0) {
    rootMedia.sort((a, b) => compareNatural(a.path, b.path));
    collections.push({
      id: `${root.name}::__root__`,
      name: root.name,
      items: rootMedia,
    });
  }

  collections.sort((a, b) => compareNatural(a.name, b.name));
  return { rootName: root.name, collections };
}

/**
 * Loads folders or loose media files dropped onto the app window.
 * Captures getAsFileSystemHandle() promises synchronously before awaiting.
 */
export async function scanDroppedItems(dataTransfer: DataTransfer): Promise<DroppedLoadResult> {
  const items = Array.from(dataTransfer.items);
  const handlePromises: Promise<FileSystemHandle | null>[] = [];
  let supportsHandles = false;

  for (const item of items) {
    if (item.kind !== 'file') continue;
    const withHandle = item as DataTransferItemWithHandle;
    if (typeof withHandle.getAsFileSystemHandle === 'function') {
      supportsHandles = true;
      handlePromises.push(withHandle.getAsFileSystemHandle());
    }
  }

  if (supportsHandles) {
    const resolved = await Promise.all(handlePromises);
    const savedHandles: DirectoryHandleLike[] = [];
    const collections: MediaCollection[] = [];
    const looseFiles: MediaItem[] = [];
    let firstRootName = 'Dropped';

    for (const handle of resolved) {
      if (!handle) continue;
      if (handle.kind === 'directory') {
        const dirHandle = handle as DirectoryHandleLike;
        savedHandles.push(dirHandle);
        const scanned = await scanDirectoryHandle(dirHandle);
        if (firstRootName === 'Dropped' && scanned.rootName) {
          firstRootName = scanned.rootName;
        }
        collections.push(...scanned.collections);
      } else if (handle.kind === 'file') {
        const fileHandle = handle as FileSystemFileHandle;
        const kind = getMediaKind(fileHandle.name);
        if (!kind) continue;
        looseFiles.push({
          path: fileHandle.name,
          name: fileHandle.name,
          kind,
          getFile: () => fileHandle.getFile(),
        });
      }
    }

    if (looseFiles.length > 0) {
      looseFiles.sort((a, b) => compareNatural(a.path, b.path));
      collections.push({
        id: `Dropped::${firstRootName}`,
        name: firstRootName === 'Dropped' ? 'Dropped Files' : firstRootName,
        items: looseFiles,
      });
    }

    collections.sort((a, b) => compareNatural(a.name, b.name));
    return {
      handles: savedHandles,
      library:
        collections.length > 0
          ? { rootName: savedHandles.length === 1 ? firstRootName : 'Library', collections }
          : null,
    };
  }

  // Fallback for browsers without getAsFileSystemHandle
  const files = Array.from(dataTransfer.files);
  const mediaItems: MediaItem[] = [];
  for (const file of files) {
    const kind = getMediaKind(file.name);
    if (!kind) continue;
    mediaItems.push({
      path: file.name,
      name: file.name,
      kind,
      getFile: async () => file,
    });
  }

  if (mediaItems.length === 0) return { handles: [], library: null };
  mediaItems.sort((a, b) => compareNatural(a.path, b.path));
  return {
    handles: [],
    library: {
      rootName: 'Dropped Files',
      collections: [{ id: 'Dropped::__root__', name: 'Dropped Files', items: mediaItems }],
    },
  };
}

/**
 * Fallback loader for browsers without showDirectoryPicker (Firefox/Safari).
 */
export function pickDirectoryFallback(): Promise<LoadedLibrary | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.setAttribute('webkitdirectory', '');

    input.addEventListener('change', () => {
      const files = Array.from(input.files ?? []);
      if (files.length === 0) {
        resolve(null);
        return;
      }

      const firstPath = files[0]?.webkitRelativePath ?? '';
      const rootName = firstPath.split('/')[0] || 'Library';
      const grouped = new Map<string, MediaItem[]>();

      for (const file of files) {
        const kind = getMediaKind(file.name);
        if (!kind) continue;

        const parts = file.webkitRelativePath.split('/');
        const collectionName = parts.length >= 3 ? parts[1] : rootName;
        const relPath = parts.length >= 3 ? parts.slice(2).join('/') : file.name;

        const list = grouped.get(collectionName) ?? [];
        list.push({
          path: relPath,
          name: file.name,
          kind,
          getFile: async () => file,
        });
        grouped.set(collectionName, list);
      }

      const collections: MediaCollection[] = [];
      for (const [name, items] of grouped.entries()) {
        items.sort((a, b) => compareNatural(a.path, b.path));
        collections.push({
          id: `${rootName}::${name}`,
          name,
          items,
        });
      }

      collections.sort((a, b) => compareNatural(a.name, b.name));
      resolve(collections.length > 0 ? { rootName, collections } : null);
    });

    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}
