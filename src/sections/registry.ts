import type { GallerySection, SectionId } from '../core/types';
import { comicsSection } from './comics/comics-sections';

export const SECTIONS: GallerySection[] = [
  comicsSection,
  // Future sections plug right in here:
  // photosSection,
];

export function getSection(id: SectionId): GallerySection {
  return SECTIONS.find((s) => s.id === id) ?? comicsSection;
}
