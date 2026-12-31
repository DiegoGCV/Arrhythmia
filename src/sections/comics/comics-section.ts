import { compareNatural, createThumbnailUrl, ObjectUrlCache } from '../../core/image-utils';
import {
  deleteProgress,
  getCollectionDisplayName,
  getCollectionTags,
  getCustomCollectionName,
  getProgress,
  saveProgress,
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
import { createThemeSelector } from '../../core/theme';
import type {
  GallerySection,
  LoadedLibrary,
  MediaCollection,
  ReadingProgress,
  SectionCallbacks,
} from '../../core/types';
import { createZoomPan } from '../../core/zoom-pan';

type ViewMode = 'single' | 'double' | 'webtoon';
type Direction = 'ltr' | 'rtl';
type FitMode = 'height' | 'width';
type ReadStatus = 'unread' | 'reading' | 'done';
type StatusFilter = 'all' | ReadStatus;
type SortMode = 'name-asc' | 'name-desc' | 'recent' | 'pages' | 'progress';

interface ReaderPrefs {
  viewMode: ViewMode;
  direction: Direction;
  fitMode: FitMode;
}

const PREFS_KEY = 'local-gallery-reader-prefs';

const BTN_GHOST =
  'cursor-pointer rounded-[7px] border border-border bg-transparent px-3 py-1.5 text-[0.85rem] font-medium text-text hover:border-accent';
const BTN_PRIMARY =
  'cursor-pointer rounded-[7px] border border-transparent bg-accent px-3.5 py-1.5 text-[0.85rem] font-medium text-accent-fg hover:brightness-110';

const READER_IMG_CLASS = [
  'h-auto',
  'group-data-[fit=height]:max-h-[calc(100vh-96px)]',
  'group-data-[fit=height]:w-auto',
  'group-data-[fit=height]:object-contain',
  'group-data-[fit=width]:max-w-[1200px]',
  'group-data-[mode=single]:group-data-[fit=height]:max-w-full',
  'group-data-[mode=double]:group-data-[fit=height]:max-w-[50%]',
  'group-data-[mode=single]:group-data-[fit=width]:w-full',
  'group-data-[mode=double]:group-data-[fit=width]:w-1/2',
].join(' ');

function filterImageCollections(collections: MediaCollection[]): MediaCollection[] {
  return collections
    .map((col) => {
      const images = col.items.filter((item) => item.kind === 'image');
      if (images.length === 0) return null;
      return images.length === col.items.length ? col : { ...col, items: images };
    })
    .filter((col): col is MediaCollection => col !== null);
}

function getReadStatus(progress: ReadingProgress | undefined, totalPages: number): ReadStatus {
  if (!progress || totalPages === 0) return 'unread';
  if (progress.completed || progress.pageIndex >= totalPages - 1) return 'done';
  return 'reading';
}

function getProgressPct(progress: ReadingProgress | undefined, totalPages: number): number {
  if (!progress || totalPages === 0) return 0;
  if (progress.completed) return 100;
  return Math.min(100, Math.round(((progress.pageIndex + 1) / totalPages) * 100));
}

function applyStatusBadge(badge: HTMLElement, status: ReadStatus): void {
  if (status === 'done') {
    badge.textContent = 'Done';
    badge.className =
      'absolute top-2 left-2 rounded-full bg-emerald-500/90 px-2 py-0.5 text-[0.65rem] font-semibold text-[#0b0b0e]';
  } else if (status === 'reading') {
    badge.textContent = 'Reading';
    badge.className =
      'absolute top-2 left-2 rounded-full bg-accent px-2 py-0.5 text-[0.65rem] font-semibold text-accent-fg';
  } else {
    badge.textContent = 'Unread';
    badge.className =
      'absolute top-2 left-2 rounded-full border border-border bg-bg/85 px-2 py-0.5 text-[0.65rem] font-medium text-muted backdrop-blur-xs';
  }
}

function loadPrefs(): ReaderPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ReaderPrefs>;
      return {
        viewMode:
          parsed.viewMode === 'double' || parsed.viewMode === 'webtoon'
            ? parsed.viewMode
            : 'single',
        direction: parsed.direction === 'rtl' ? 'rtl' : 'ltr',
        fitMode: parsed.fitMode === 'width' ? 'width' : 'height',
      };
    }
  } catch {
    // Ignore storage errors
  }
  return { viewMode: 'single', direction: 'ltr', fitMode: 'height' };
}

function savePrefs(prefs: ReaderPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage errors
  }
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

interface SegmentOption<T extends string> {
  value: T;
  label: string;
}

function createSegmentedSetting<T extends string>(
  label: string,
  description: string,
  options: SegmentOption<T>[],
  getValue: () => T,
  onChange: (value: T) => void,
): { row: HTMLElement; sync: () => void } {
  const row = el('div', 'flex flex-col gap-2');
  const labelWrap = el('div', 'flex flex-col gap-0.5');
  labelWrap.append(el('div', 'text-sm font-medium text-text', label));
  labelWrap.append(el('div', 'text-xs text-muted', description));

  const group = el('div', 'grid grid-cols-2 gap-1.5 rounded-lg bg-bg p-1');
  const buttons: { value: T; btn: HTMLButtonElement }[] = [];

  const sync = () => {
    const active = getValue();
    for (const entry of buttons) {
      const isActive = entry.value === active;
      entry.btn.setAttribute('aria-pressed', String(isActive));
      entry.btn.className = isActive
        ? 'cursor-pointer rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-accent-fg'
        : 'cursor-pointer rounded-md bg-transparent px-3 py-1.5 text-sm font-medium text-muted hover:text-text';
    }
  };

  for (const opt of options) {
    const btn = el('button', '', opt.label);
    btn.type = 'button';
    btn.addEventListener('click', () => {
      onChange(opt.value);
      sync();
    });
    buttons.push({ value: opt.value, btn });
    group.append(btn);
  }

  sync();
  row.append(labelWrap, group);
  return { row, sync };
}

function mountComicsSection(
  container: HTMLElement,
  library: LoadedLibrary,
  callbacks: SectionCallbacks,
): () => void {
  const prefs = loadPrefs();
  const coverUrls = new Map<string, string>();
  const readerCache = new ObjectUrlCache(18);
  const selectedTags = new Set<string>();
  if (callbacks.initialTag) selectedTags.add(callbacks.initialTag);

  let statusFilter: StatusFilter = 'all';
  let sortMode: SortMode = 'name-asc';
  let activeCollections = filterImageCollections(library.collections);
  let activeCleanup: (() => void) | null = null;
  let disposed = false;

  const renderLibrary = () => {
    activeCleanup?.();
    activeCleanup = null;
    readerCache.clear();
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
    sortSelect.setAttribute('aria-label', 'Sort comics');
    const sortOptions: { value: SortMode; label: string }[] = [
      { value: 'name-asc', label: 'Name (A–Z)' },
      { value: 'name-desc', label: 'Name (Z–A)' },
      { value: 'recent', label: 'Recently Read' },
      { value: 'pages', label: 'Most Pages' },
      { value: 'progress', label: 'Progress' },
    ];
    for (const opt of sortOptions) {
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
    search.placeholder = 'Filter comics...';
    search.setAttribute('aria-label', 'Filter comics');

    rightTools.append(sortSelect, search);
    toolbar.append(title, rightTools);

    if (activeCollections.length === 0) {
      const empty = el(
        'p',
        'mt-16 text-center text-sm text-muted',
        'No image files found in the loaded folders. Videos, PDFs, and non-image files are ignored here.',
      );
      wrapper.append(toolbar, empty);
      container.append(wrapper);
      return;
    }

    const filterRow = el('div', 'mb-3 flex flex-wrap items-center gap-2');
    const statusBar = el('div', 'flex gap-1 rounded-lg border border-border bg-surface p-1');
    const statusBtns: { value: StatusFilter; btn: HTMLButtonElement }[] = [];

    const syncStatusButtons = () => {
      for (const entry of statusBtns) {
        const active = entry.value === statusFilter;
        entry.btn.setAttribute('aria-pressed', String(active));
        entry.btn.className = active
          ? 'cursor-pointer rounded-md bg-accent px-2.5 py-1 text-xs font-medium text-accent-fg'
          : 'cursor-pointer rounded-md bg-transparent px-2.5 py-1 text-xs font-medium text-muted hover:text-text';
      }
    };

    const statusDefs: { value: StatusFilter; label: string }[] = [
      { value: 'all', label: 'All' },
      { value: 'unread', label: 'Unread' },
      { value: 'reading', label: 'In Progress' },
      { value: 'done', label: 'Finished' },
    ];
    for (const def of statusDefs) {
      const btn = el('button', '', def.label);
      btn.type = 'button';
      btn.addEventListener('click', () => {
        statusFilter = def.value;
        syncStatusButtons();
        applyFilters();
      });
      statusBtns.push({ value: def.value, btn });
      statusBar.append(btn);
    }
    syncStatusButtons();

    const tagFilterBar = el('div', 'hidden flex-wrap items-center gap-1.5');
    filterRow.append(statusBar, tagFilterBar);

    const noMatchMsg = el(
      'p',
      'mt-12 hidden text-center text-sm text-muted',
      'No comics match your search or filters.',
    );
    const grid = el('div', 'grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-4');
    wrapper.append(toolbar, filterRow, grid, noMatchMsg);
    container.append(wrapper);

    interface CardEntry {
      node: HTMLElement;
      col: MediaCollection;
      displayName: string;
      coverWrap: HTMLElement;
      badgeRow: HTMLElement;
      tags: string[];
      progress: ReadingProgress | undefined;
      status: ReadStatus;
    }

    const cards = new Map<HTMLElement, CardEntry>();

    const sortCardsInDom = () => {
      const sorted = [...cards.values()].sort((a, b) => {
        switch (sortMode) {
          case 'name-desc':
            return compareNatural(b.displayName, a.displayName);
          case 'recent':
            return (b.progress?.updatedAt ?? 0) - (a.progress?.updatedAt ?? 0);
          case 'pages':
            return b.col.items.length - a.col.items.length;
          case 'progress':
            return (
              getProgressPct(b.progress, b.col.items.length) -
              getProgressPct(a.progress, a.col.items.length)
            );
          default:
            return compareNatural(a.displayName, b.displayName);
        }
      });
      for (const entry of sorted) {
        grid.append(entry.node);
      }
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
        const matchesStatus = statusFilter === 'all' || entry.status === statusFilter;
        const show = matchesName && matchesTags && matchesStatus;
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
          const firstItem = match?.col.items[0];
          if (!match || !firstItem) continue;

          const existingUrl = coverUrls.get(match.col.id);
          if (existingUrl) {
            const img = el('img', 'h-full w-full object-cover');
            img.src = existingUrl;
            img.alt = match.displayName;
            img.loading = 'lazy';
            match.coverWrap.replaceChildren(img);
            continue;
          }

          void firstItem.getFile().then(async (file) => {
            if (disposed || !cards.has(cardNode)) return;
            const thumbUrl = await createThumbnailUrl(file, 360);
            if (disposed || !cards.has(cardNode)) {
              URL.revokeObjectURL(thumbUrl);
              return;
            }
            coverUrls.set(match.col.id, thumbUrl);
            const img = el('img', 'h-full w-full object-cover');
            img.src = thumbUrl;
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
        'flex aspect-2/3 w-full items-center justify-center overflow-hidden bg-stage',
      );
      coverWrap.append(el('div', 'text-xs text-muted', 'Loading...'));

      const meta = el('div', 'flex w-full flex-col gap-1 px-3 pt-2.5 pb-1.5');
      const name = el('div', 'truncate text-[0.88rem] font-semibold', displayName);
      name.title = displayName;
      const count = el('div', 'text-xs text-muted', `${col.items.length} pages`);

      const progressTrack = el('div', 'mt-1 h-[3px] overflow-hidden rounded-sm bg-border');
      const progressBar = el('div', 'h-full w-0 bg-accent');
      progressTrack.append(progressBar);

      meta.append(name, count, progressTrack);
      openCardBtn.append(coverWrap, meta);

      openCardBtn.addEventListener('click', () => {
        void openReader(col);
      });

      const statusBadge = el('span');
      applyStatusBadge(statusBadge, 'unread');

      const tags = getCollectionTags(col.id);
      const badgeRow = el('div', 'flex flex-wrap gap-1 px-3 pb-2.5');

      const removeBtn = el(
        'button',
        'absolute top-2 right-2 flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border border-border bg-bg/85 pb-px text-base leading-none text-text opacity-100 backdrop-blur-xs transition-opacity hover:border-red-400 hover:bg-red-500/90 hover:text-white focus-visible:opacity-100 sm:opacity-0 sm:group-hover/card:opacity-100',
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

        const coverUrl = coverUrls.get(col.id);
        if (coverUrl) {
          URL.revokeObjectURL(coverUrl);
          coverUrls.delete(col.id);
        }

        activeCollections = activeCollections.filter((c) => c.id !== col.id);
        syncTitle();
        syncTagFilters();
        applyFilters();
        callbacks.onRemoveCollection(col.id);
      });

      card.append(openCardBtn, statusBadge, badgeRow, removeBtn);
      grid.append(card);

      const entry: CardEntry = {
        node: card,
        col,
        displayName,
        coverWrap,
        badgeRow,
        tags,
        progress: undefined,
        status: 'unread',
      };
      cards.set(card, entry);
      observer.observe(card);

      void getProgress(col.id).then((saved) => {
        if (disposed || !cards.has(card)) return;
        entry.progress = saved;
        entry.status = getReadStatus(saved, col.items.length);
        applyStatusBadge(statusBadge, entry.status);
        if (saved && col.items.length > 0) {
          const pct = getProgressPct(saved, col.items.length);
          progressBar.style.width = `${pct}%`;
          count.textContent = saved.completed
            ? `Finished (${col.items.length} pages)`
            : `Page ${saved.pageIndex + 1} / ${col.items.length}`;
        }
        if (statusFilter !== 'all') applyFilters();
        if (sortMode === 'recent' || sortMode === 'progress') sortCardsInDom();
      });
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

  const openReader = async (col: MediaCollection) => {
    activeCleanup?.();
    activeCleanup = null;
    readerCache.clear();
    container.replaceChildren();

    const saved = await getProgress(col.id);
    if (disposed) return;

    let currentIndex = Math.min(Math.max(0, saved?.pageIndex ?? 0), col.items.length - 1);
    let isCompleted = saved?.completed ?? currentIndex >= col.items.length - 1;
    let renderToken = 0;
    let isSettingsOpen = false;
    let activeWebtoonObserver: IntersectionObserver | null = null;

    const reader = el('div', 'fixed inset-0 z-20 flex flex-col bg-stage');
    const bar = el('div', 'flex items-center gap-2 border-b border-border bg-bg/95 px-3 py-2');

    const backBtn = el('button', BTN_GHOST, '← Library');
    backBtn.type = 'button';

    const titleEl = el(
      'div',
      'flex-1 truncate text-[0.9rem] font-semibold',
      getCollectionDisplayName(col.id, col.name),
    );
    const controls = el('div', 'flex gap-1.5');

    const modeBtn = el('button', BTN_GHOST);
    modeBtn.type = 'button';
    const settingsBtn = el('button', BTN_GHOST, 'Settings');
    settingsBtn.type = 'button';
    settingsBtn.setAttribute('aria-haspopup', 'dialog');
    const fsBtn = el('button', BTN_GHOST, 'Fullscreen');
    fsBtn.type = 'button';

    controls.append(modeBtn, settingsBtn, fsBtn);
    bar.append(backBtn, titleEl, controls);

    const stage = el(
      'div',
      'group flex flex-1 items-start justify-center overflow-auto select-none data-[mode=webtoon]:flex-col data-[mode=webtoon]:items-center',
    );

    const zoomPan = createZoomPan(stage, () => !isSettingsOpen && prefs.viewMode !== 'webtoon');

    const footer = el('div', 'flex items-center gap-2 border-t border-border bg-bg/95 px-3 py-2');
    const prevBtn = el('button', BTN_GHOST, 'Prev');
    prevBtn.type = 'button';
    const slider = el('input', 'flex-1 accent-accent');
    slider.type = 'range';
    slider.min = '0';
    slider.max = String(Math.max(0, col.items.length - 1));
    slider.setAttribute('aria-label', 'Page selector');
    const pageLabel = el('span', 'min-w-[82px] text-center text-[0.8rem] text-muted tabular-nums');
    const nextBtn = el('button', BTN_GHOST, 'Next');
    nextBtn.type = 'button';

    footer.append(prevBtn, slider, pageLabel, nextBtn);

    // Reader settings modal
    const modalBackdrop = el(
      'div',
      'fixed inset-0 z-30 hidden items-center justify-center bg-black/65 p-4 backdrop-blur-xs',
    );
    const modalPanel = el(
      'div',
      'max-h-[90vh] w-full max-w-sm overflow-y-auto rounded-xl border border-border bg-surface shadow-2xl',
    );
    modalPanel.setAttribute('role', 'dialog');
    modalPanel.setAttribute('aria-modal', 'true');
    modalPanel.setAttribute('aria-labelledby', 'reader-settings-title');

    const modalHeader = el(
      'div',
      'flex items-center justify-between border-b border-border px-4 py-3',
    );
    const modalTitle = el('h3', 'm-0 text-[0.95rem] font-semibold', 'Reader Settings');
    modalTitle.id = 'reader-settings-title';
    const modalCloseBtn = el(
      'button',
      'flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-transparent bg-transparent pb-px text-lg leading-none text-muted hover:bg-border hover:text-text',
      '×',
    );
    modalCloseBtn.type = 'button';
    modalCloseBtn.setAttribute('aria-label', 'Close settings');
    modalHeader.append(modalTitle, modalCloseBtn);

    const modalBody = el('div', 'flex flex-col gap-5 p-4');

    const themeSelector = createThemeSelector();

    const directionSetting = createSegmentedSetting<Direction>(
      'Reading Direction',
      'Controls arrow keys, clicks, and double-page order.',
      [
        { value: 'ltr', label: 'LTR (Left → Right)' },
        { value: 'rtl', label: 'RTL (Right → Left)' },
      ],
      () => prefs.direction,
      (value) => {
        prefs.direction = value;
        savePrefs(prefs);
        void renderPage();
      },
    );

    const fitSetting = createSegmentedSetting<FitMode>(
      'Page Fit',
      'Double-click or Ctrl+scroll to zoom; press 0 to reset.',
      [
        { value: 'height', label: 'Fit Height' },
        { value: 'width', label: 'Fit Width' },
      ],
      () => prefs.fitMode,
      (value) => {
        prefs.fitMode = value;
        savePrefs(prefs);
        zoomPan.reset();
        syncButtons();
      },
    );

    const nameEditor = createDisplayNameEditor(
      col.name,
      () => getCustomCollectionName(col.id),
      (custom) => {
        setCollectionDisplayName(col.id, custom);
        titleEl.textContent = custom || col.name;
      },
    );

    const tagsEditor = createTagsEditor(
      () => getCollectionTags(col.id),
      (tags) => setCollectionTags(col.id, tags),
    );

    const progressActions = el('div', 'flex flex-col gap-2 border-t border-border pt-4');
    progressActions.append(el('div', 'text-sm font-medium text-text', 'Reading Status'));
    const progressBtnRow = el('div', 'grid grid-cols-2 gap-2');
    const markReadBtn = el('button', `${BTN_GHOST} text-xs`, 'Mark as Read');
    markReadBtn.type = 'button';
    const resetProgBtn = el('button', `${BTN_GHOST} text-xs`, 'Reset Progress');
    resetProgBtn.type = 'button';
    const progressStatus = el('div', 'min-h-3.5 text-[0.7rem] text-muted');
    progressBtnRow.append(markReadBtn, resetProgBtn);
    progressActions.append(progressBtnRow, progressStatus);

    markReadBtn.addEventListener('click', () => {
      isCompleted = true;
      currentIndex = col.items.length - 1;
      void saveProgress(col.id, currentIndex, true);
      progressStatus.textContent = 'Marked as finished.';
      void renderPage();
    });

    resetProgBtn.addEventListener('click', () => {
      isCompleted = false;
      currentIndex = 0;
      void deleteProgress(col.id);
      progressStatus.textContent = 'Progress reset to unread.';
      slider.value = '0';
      void renderPage(false);
    });

    modalBody.append(
      themeSelector.row,
      directionSetting.row,
      fitSetting.row,
      nameEditor.row,
      tagsEditor.row,
      progressActions,
    );

    const modalFooter = el(
      'div',
      'flex items-center justify-between border-t border-border px-4 py-3',
    );
    modalFooter.append(el('span', 'text-xs text-muted', 'Press Esc to close'));
    const modalDoneBtn = el('button', BTN_PRIMARY, 'Done');
    modalDoneBtn.type = 'button';
    modalFooter.append(modalDoneBtn);

    modalPanel.append(modalHeader, modalBody, modalFooter);
    modalBackdrop.append(modalPanel);

    reader.append(bar, stage, footer, modalBackdrop);
    container.append(reader);

    const setSettingsOpen = (open: boolean) => {
      isSettingsOpen = open;
      modalBackdrop.classList.toggle('hidden', !open);
      modalBackdrop.classList.toggle('flex', open);
      if (open) {
        themeSelector.sync();
        directionSetting.sync();
        fitSetting.sync();
        nameEditor.sync();
        tagsEditor.sync();
        progressStatus.textContent = '';
        modalCloseBtn.focus();
      } else {
        settingsBtn.focus();
      }
    };

    const getUrlForIndex = async (idx: number): Promise<string> => {
      const key = `${col.id}::${idx}`;
      const cached = readerCache.get(key);
      if (cached) return cached;
      const item = col.items[idx];
      if (!item) throw new Error('Page index out of range');
      const file = await item.getFile();
      return readerCache.set(key, file);
    };

    const preloadAround = (idx: number) => {
      const targets = [idx + 1, idx + 2, idx - 1].filter((i) => i >= 0 && i < col.items.length);
      for (const t of targets) {
        void getUrlForIndex(t);
      }
    };

    const stepSize = () => (prefs.viewMode === 'double' ? 2 : 1);

    const syncButtons = () => {
      modeBtn.textContent =
        prefs.viewMode === 'single'
          ? 'Single'
          : prefs.viewMode === 'double'
            ? 'Double'
            : 'Webtoon';
      stage.dataset.mode = prefs.viewMode;
      stage.dataset.fit = prefs.fitMode;
    };

    const renderPage = async (persist = true) => {
      const token = ++renderToken;
      activeWebtoonObserver?.disconnect();
      activeWebtoonObserver = null;
      zoomPan.reset();
      syncButtons();
      slider.value = String(currentIndex);

      if (persist) {
        if (currentIndex >= col.items.length - 1) isCompleted = true;
        void saveProgress(col.id, currentIndex, isCompleted || undefined);
      }

      if (prefs.viewMode === 'webtoon') {
        zoomPan.setTarget(null);
        pageLabel.textContent = `${col.items.length} pages`;
        stage.replaceChildren();

        const webtoonObserver = new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              if (!entry.isIntersecting) continue;
              const img = entry.target as HTMLImageElement;
              const idx = Number(img.dataset.index);
              if (Number.isNaN(idx)) continue;
              if (!img.src) {
                void getUrlForIndex(idx).then((url) => {
                  if (token === renderToken && !disposed) img.src = url;
                });
              }
              currentIndex = idx;
              slider.value = String(idx);
              const done = idx >= col.items.length - 1 || isCompleted;
              void saveProgress(col.id, idx, done || undefined);
            }
          },
          { root: stage, rootMargin: '600px 0px' },
        );
        activeWebtoonObserver = webtoonObserver;

        col.items.forEach((item, idx) => {
          const img = el('img', 'block h-auto min-h-[400px] w-[min(100%,920px)]');
          img.alt = item.name;
          img.dataset.index = String(idx);
          stage.append(img);
          webtoonObserver.observe(img);
        });

        const targetImg = stage.querySelector<HTMLImageElement>(
          `img[data-index="${currentIndex}"]`,
        );
        targetImg?.scrollIntoView({ block: 'start' });
        return;
      }

      const indices: number[] = [currentIndex];
      if (prefs.viewMode === 'double' && currentIndex + 1 < col.items.length) {
        indices.push(currentIndex + 1);
      }

      const urls = await Promise.all(indices.map((i) => getUrlForIndex(i)));
      if (token !== renderToken || disposed) return;

      const spread = el('div', 'flex min-h-full w-full items-center justify-center gap-0.5');
      const ordered = prefs.direction === 'rtl' ? [...urls].reverse() : urls;
      const orderedIndices = prefs.direction === 'rtl' ? [...indices].reverse() : indices;

      ordered.forEach((url, i) => {
        const idx = orderedIndices[i] ?? currentIndex;
        const img = el('img', READER_IMG_CLASS);
        img.src = url;
        img.alt = col.items[idx]?.name ?? `Page ${idx + 1}`;
        img.draggable = false;
        spread.append(img);
      });

      stage.replaceChildren(spread);
      zoomPan.setTarget(spread);
      const endPage = indices[indices.length - 1] ?? currentIndex;
      pageLabel.textContent =
        indices.length === 2
          ? `${currentIndex + 1}–${endPage + 1} / ${col.items.length}`
          : `${currentIndex + 1} / ${col.items.length}`;
      preloadAround(endPage);
    };

    const goNext = () => {
      if (prefs.viewMode === 'webtoon') return;
      const next = Math.min(col.items.length - 1, currentIndex + stepSize());
      if (next !== currentIndex) {
        currentIndex = next;
        void renderPage();
      }
    };

    const goPrev = () => {
      if (prefs.viewMode === 'webtoon') return;
      const prev = Math.max(0, currentIndex - stepSize());
      if (prev !== currentIndex) {
        currentIndex = prev;
        void renderPage();
      }
    };

    const onStageClick = (ev: MouseEvent) => {
      if (isSettingsOpen || prefs.viewMode === 'webtoon') return;
      if (zoomPan.consumeDrag() || zoomPan.isZoomed()) return;
      const rect = stage.getBoundingClientRect();
      const clickedRight = ev.clientX - rect.left > rect.width / 2;
      if (prefs.direction === 'rtl') {
        if (clickedRight) goPrev();
        else goNext();
      } else {
        if (clickedRight) goNext();
        else goPrev();
      }
    };

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.ctrlKey || ev.metaKey) return;
      if (isSettingsOpen) {
        if (ev.key === 'Escape') setSettingsOpen(false);
        return;
      }

      if (ev.key === 'Escape') {
        renderLibrary();
      } else if (ev.key === 'ArrowRight') {
        if (prefs.direction === 'rtl') goPrev();
        else goNext();
      } else if (ev.key === 'ArrowLeft') {
        if (prefs.direction === 'rtl') goNext();
        else goPrev();
      } else if (ev.key === ' ') {
        ev.preventDefault();
        goNext();
      } else if (ev.key.toLowerCase() === 'f') {
        void toggleFullscreen();
      }
    };

    const toggleFullscreen = async () => {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await reader.requestFullscreen();
      }
    };

    backBtn.addEventListener('click', renderLibrary);
    prevBtn.addEventListener('click', goPrev);
    nextBtn.addEventListener('click', goNext);
    stage.addEventListener('click', onStageClick);
    settingsBtn.addEventListener('click', () => setSettingsOpen(true));
    modalCloseBtn.addEventListener('click', () => setSettingsOpen(false));
    modalDoneBtn.addEventListener('click', () => {
      nameEditor.commit();
      tagsEditor.commit();
      setSettingsOpen(false);
    });
    modalBackdrop.addEventListener('click', (ev) => {
      if (ev.target === modalBackdrop) setSettingsOpen(false);
    });
    window.addEventListener('keydown', onKeyDown);

    slider.addEventListener('input', () => {
      currentIndex = Number(slider.value);
      void renderPage();
    });

    modeBtn.addEventListener('click', () => {
      prefs.viewMode =
        prefs.viewMode === 'single'
          ? 'double'
          : prefs.viewMode === 'double'
            ? 'webtoon'
            : 'single';
      savePrefs(prefs);
      void renderPage();
    });

    fsBtn.addEventListener('click', () => {
      void toggleFullscreen();
    });

    activeCleanup = () => {
      renderToken++;
      themeSelector.destroy();
      zoomPan.destroy();
      activeWebtoonObserver?.disconnect();
      activeWebtoonObserver = null;
      window.removeEventListener('keydown', onKeyDown);
      if (document.fullscreenElement === reader) {
        void document.exitFullscreen();
      }
    };

    await renderPage();
  };

  if (callbacks.initialCollectionId) {
    const target = activeCollections.find((c) => c.id === callbacks.initialCollectionId);
    if (target) {
      void openReader(target);
    } else {
      renderLibrary();
    }
  } else {
    renderLibrary();
  }

  return () => {
    disposed = true;
    activeCleanup?.();
    readerCache.clear();
    for (const url of coverUrls.values()) {
      URL.revokeObjectURL(url);
    }
    coverUrls.clear();
  };
}

export const comicsSection: GallerySection = {
  type: 'comics',
  label: 'Comic / Manga',
  description: 'Page reader with single, double & webtoon modes.',
  mount: mountComicsSection,
};