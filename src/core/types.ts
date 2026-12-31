export type SectionId = 'comics'; // Extend later: 'comics' | 'photos'

export interface MediaItem {
  /** Relative path within the collection (used as stable key). */
  path: string;
  name: string;
  /** Lazily loads the File from disk only when needed. */
  getFile: () => Promise<File>;
}

export interface MediaCollection {
  /** Unique ID combining root name + folder name. */
  id: string;
  name: string;
  items: MediaItem[];
}

export interface LoadedLibrary {
  rootName: string;
  collections: MediaCollection[];
}

export interface ReadingProgress {
  pageIndex: number;
  updatedAt: number;
}

export interface GallerySection {
  id: SectionId;
  label: string;
  mount: (container: HTMLElement, library: LoadedLibrary) => () => void;
}
