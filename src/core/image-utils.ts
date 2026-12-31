import type { MediaKind } from './types';

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.avif', '.gif', '.bmp']);
const VIDEO_EXTENSIONS = new Set(['.mp4', '.webm', '.mov', '.m4v', '.ogg', '.ogv', '.mkv']);
const PDF_EXTENSIONS = new Set(['.pdf']);

const naturalCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

function getExtension(filename: string): string {
  const dotIndex = filename.lastIndexOf('.');
  return dotIndex === -1 ? '' : filename.slice(dotIndex).toLowerCase();
}

export function isImageFile(filename: string): boolean {
  return IMAGE_EXTENSIONS.has(getExtension(filename));
}

export function isVideoFile(filename: string): boolean {
  return VIDEO_EXTENSIONS.has(getExtension(filename));
}

export function isPdfFile(filename: string): boolean {
  return PDF_EXTENSIONS.has(getExtension(filename));
}

export function getMediaKind(filename: string): MediaKind | null {
  const ext = getExtension(filename);
  if (IMAGE_EXTENSIONS.has(ext)) return 'image';
  if (VIDEO_EXTENSIONS.has(ext)) return 'video';
  if (PDF_EXTENSIONS.has(ext)) return 'pdf';
  return null;
}

export function compareNatural(a: string, b: string): number {
  return naturalCollator.compare(a, b);
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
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
 * Generates a lightweight WebP thumbnail Blob URL using createImageBitmap.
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

/**
 * Captures a small poster frame from a local video file.
 * Returns null if the browser can't decode the codec or times out.
 */
export function createVideoThumbnailUrl(file: File, maxWidth = 360): Promise<string | null> {
  return new Promise((resolve) => {
    const tempUrl = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'metadata';

    let settled = false;
    const finish = (result: string | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.pause();
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(tempUrl);
      resolve(result);
    };

    const timer = window.setTimeout(() => finish(null), 5000);

    video.addEventListener('error', () => finish(null), { once: true });

    video.addEventListener(
      'loadeddata',
      () => {
        if (Number.isFinite(video.duration) && video.duration > 1) {
          video.currentTime = Math.min(0.5, video.duration / 2);
        } else {
          drawFrame();
        }
      },
      { once: true },
    );

    const drawFrame = () => {
      if (video.videoWidth === 0 || video.videoHeight === 0) {
        finish(null);
        return;
      }
      const scale = Math.min(1, maxWidth / video.videoWidth);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        finish(null);
        return;
      }
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((blob) => finish(blob ? URL.createObjectURL(blob) : null), 'image/webp', 0.75);
    };

    video.addEventListener('seeked', drawFrame, { once: true });
    video.src = tempUrl;
  });
}
