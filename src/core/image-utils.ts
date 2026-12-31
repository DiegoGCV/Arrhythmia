const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.avif', '.gif', '.bmp']);

const naturalCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

export function isImageFile(filename: string): boolean {
  const dotIndex = filename.lastIndexOf('.');
  if (dotIndex === -1) return false;
  return IMAGE_EXTENSIONS.has(filename.slice(dotIndex).toLowerCase());
}

export function compareNatural(a: string, b: string): number {
  return naturalCollator.compare(a, b);
}

/**
 * Bounded LRU cache for Object URLs so long reading sessions
 * don't leak memory or prematurely revoke visible images.
 */
export class ObjectUrlCache {
  private readonly cache = new Map<string, string>();
  private readonly maxEntries: number;

  constructor(maxEntries = 16) {
    this.maxEntries = maxEntries;
  }

  get(key: string): string | undefined {
    const existing = this.cache.get(key);
    if (!existing) return undefined;
    // Refresh recency
    this.cache.delete(key);
    this.cache.set(key, existing);
    return existing;
  }

  set(key: string, file: File): string {
    const existing = this.get(key);
    if (existing) return existing;

    const url = URL.createObjectURL(file);
    this.cache.set(key, url);

    while (this.cache.size > this.maxEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey === undefined) break;
      const oldestUrl = this.cache.get(oldestKey);
      if (oldestUrl) URL.revokeObjectURL(oldestUrl);
      this.cache.delete(oldestKey);
    }

    return url;
  }

  clear(): void {
    for (const url of this.cache.values()) {
      URL.revokeObjectURL(url);
    }
    this.cache.clear();
  }
}

/**
 * Generates a lightweight WebP/JPEG thumbnail Blob URL using createImageBitmap.
 * Falls back to the full file URL if decoding via canvas fails.
 */
export async function createThumbnailUrl(file: File, maxWidth = 360): Promise<string> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxWidth / bitmap.width);
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bitmap.close();
      return URL.createObjectURL(file);
    }

    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/webp', 0.8),
    );
    if (!blob) return URL.createObjectURL(file);
    return URL.createObjectURL(blob);
  } catch {
    return URL.createObjectURL(file);
  }
}
