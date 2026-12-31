import { compareNatural, isImageFile } from './image-utils';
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

export function supportsDirectoryPicker(): boolean {
  return typeof (window as DirectoryPickerWindow).showDirectoryPicker === 'function';
}

export async function pickDirectoryHandle(): Promise<DirectoryHandleLike | null> {
  const win = window as DirectoryPickerWindow;
  if (!win.showDirectoryPicker) return null;

  try {
    return await win.showDirectoryPicker({ id: 'local-gallery-root', mode: 'read' });
  } catch (err) {
    // User cancelled picker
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

async function collectImagesRecursive(
  dir: FileSystemDirectoryHandle,
  prefix: string,
  out: MediaItem[],
): Promise<void> {
  for await (const entry of dir.values()) {
    const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.kind === 'file' && isImageFile(entry.name)) {
      out.push({
        path: relPath,
        name: entry.name,
        getFile: () => entry.getFile(),
      });
    } else if (entry.kind === 'directory') {
      await collectImagesRecursive(entry, relPath, out);
    }
  }
}

export async function scanDirectoryHandle(root: FileSystemDirectoryHandle): Promise<LoadedLibrary> {
  const collections: MediaCollection[] = [];
  const rootImages: MediaItem[] = [];

  for await (const entry of root.values()) {
    if (entry.kind === 'directory') {
      const items: MediaItem[] = [];
      await collectImagesRecursive(entry, '', items);
      if (items.length > 0) {
        items.sort((a, b) => compareNatural(a.path, b.path));
        collections.push({
          id: `${root.name}::${entry.name}`,
          name: entry.name,
          items,
        });
      }
    } else if (entry.kind === 'file' && isImageFile(entry.name)) {
      rootImages.push({
        path: entry.name,
        name: entry.name,
        getFile: () => entry.getFile(),
      });
    }
  }

  if (rootImages.length > 0) {
    rootImages.sort((a, b) => compareNatural(a.path, b.path));
    collections.push({
      id: `${root.name}::__root__`,
      name: root.name,
      items: rootImages,
    });
  }

  collections.sort((a, b) => compareNatural(a.name, b.name));
  return { rootName: root.name, collections };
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
      const files = Array.from(input.files ?? []).filter((f) => isImageFile(f.name));
      if (files.length === 0) {
        resolve(null);
        return;
      }

      const firstPath = files[0]?.webkitRelativePath ?? '';
      const rootName = firstPath.split('/')[0] || 'Library';
      const grouped = new Map<string, MediaItem[]>();

      for (const file of files) {
        const parts = file.webkitRelativePath.split('/');
        // parts = [Root, Subfolder, ...rest, filename] OR [Root, filename]
        const collectionName = parts.length >= 3 ? parts[1] : rootName;
        const relPath = parts.length >= 3 ? parts.slice(2).join('/') : file.name;

        const list = grouped.get(collectionName) ?? [];
        list.push({
          path: relPath,
          name: file.name,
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
      resolve({ rootName, collections });
    });

    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}
