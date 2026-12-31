export type SectionType = 'comics' | 'photos' | 'books';
export type SectionId = string;
export type MediaKind = 'image' | 'video' | 'pdf';

export interface UserSection {
  id: SectionId;
  name: string;
  /** Optional custom heading overriding the loaded folder's name. */
  displayTitle?: string;
  type: SectionType;
  createdAt: number;
}

export interface MediaItem {
  /** Relative path within the collection (used as stable key). */
  path: string;
  name: string;
  kind: MediaKind;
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
  completed?: boolean;
}

export interface SectionCallbacks {
  sectionId: SectionId;
  onRemoveCollection: (collectionId: string) => void;
  initialCollectionId?: string;
  initialTag?: string;
}

export interface GallerySection {
  type: SectionType;
  /** Shown in the "New Section" type selector and sidebar tag. */
  label: string;
  /** Short helper text shown in the "New Section" type selector. */
  description: string;
  mount: (
    container: HTMLElement,
    library: LoadedLibrary,
    callbacks: SectionCallbacks,
  ) => () => void;
}
