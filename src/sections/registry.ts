import type { GallerySection, SectionType } from '../core/types';
import { booksSection } from './books/books-section';
import { comicsSection } from './comics/comics-section';
import { photosSection } from './photos/photos-section';

export const SECTION_TYPES: GallerySection[] = [comicsSection, photosSection, booksSection];

export function getSectionHandler(type: SectionType): GallerySection {
  return SECTION_TYPES.find((s) => s.type === type) ?? comicsSection;
}
