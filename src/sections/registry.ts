import type { GallerySection, SectionType } from '../core/types';
import { comicsSection } from './comics/comics-section';
import { photosSection } from './photos/photos-section';

export const SECTION_TYPES: GallerySection[] = [
  comicsSection,
  photosSection,
  // Future types plug straight in here:
  // musicSection,
];

export function getSectionHandler(type: SectionType): GallerySection {
  return SECTION_TYPES.find((s) => s.type === type) ?? comicsSection;
}
