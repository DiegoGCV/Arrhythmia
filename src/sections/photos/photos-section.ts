import { parse as parseExif } from 'exifr';
import {
  compareNatural,
  createThumbnailUrl,
  createVideoThumbnailUrl,
  formatFileSize,
  ObjectUrlCache,
} from '../../core/image-utils';
import {
  getCollectionDisplayName,
  getCollectionTags,
  getCustomCollectionName,
  setCollectionDisplayName,
  setCollectionTags,
} from '../../core/storage';
import {
  createDisplayNameEditor,
  createTagsEditor,
  matchesSelectedTags,
  renderTagBadges,
  renderTagFilterBar,
} from '../../core/tags-ui';
import type {
  GallerySection,
  LoadedLibrary,
  MediaCollection,
  MediaItem,
  SectionCallbacks,
} from '../../core/types';
import { createZoomPan } from '../../core/zoom-pan';

type MediaFilter = 'all' | 'image' | 'video';
type SortMode = 'name-asc' | 'name-desc' | 'items';

interface BasicExif {
  DateTimeOriginal?: Date;
  Make?: string;
  Model?: string;
  ExposureTime?: number;
  FNumber?: number;
  ISO?: number;
  FocalLength?: number;
}

const BTN_GHOST =
  'cursor-pointer rounded-[7px] border border-border bg-transparent px-3 py-1.5 text-[0.85rem] font-medium text-text hover:border-accent';
const BTN_PRIMARY =
  'cursor-pointer rounded-[7px] border border-transparent bg-stageccent px-3.5 py-1.5 text-[0.85rem] font-medium text-[#0b0b0e] hover:brightness-110';

function filterPhotoVideoCollections(collections: MediaCollection[]): MediaCollection[] {
  return collections
    .map((col) => {
      const media = col.items.filter((item) => item.kind === 'image' || item.kind === 'video');
      if (media.length === 0) return null;
      return media.length === col.items.length ? col : { ...col, items: media };
    })
    .filter((col): col is MediaCollection => col !== null);
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function getExtensionBadge(filename: string): string {
  const dot = filename.lastIndexOf('.');
  return dot === -1 ? 'VIDEO' : filename.slice(dot + 1).toUpperCase();
}

function formatCollectionCounts(items: MediaItem[]): string {
  let photos = 0;
  let videos = 0;
  for (const item of items) {
    if (item.kind === 'image') photos++;
    else if (item.kind === 'video') videos++;
  }
  const parts: string[] = [];
  if (photos > 0) parts.push(`${photos} ${photos === 1 ? 'photo' : 'photos'}`);
  if (videos > 0) parts.push(`${videos} ${videos === 1 ? 'video' : 'videos'}`);
  return parts.join(', ');
}

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  const total = Math.round(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${mins}:${pad(secs)}`;
}

function formatExposure(seconds: number): string {
  if (seconds <= 0) return '';
  if (seconds >= 1) return `${seconds}s`;
  return `1/${Math.round(1 / seconds)}s`;
}

function addInfoRow(list: HTMLElement, label: string, value: string): void {
  const row = el('div', 'flex justify-between gap-3 border-b border-border/60 py-1.5 text-xs');
  row.append(
    el('span', 'shrink-0 text-muted', label),
    el('span', 'truncate text-right text-text', value),
  );
  list.append(row);
}

function createVideoFallbackTile(filename: string): HTMLElement {
  const tile = el(
    'div',
    'flex h-full w-full flex-col items-center justify-center gap-1 bg-[#0b0b0e]',
  );
  tile.append(
    el('div', 'text-xl text-accent', '▶'),
    el('div', 'text-[0.7rem] font-semibold tracking-wider text-muted', getExtensionBadge(filename)),
  );
  return tile;
}

function mountPhotosSection(
  container: HTMLElement,
  library: LoadedLibrary,
  callbacks: SectionCallbacks,
): () => void {
  const thumbUrls = new Map<string, string>();
  const imageCache = new ObjectUrlCache(8);
  const selectedTags = new Set<string>();
  if (callbacks.initialTag) selectedTags.add(callbacks.initialTag);

  let sortMode: SortMode = 'name-asc';
  let activeCollections = filterPhotoVideoCollections(library.collections);
  let activeCleanup: (() => void) | null = null;
  let disposed = false;

  const generateThumb = async (item: MediaItem, cacheKey: string): Promise<string | null> => {
    const existing = thumbUrls.get(cacheKey);
    if (existing) return existing;

    const file = await item.getFile();
    if (disposed) return null;

    const url =
      item.kind === 'image'
        ? await createThumbnailUrl(file, 360)
        : await createVideoThumbnailUrl(file, 360);

    if (!url) return null;
    if (disposed) {
      URL.revokeObjectURL(url);
      return null;
    }
    thumbUrls.set(cacheKey, url);
    return url;
  };

  const renderFolders = () => {
    activeCleanup?.();
    activeCleanup = null;
    imageCache.clear();
    container.replaceChildren();

    const wrapper = el('div', 'mx-auto max-w-[1400px] p-5');
    const toolbar = el('div', 'mb-3 flex flex-wrap items-center justify-between gap-3');

    const title = el('h2', 'm-0 text-[1.1rem] font-semibold');
    const syncTitle = () => {
      title.textContent = `${library.rootName} (${activeCollections.length})`;
    };
    syncTitle();

    const rightTools = el('div', 'flex flex-wrap items-center gap-2');

    const sortSelect = el(
      'select',
      'cursor-pointer rounded-lg border border-border bg-surface px-2.5 py-1.5 text-[0.85rem] text-text outline-none focus:border-accent',
    );
    sortSelect.setAttribute('aria-label', 'Sort folders');
    for (const opt of [
      { value: 'name-asc', label: 'Name (A–Z)' },
      { value: 'name-desc', label: 'Name (Z–A)' },
      { value: 'items', label: 'Most Items' },
    ] satisfies { value: SortMode; label: string }[]) {
      const o = el('option', '', opt.label);
      o.value = opt.value;
      sortSelect.append(o);
    }
    sortSelect.value = sortMode;

    const search = el(
      'input',
      'min-w-[200px] rounded-lg border border-border bg-surface px-3 py-1.5 text-[0.9rem] text-text outline-none focus:border-accent',
    );
    search.type = 'search';
    search.placeholder = 'Filter folders...';
    search.setAttribute('aria-label', 'Filter folders');

    rightTools.append(sortSelect, search);
    toolbar.append(title, rightTools);

    if (activeCollections.length === 0) {
      const empty = el(
        'p',
        'mt-16 text-center text-sm text-muted',
        'No photos or videos found in the loaded folders.',
      );
      wrapper.append(toolbar, empty);
      container.append(wrapper);
      return;
    }

    const tagFilterBar = el('div', 'mb-4 hidden flex-wrap items-center gap-1.5');
    const noMatchMsg = el(
      'p',
      'mt-12 hidden text-center text-sm text-muted',
      'No folders match your search or selected tags.',
    );
    const grid = el('div', 'grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-4');
    wrapper.append(toolbar, tagFilterBar, grid, noMatchMsg);
    container.append(wrapper);

    interface CardEntry {
      node: HTMLElement;
      col: MediaCollection;
      displayName: string;
      coverWrap: HTMLElement;
      badgeRow: HTMLElement;
      tags: string[];
    }

    const cards = new Map<HTMLElement, CardEntry>();

    const sortCardsInDom = () => {
      const sorted = [...cards.values()].sort((a, b) => {
        if (sortMode === 'name-desc') return compareNatural(b.displayName, a.displayName);
        if (sortMode === 'items') return b.col.items.length - a.col.items.length;
        return compareNatural(a.displayName, b.displayName);
      });
      for (const entry of sorted) grid.append(entry.node);
    };

    const renderAllCardTagBadges = () => {
      for (const entry of cards.values()) {
        renderTagBadges(entry.badgeRow, entry.tags, {
          selectedTags,
          onTagClick: (tag) => {
            if (selectedTags.has(tag)) selectedTags.delete(tag);
            else selectedTags.add(tag);
            syncTagFilters();
            applyFilters();
          },
        });
      }
    };

    const applyFilters = () => {
      const q = search.value.trim().toLowerCase();
      let visibleCount = 0;
      for (const [node, entry] of cards.entries()) {
        const matchesName =
          q.length === 0 ||
          entry.displayName.toLowerCase().includes(q) ||
          entry.col.name.toLowerCase().includes(q);
        const matchesTags = matchesSelectedTags(entry.tags, selectedTags);
        const show = matchesName && matchesTags;
        node.classList.toggle('hidden', !show);
        node.classList.toggle('flex', show);
        if (show) visibleCount++;
      }
      noMatchMsg.classList.toggle('hidden', visibleCount > 0 || cards.size === 0);
    };

    const syncTagFilters = () => {
      renderTagFilterBar(
        tagFilterBar,
        [...cards.values()].map((c) => c.tags),
        selectedTags,
        () => {
          syncTagFilters();
          renderAllCardTagBadges();
          applyFilters();
        },
      );
      renderAllCardTagBadges();
    };

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const cardNode = entry.target as HTMLElement;
          observer.unobserve(cardNode);

          const match = cards.get(cardNode);
          if (!match) continue;

          const coverItem = match.col.items.find((i) => i.kind === 'image') ?? match.col.items[0];
          if (!coverItem) continue;

          const key = `cover::${match.col.id}`;
          void generateThumb(coverItem, key).then((url) => {
            if (disposed || !cards.has(cardNode)) return;
            if (!url) {
              match.coverWrap.replaceChildren(createVideoFallbackTile(coverItem.name));
              return;
            }
            const img = el('img', 'h-full w-full object-cover');
            img.src = url;
            img.alt = match.displayName;
            img.loading = 'lazy';
            match.coverWrap.replaceChildren(img);
          });
        }
      },
      { rootMargin: '200px' },
    );

    for (const col of activeCollections) {
      const displayName = getCollectionDisplayName(col.id, col.name);
      const card = el(
        'div',
        'group/card relative flex flex-col overflow-hidden rounded-[10px] border border-border bg-surface transition-[transform,border-color] duration-150 ease-out hover:-translate-y-0.5 hover:border-accent',
      );

      const openCardBtn = el(
        'button',
        'flex flex-1 cursor-pointer flex-col border-0 bg-transparent p-0 text-left text-inherit',
      );
      openCardBtn.type = 'button';

      const coverWrap = el(
        'div',
        'flex aspect-square w-full items-center justify-center overflow-hidden bg-[#0b0b0e]',
      );
      coverWrap.append(el('div', 'text-xs text-muted', 'Loading...'));

      const meta = el('div', 'flex w-full flex-col gap-0.5 px-3 pt-2.5 pb-1.5');
      const name = el('div', 'truncate text-[0.88rem] font-semibold', displayName);
      name.title = displayName;
      const counts = el('div', 'text-xs text-muted', formatCollectionCounts(col.items));
      meta.append(name, counts);

      openCardBtn.append(coverWrap, meta);
      openCardBtn.addEventListener('click', () => renderAlbum(col));

      const tags = getCollectionTags(col.id);
      const badgeRow = el('div', 'flex flex-wrap gap-1 px-3 pb-2.5');

      const removeBtn = el(
        'button',
        'absolute top-2 right-2 flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border border-border bg-bg/85 pb-px text-accent-fgase leading-none text-text opacity-100 backdrop-blur-xs transition-opacity hover:border-red-400 hover:bg-red-500/90 hover:text-white focus-visible:opacity-100 sm:opacity-0 sm:group-hover/card:opacity-100',
        '×',
      );
      removeBtn.type = 'button';
      removeBtn.title = `Remove "${displayName}"`;
      removeBtn.setAttribute('aria-label', `Remove ${displayName} from gallery`);
      removeBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        observer.unobserve(card);
        cards.delete(card);
        card.remove();

        const coverKey = `cover::${col.id}`;
        const coverUrl = thumbUrls.get(coverKey);
        if (coverUrl) {
          URL.revokeObjectURL(coverUrl);
          thumbUrls.delete(coverKey);
        }

        activeCollections = activeCollections.filter((c) => c.id !== col.id);
        syncTitle();
        syncTagFilters();
        applyFilters();
        callbacks.onRemoveCollection(col.id);
      });

      card.append(openCardBtn, badgeRow, removeBtn);
      grid.append(card);
      cards.set(card, { node: card, col, displayName, coverWrap, badgeRow, tags });
      observer.observe(card);
    }

    sortCardsInDom();
    syncTagFilters();
    applyFilters();

    const onSearch = () => applyFilters();
    const onSort = () => {
      sortMode = sortSelect.value as SortMode;
      sortCardsInDom();
    };
    search.addEventListener('input', onSearch);
    sortSelect.addEventListener('change', onSort);

    activeCleanup = () => {
      observer.disconnect();
      search.removeEventListener('input', onSearch);
      sortSelect.removeEventListener('change', onSort);
    };
  };

  const renderAlbum = (col: MediaCollection) => {
    activeCleanup?.();
    activeCleanup = null;
    imageCache.clear();
    container.replaceChildren();

    let filter: MediaFilter = 'all';
    let isModalOpen = false;

    const wrapper = el('div', 'mx-auto max-w-[1400px] p-5');
    const toolbar = el('div', 'mb-5 flex flex-wrap items-center gap-3');

    const backBtn = el('button', BTN_GHOST, '← Folders');
    backBtn.type = 'button';
    backBtn.addEventListener('click', renderFolders);

    const heading = el(
      'h2',
      'm-0 flex-1 truncate text-[1.05rem] font-semibold',
      getCollectionDisplayName(col.id, col.name),
    );

    const filterBar = el('div', 'flex gap-1 rounded-lg border border-border bg-surface p-1');
    const filterButtons: { value: MediaFilter; btn: HTMLButtonElement }[] = [];

    const albumSettingsBtn = el('button', BTN_GHOST, 'Settings');
    albumSettingsBtn.type = 'button';
    albumSettingsBtn.setAttribute('aria-haspopup', 'dialog');

    const grid = el('div', 'grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-2.5');
    const emptyMsg = el(
      'p',
      'mt-12 hidden text-center text-sm text-muted',
      'No items match this filter.',
    );

    // Album settings modal (display name + tags)
    const modalBackdrop = el(
      'div',
      'fixed inset-0 z-30 hidden items-center justify-center bg-black/65 p-4 backdrop-blur-xs',
    );
    const modalPanel = el(
      'div',
      'w-full max-w-sm overflow-hidden rounded-xl border border-border bg-surface shadow-2xl',
    );
    modalPanel.setAttribute('role', 'dialog');
    modalPanel.setAttribute('aria-modal', 'true');
    modalPanel.setAttribute('aria-labelledby', 'album-settings-title');

    const modalHeader = el(
      'div',
      'flex items-center justify-between border-b border-border px-4 py-3',
    );
    const modalTitle = el('h3', 'm-0 text-[0.95rem] font-semibold', 'Album Settings');
    modalTitle.id = 'album-settings-title';
    const modalCloseBtn = el(
      'button',
      'flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-transparent bg-transparent pb-px text-lg leading-none text-muted hover:bg-border hover:text-text',
      '×',
    );
    modalCloseBtn.type = 'button';
    modalCloseBtn.setAttribute('aria-label', 'Close settings');
    modalHeader.append(modalTitle, modalCloseBtn);

    const modalBody = el('div', 'flex flex-col gap-5 p-4');

    const nameEditor = createDisplayNameEditor(
      col.name,
      () => getCustomCollectionName(col.id),
      (custom) => {
        setCollectionDisplayName(col.id, custom);
        heading.textContent = custom || col.name;
      },
    );

    const tagsEditor = createTagsEditor(
      () => getCollectionTags(col.id),
      (tags) => setCollectionTags(col.id, tags),
    );

    modalBody.append(nameEditor.row, tagsEditor.row);

    const modalFooter = el('div', 'flex justify-end border-t border-border px-4 py-3');
    const modalDoneBtn = el('button', BTN_PRIMARY, 'Done');
    modalDoneBtn.type = 'button';
    modalFooter.append(modalDoneBtn);

    modalPanel.append(modalHeader, modalBody, modalFooter);
    modalBackdrop.append(modalPanel);

    const setModalOpen = (open: boolean) => {
      isModalOpen = open;
      modalBackdrop.classList.toggle('hidden', !open);
      modalBackdrop.classList.toggle('flex', open);
      if (open) {
        nameEditor.sync();
        tagsEditor.sync();
        modalCloseBtn.focus();
      } else {
        albumSettingsBtn.focus();
      }
    };

    albumSettingsBtn.addEventListener('click', () => setModalOpen(true));
    modalCloseBtn.addEventListener('click', () => setModalOpen(false));
    modalDoneBtn.addEventListener('click', () => {
      nameEditor.commit();
      tagsEditor.commit();
      setModalOpen(false);
    });
    modalBackdrop.addEventListener('click', (ev) => {
      if (ev.target === modalBackdrop) setModalOpen(false);
    });

    const onKeyDown = (ev: KeyboardEvent) => {
      if (isModalOpen && ev.key === 'Escape') setModalOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);

    let observer: IntersectionObserver | null = null;

    const getVisibleItems = (): MediaItem[] =>
      filter === 'all' ? col.items : col.items.filter((i) => i.kind === filter);

    const syncFilterButtons = () => {
      for (const entry of filterButtons) {
        const isActive = entry.value === filter;
        entry.btn.setAttribute('aria-pressed', String(isActive));
        entry.btn.className = isActive
          ? 'cursor-pointer rounded-md bg-stageccent px-2.5 py-1 text-xs font-medium text-[#0b0b0e]'
          : 'cursor-pointer rounded-md bg-transparent px-2.5 py-1 text-xs font-medium text-muted hover:text-text';
      }
    };

    const populateGrid = () => {
      observer?.disconnect();
      grid.replaceChildren();
      syncFilterButtons();

      const items = getVisibleItems();
      emptyMsg.classList.toggle('hidden', items.length > 0);
      if (items.length === 0) return;

      const tileMap = new Map<HTMLElement, { item: MediaItem; mediaBox: HTMLElement }>();

      observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            const tile = entry.target as HTMLElement;
            observer?.unobserve(tile);

            const match = tileMap.get(tile);
            if (!match) continue;

            const key = `${col.id}::${match.item.path}`;
            void generateThumb(match.item, key).then((url) => {
              if (disposed || !tileMap.has(tile)) return;
              if (!url) {
                match.mediaBox.replaceChildren(createVideoFallbackTile(match.item.name));
                return;
              }
              const img = el('img', 'h-full w-full object-cover');
              img.src = url;
              img.alt = match.item.name;
              img.loading = 'lazy';
              match.mediaBox.replaceChildren(img);
            });
          }
        },
        { rootMargin: '250px' },
      );

      items.forEach((item, index) => {
        const tile = el(
          'button',
          'group relative aspect-square cursor-pointer overflow-hidden rounded-lg border border-border bg-[#0b0b0e] p-0 hover:border-accent',
        );
        tile.type = 'button';
        tile.title = item.name;
        tile.setAttribute('aria-label', item.name);

        const mediaBox = el('div', 'flex h-full w-full items-center justify-center');
        if (item.kind === 'video') {
          mediaBox.append(createVideoFallbackTile(item.name));
        } else {
          mediaBox.append(el('div', 'text-[0.7rem] text-muted', 'Loading...'));
        }
        tile.append(mediaBox);

        if (item.kind === 'video') {
          const badge = el(
            'span',
            'pointer-events-none absolute right-1.5 bottom-1.5 rounded bg-black/75 px-1.5 py-0.5 text-[0.65rem] font-semibold text-white',
            '▶ VIDEO',
          );
          tile.append(badge);
        }

        tile.addEventListener('click', () => {
          void openViewer(col, items, index);
        });

        grid.append(tile);
        tileMap.set(tile, { item, mediaBox });
        observer?.observe(tile);
      });
    };

    const filters: { value: MediaFilter; label: string }[] = [
      { value: 'all', label: 'All' },
      { value: 'image', label: 'Photos' },
      { value: 'video', label: 'Videos' },
    ];

    for (const f of filters) {
      const btn = el('button', '', f.label);
      btn.type = 'button';
      btn.addEventListener('click', () => {
        filter = f.value;
        populateGrid();
      });
      filterButtons.push({ value: f.value, btn });
      filterBar.append(btn);
    }

    toolbar.append(backBtn, heading, filterBar, albumSettingsBtn);
    wrapper.append(toolbar, grid, emptyMsg, modalBackdrop);
    container.append(wrapper);

    populateGrid();

    activeCleanup = () => {
      observer?.disconnect();
      window.removeEventListener('keydown', onKeyDown);
    };
  };

  const openViewer = async (col: MediaCollection, items: MediaItem[], startIndex: number) => {
    activeCleanup?.();
    activeCleanup = null;
    imageCache.clear();
    container.replaceChildren();

    let currentIndex = startIndex;
    let renderToken = 0;
    let activeVideoUrl: string | null = null;
    let activeVideoEl: HTMLVideoElement | null = null;
    let infoOpen = false;
    let lastLoadedFile: File | null = null;
    let lastDimensions = '';

    const releaseActiveVideo = () => {
      if (activeVideoEl) {
        activeVideoEl.pause();
        activeVideoEl.removeAttribute('src');
        activeVideoEl.load();
        activeVideoEl = null;
      }
      if (activeVideoUrl) {
        URL.revokeObjectURL(activeVideoUrl);
        activeVideoUrl = null;
      }
    };

    const viewer = el('div', 'fixed inset-0 z-20 flex flex-col bg-[#0a0a0c]');

    const bar = el('div', 'flex items-center gap-2 border-b border-border bg-bg/95 px-3 py-2');
    const backBtn = el('button', BTN_GHOST, '← Album');
    backBtn.type = 'button';
    const titleEl = el('div', 'flex-1 truncate text-[0.9rem] font-semibold');
    const counter = el('span', 'text-xs text-muted tabular-nums');
    const infoBtn = el('button', BTN_GHOST, 'Info');
    infoBtn.type = 'button';
    const fsBtn = el('button', BTN_GHOST, 'Fullscreen');
    fsBtn.type = 'button';
    bar.append(backBtn, titleEl, counter, infoBtn, fsBtn);

    const body = el('div', 'relative flex flex-1 overflow-hidden');

    const stage = el('div', 'relative flex flex-1 items-center justify-center overflow-hidden p-2');

    const zoomPan = createZoomPan(stage, () => !activeVideoEl);

    const prevBtn = el(
      'button',
      'absolute top-1/2 left-3 z-10 flex h-10 w-10 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-border bg-bg/80 text-lg text-text backdrop-blur-xs hover:border-accent disabled:cursor-default disabled:opacity-30',
      '‹',
    );
    prevBtn.type = 'button';
    prevBtn.setAttribute('aria-label', 'Previous item');

    const nextBtn = el(
      'button',
      'absolute top-1/2 right-3 z-10 flex h-10 w-10 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-border bg-bg/80 text-lg text-text backdrop-blur-xs hover:border-accent disabled:cursor-default disabled:opacity-30',
      '›',
    );
    nextBtn.type = 'button';
    nextBtn.setAttribute('aria-label', 'Next item');

    const mediaSlot = el('div', 'flex h-full w-full items-center justify-center');
    stage.append(mediaSlot, prevBtn, nextBtn);

    const infoPanel = el(
      'aside',
      'hidden w-72 shrink-0 flex-col gap-2 overflow-y-auto border-l border-border bg-surface p-4',
    );
    const infoHeader = el('div', 'flex items-center justify-between pb-1');
    infoHeader.append(el('h3', 'm-0 text-sm font-semibold', 'Details'));
    const infoList = el('div', 'flex flex-col');
    const shortcutsHint = el('p', 'mt-auto pt-3 text-[0.7rem] leading-relaxed text-muted');
    infoPanel.append(infoHeader, infoList, shortcutsHint);

    body.append(stage, infoPanel);
    viewer.append(bar, body);
    container.append(viewer);

    const refreshInfoPanel = async () => {
      if (!infoOpen) return;
      const item = items[currentIndex];
      const file = lastLoadedFile;
      if (!item || !file) return;

      const token = renderToken;
      infoList.replaceChildren();
      addInfoRow(infoList, 'Name', item.name);
      addInfoRow(infoList, 'Type', item.kind === 'image' ? 'Image' : 'Video');
      addInfoRow(infoList, 'Size', formatFileSize(file.size));
      if (lastDimensions) {
        addInfoRow(infoList, item.kind === 'image' ? 'Dimensions' : 'Details', lastDimensions);
      }
      addInfoRow(infoList, 'Modified', new Date(file.lastModified).toLocaleString());

      shortcutsHint.textContent =
        item.kind === 'video'
          ? 'Video shortcuts: Space play/pause · M mute · J/L or Shift+←/→ seek ±5s · ←/→ switch item · F fullscreen'
          : 'Image shortcuts: Double-click or Ctrl+scroll to zoom · 0 reset zoom · ←/→ switch item · F fullscreen';

      if (item.kind === 'image') {
        try {
          const exif = (await parseExif(file, [
            'DateTimeOriginal',
            'Make',
            'Model',
            'ExposureTime',
            'FNumber',
            'ISO',
            'FocalLength',
          ])) as BasicExif | undefined;

          if (!exif || token !== renderToken || disposed) return;
          if (exif.DateTimeOriginal instanceof Date) {
            addInfoRow(infoList, 'Taken', exif.DateTimeOriginal.toLocaleString());
          }
          const camera = [exif.Make, exif.Model].filter(Boolean).join(' ').trim();
          if (camera) addInfoRow(infoList, 'Camera', camera);
          if (exif.FocalLength) addInfoRow(infoList, 'Focal', `${exif.FocalLength} mm`);
          if (exif.FNumber) addInfoRow(infoList, 'Aperture', `f/${exif.FNumber}`);
          if (exif.ExposureTime) addInfoRow(infoList, 'Shutter', formatExposure(exif.ExposureTime));
          if (exif.ISO) addInfoRow(infoList, 'ISO', String(exif.ISO));
        } catch {
          // EXIF isn't present on all image formats; ignore gracefully
        }
      }
    };

    const preloadAdjacentImages = (idx: number) => {
      for (const target of [idx - 1, idx + 1]) {
        const neighbor = items[target];
        if (neighbor?.kind !== 'image') continue;
        const key = `${col.id}::${neighbor.path}`;
        if (imageCache.get(key)) continue;
        void neighbor.getFile().then((file) => {
          if (!disposed) imageCache.set(key, file);
        });
      }
    };

    const renderCurrent = async () => {
      const token = ++renderToken;
      releaseActiveVideo();
      zoomPan.reset();
      zoomPan.setTarget(null);
      lastLoadedFile = null;
      lastDimensions = '';

      const item = items[currentIndex];
      if (!item) return;

      titleEl.textContent = item.name;
      counter.textContent = `${currentIndex + 1} / ${items.length}`;
      prevBtn.disabled = currentIndex === 0;
      nextBtn.disabled = currentIndex >= items.length - 1;

      const file = await item.getFile();
      if (token !== renderToken || disposed) return;
      lastLoadedFile = file;

      if (item.kind === 'image') {
        const key = `${col.id}::${item.path}`;
        const url = imageCache.set(key, file);
        const img = el('img', 'max-h-full max-w-full object-contain select-none');
        img.alt = item.name;
        img.draggable = false;
        img.addEventListener('load', () => {
          if (token !== renderToken) return;
          lastDimensions = `${img.naturalWidth} × ${img.naturalHeight}`;
          void refreshInfoPanel();
        });
        img.src = url;
        mediaSlot.replaceChildren(img);
        zoomPan.setTarget(img);
        preloadAdjacentImages(currentIndex);
      } else {
        const url = URL.createObjectURL(file);
        activeVideoUrl = url;
        const video = el('video', 'max-h-full max-w-full bg-black outline-none');
        video.controls = true;
        video.autoplay = true;
        video.playsInline = true;
        video.addEventListener('loadedmetadata', () => {
          if (token !== renderToken) return;
          const res = `${video.videoWidth} × ${video.videoHeight}`;
          const dur = formatDuration(video.duration);
          lastDimensions = dur ? `${res} · ${dur}` : res;
          void refreshInfoPanel();
        });
        video.src = url;
        activeVideoEl = video;
        mediaSlot.replaceChildren(video);
      }

      void refreshInfoPanel();
    };

    const goPrev = () => {
      if (currentIndex > 0) {
        currentIndex--;
        void renderCurrent();
      }
    };

    const goNext = () => {
      if (currentIndex < items.length - 1) {
        currentIndex++;
        void renderCurrent();
      }
    };

    const seekVideo = (deltaSeconds: number) => {
      const video = activeVideoEl;
      if (!video) return;
      const duration = Number.isFinite(video.duration) ? video.duration : Infinity;
      video.currentTime = Math.min(duration, Math.max(0, video.currentTime + deltaSeconds));
    };

    const toggleInfo = () => {
      infoOpen = !infoOpen;
      infoPanel.classList.toggle('hidden', !infoOpen);
      infoPanel.classList.toggle('flex', infoOpen);
      void refreshInfoPanel();
    };

    const toggleFullscreen = async () => {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await viewer.requestFullscreen();
      }
    };

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.ctrlKey || ev.metaKey) return;

      if (ev.key === 'Escape') {
        if (infoOpen) toggleInfo();
        else renderAlbum(col);
        return;
      }

      if (activeVideoEl) {
        if (ev.key === ' ') {
          ev.preventDefault();
          if (activeVideoEl.paused) void activeVideoEl.play();
          else activeVideoEl.pause();
          return;
        }
        if (ev.key.toLowerCase() === 'm') {
          activeVideoEl.muted = !activeVideoEl.muted;
          return;
        }
        if (ev.key.toLowerCase() === 'j' || (ev.shiftKey && ev.key === 'ArrowLeft')) {
          ev.preventDefault();
          seekVideo(-5);
          return;
        }
        if (ev.key.toLowerCase() === 'l' || (ev.shiftKey && ev.key === 'ArrowRight')) {
          ev.preventDefault();
          seekVideo(5);
          return;
        }
      }

      if (ev.key === 'ArrowLeft') {
        goPrev();
      } else if (ev.key === 'ArrowRight') {
        goNext();
      } else if (ev.key.toLowerCase() === 'f') {
        void toggleFullscreen();
      }
    };

    backBtn.addEventListener('click', () => renderAlbum(col));
    prevBtn.addEventListener('click', goPrev);
    nextBtn.addEventListener('click', goNext);
    infoBtn.addEventListener('click', toggleInfo);
    fsBtn.addEventListener('click', () => void toggleFullscreen());
    window.addEventListener('keydown', onKeyDown);

    activeCleanup = () => {
      renderToken++;
      zoomPan.destroy();
      releaseActiveVideo();
      window.removeEventListener('keydown', onKeyDown);
      if (document.fullscreenElement === viewer) {
        void document.exitFullscreen();
      }
    };

    await renderCurrent();
  };

  if (callbacks.initialCollectionId) {
    const target = activeCollections.find((c) => c.id === callbacks.initialCollectionId);
    if (target) {
      renderAlbum(target);
    } else {
      renderFolders();
    }
  } else {
    renderFolders();
  }

  return () => {
    disposed = true;
    activeCleanup?.();
    imageCache.clear();
    for (const url of thumbUrls.values()) {
      URL.revokeObjectURL(url);
    }
    thumbUrls.clear();
  };
}

export const photosSection: GallerySection = {
  type: 'photos',
  label: 'Photos & Videos',
  description: 'Album grid with simple image & video viewer.',
  mount: mountPhotosSection,
};
