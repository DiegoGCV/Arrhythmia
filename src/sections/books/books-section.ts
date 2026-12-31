import { compareNatural, formatFileSize } from '../../core/image-utils';
import {
  deleteProgress,
  getCollectionDisplayName,
  getCollectionTags,
  getCustomCollectionName,
  getProgress,
  getRemovedCollectionIds,
  markCollectionRemoved,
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
import type {
  GallerySection,
  LoadedLibrary,
  MediaCollection,
  MediaItem,
  ReadingProgress,
  SectionCallbacks,
} from '../../core/types';

type ReadStatus = 'unread' | 'reading' | 'done';
type StatusFilter = 'all' | ReadStatus;
type SortMode = 'name-asc' | 'name-desc' | 'recent' | 'size';

interface BookEntry {
  id: string;
  collectionId: string;
  item: MediaItem;
  originalTitle: string;
  size: number;
}

const BTN_GHOST =
  'cursor-pointer rounded-[7px] border border-border bg-transparent px-3 py-1.5 text-[0.85rem] font-medium text-text hover:border-accent';
const BTN_PRIMARY =
  'cursor-pointer rounded-[7px] border border-transparent bg-stageccent px-3.5 py-1.5 text-[0.85rem] font-medium text-[#0b0b0e] hover:brightness-110';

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

function stripPdfExtension(name: string): string {
  return name.toLowerCase().endsWith('.pdf') ? name.slice(0, -4) : name;
}

function extractBooks(collections: MediaCollection[], sectionId: string): BookEntry[] {
  const removed = getRemovedCollectionIds(sectionId);
  const out: BookEntry[] = [];
  for (const col of collections) {
    for (const item of col.items) {
      if (item.kind !== 'pdf') continue;
      const id = `${col.id}::${item.path}`;
      if (removed.has(id)) continue;
      out.push({
        id,
        collectionId: col.id,
        item,
        originalTitle: stripPdfExtension(item.name),
        size: 0,
      });
    }
  }
  return out;
}

function getBookStatus(progress: ReadingProgress | undefined): ReadStatus {
  if (!progress) return 'unread';
  if (progress.completed) return 'done';
  return 'reading';
}

function applyStatusBadge(badge: HTMLElement, status: ReadStatus): void {
  if (status === 'done') {
    badge.textContent = 'Done';
    badge.className =
      'absolute top-2 left-2 rounded-full bg-emerald-500/90 px-2 py-0.5 text-[0.65rem] font-semibold text-[#0b0b0e]';
  } else if (status === 'reading') {
    badge.textContent = 'Reading';
    badge.className =
      'absolute top-2 left-2 rounded-full bg-stageccent px-2 py-0.5 text-[0.65rem] font-semibold text-[#0b0b0e]';
  } else {
    badge.textContent = 'Unread';
    badge.className =
      'absolute top-2 left-2 rounded-full border border-border bg-bg/85 px-2 py-0.5 text-[0.65rem] font-medium text-muted backdrop-blur-xs';
  }
}

function mountBooksSection(
  container: HTMLElement,
  library: LoadedLibrary,
  callbacks: SectionCallbacks,
): () => void {
  const selectedTags = new Set<string>();
  if (callbacks.initialTag) selectedTags.add(callbacks.initialTag);

  let statusFilter: StatusFilter = 'all';
  let sortMode: SortMode = 'name-asc';
  let books = extractBooks(library.collections, callbacks.sectionId);
  let activeCleanup: (() => void) | null = null;
  let disposed = false;

  const renderShelf = () => {
    activeCleanup?.();
    activeCleanup = null;
    container.replaceChildren();

    const wrapper = el('div', 'mx-auto max-w-[1400px] p-5');
    const toolbar = el('div', 'mb-3 flex flex-wrap items-center justify-between gap-3');

    const title = el('h2', 'm-0 text-[1.1rem] font-semibold');
    const syncTitle = () => {
      title.textContent = `${library.rootName} (${books.length})`;
    };
    syncTitle();

    const rightTools = el('div', 'flex flex-wrap items-center gap-2');

    const sortSelect = el(
      'select',
      'cursor-pointer rounded-lg border border-border bg-surface px-2.5 py-1.5 text-[0.85rem] text-text outline-none focus:border-accent',
    );
    sortSelect.setAttribute('aria-label', 'Sort books');
    for (const opt of [
      { value: 'name-asc', label: 'Name (A–Z)' },
      { value: 'name-desc', label: 'Name (Z–A)' },
      { value: 'recent', label: 'Recently Read' },
      { value: 'size', label: 'Largest File' },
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
    search.placeholder = 'Filter books...';
    search.setAttribute('aria-label', 'Filter books');

    rightTools.append(sortSelect, search);
    toolbar.append(title, rightTools);

    if (books.length === 0) {
      const empty = el(
        'p',
        'mt-16 text-center text-sm text-muted',
        'No PDF files found in the loaded folders.',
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
          ? 'cursor-pointer rounded-md bg-stageccent px-2.5 py-1 text-xs font-medium text-[#0b0b0e]'
          : 'cursor-pointer rounded-md bg-transparent px-2.5 py-1 text-xs font-medium text-muted hover:text-text';
      }
    };

    for (const def of [
      { value: 'all', label: 'All' },
      { value: 'unread', label: 'Unread' },
      { value: 'reading', label: 'In Progress' },
      { value: 'done', label: 'Finished' },
    ] satisfies { value: StatusFilter; label: string }[]) {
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
      'No books match your search or filters.',
    );
    const grid = el('div', 'grid grid-cols-[repeat(auto-fill,minmax(175px,1fr))] gap-4');
    wrapper.append(toolbar, filterRow, grid, noMatchMsg);
    container.append(wrapper);

    interface CardEntry {
      node: HTMLElement;
      book: BookEntry;
      displayName: string;
      badgeRow: HTMLElement;
      tags: string[];
      progress: ReadingProgress | undefined;
      status: ReadStatus;
    }

    const cards = new Map<HTMLElement, CardEntry>();

    const sortCardsInDom = () => {
      const sorted = [...cards.values()].sort((a, b) => {
        if (sortMode === 'name-desc') return compareNatural(b.displayName, a.displayName);
        if (sortMode === 'recent') {
          return (b.progress?.updatedAt ?? 0) - (a.progress?.updatedAt ?? 0);
        }
        if (sortMode === 'size') return b.book.size - a.book.size;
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
          entry.book.originalTitle.toLowerCase().includes(q);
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

    for (const book of books) {
      const displayName = getCollectionDisplayName(book.id, book.originalTitle);
      const card = el(
        'div',
        'group/card relative flex flex-col overflow-hidden rounded-[10px] border border-border bg-surface transition-[transform,border-color] duration-150 ease-out hover:-translate-y-0.5 hover:border-accent',
      );

      const openCardBtn = el(
        'button',
        'flex flex-1 cursor-pointer flex-col border-0 bg-transparent p-0 text-left text-inherit',
      );
      openCardBtn.type = 'button';

      // Lightweight typographic book cover
      const coverWrap = el(
        'div',
        'relative flex aspect-2/3 w-full flex-col justify-between overflow-hidden border-l-4 border-l-accent bg-linear-to-br from-[#1f1f2b] to-[#101016] p-4 pt-10',
      );
      coverWrap.append(
        el('div', 'line-clamp-5 text-sm leading-snug font-semibold text-text/95', displayName),
        el(
          'span',
          'self-start rounded border border-border bg-bg/70 px-1.5 py-0.5 text-[0.65rem] font-semibold tracking-wider text-accent',
          'PDF',
        ),
      );

      const meta = el('div', 'flex w-full flex-col gap-0.5 px-3 pt-2.5 pb-1.5');
      const name = el('div', 'truncate text-[0.88rem] font-semibold', displayName);
      name.title = displayName;
      const infoLine = el('div', 'text-xs text-muted', 'PDF Document');
      meta.append(name, infoLine);

      openCardBtn.append(coverWrap, meta);
      openCardBtn.addEventListener('click', () => {
        void openPdfViewer(book);
      });

      const statusBadge = el('span');
      applyStatusBadge(statusBadge, 'unread');

      const tags = getCollectionTags(book.id);
      const badgeRow = el('div', 'flex flex-wrap gap-1 px-3 pb-2.5');

      const removeBtn = el(
        'button',
        'absolute top-2 right-2 flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border border-border bg-bg/85 pb-px text-accent-fgase leading-none text-text opacity-100 backdrop-blur-xs transition-opacity hover:border-red-400 hover:bg-red-500/90 hover:text-white focus-visible:opacity-100 sm:opacity-0 sm:group-hover/card:opacity-100',
        '×',
      );
      removeBtn.type = 'button';
      removeBtn.title = `Remove "${displayName}"`;
      removeBtn.setAttribute('aria-label', `Remove ${displayName} from shelf`);
      removeBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        cards.delete(card);
        card.remove();
        books = books.filter((b) => b.id !== book.id);
        markCollectionRemoved(callbacks.sectionId, book.id);
        syncTitle();
        syncTagFilters();
        applyFilters();

        const stillHasInCol = books.some((b) => b.collectionId === book.collectionId);
        if (!stillHasInCol) {
          callbacks.onRemoveCollection(book.collectionId);
        }
      });

      card.append(openCardBtn, statusBadge, badgeRow, removeBtn);
      grid.append(card);

      const entry: CardEntry = {
        node: card,
        book,
        displayName,
        badgeRow,
        tags,
        progress: undefined,
        status: 'unread',
      };
      cards.set(card, entry);

      void book.item.getFile().then((file) => {
        if (disposed || !cards.has(card)) return;
        book.size = file.size;
        if (!entry.progress) {
          infoLine.textContent = formatFileSize(file.size);
        }
        if (sortMode === 'size') sortCardsInDom();
      });

      void getProgress(book.id).then((saved) => {
        if (disposed || !cards.has(card)) return;
        entry.progress = saved;
        entry.status = getBookStatus(saved);
        applyStatusBadge(statusBadge, entry.status);
        if (saved) {
          infoLine.textContent = saved.completed ? 'Finished' : `Page ${saved.pageIndex + 1}`;
        }
        if (statusFilter !== 'all') applyFilters();
        if (sortMode === 'recent') sortCardsInDom();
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
      search.removeEventListener('input', onSearch);
      sortSelect.removeEventListener('change', onSort);
    };
  };

  const openPdfViewer = async (book: BookEntry) => {
    activeCleanup?.();
    activeCleanup = null;
    container.replaceChildren();

    const saved = await getProgress(book.id);
    const file = await book.item.getFile();
    if (disposed) return;

    let currentPage = Math.max(1, (saved?.pageIndex ?? 0) + 1);
    let isCompleted = saved?.completed ?? false;
    let isSettingsOpen = false;
    const blobUrl = URL.createObjectURL(file);

    const viewer = el('div', 'fixed inset-0 z-20 flex flex-col bg-[#0a0a0c]');
    const bar = el(
      'div',
      'flex flex-wrap items-center gap-2 border-b border-border bg-bg/95 px-3 py-2',
    );

    const backBtn = el('button', BTN_GHOST, '← Shelf');
    backBtn.type = 'button';

    const titleEl = el(
      'div',
      'min-w-[140px] flex-1 truncate text-[0.9rem] font-semibold',
      getCollectionDisplayName(book.id, book.originalTitle),
    );

    // Compact page tracker (saves exact #page=N bookmark since PDF iframes don't emit scroll events)
    const pageGroup = el('div', 'flex items-center gap-1');
    const prevPageBtn = el('button', `${BTN_GHOST} px-2 py-1 text-xs`, '−');
    prevPageBtn.type = 'button';
    prevPageBtn.setAttribute('aria-label', 'Previous page');
    const pageInput = el(
      'input',
      'w-14 rounded-md border border-border bg-surface px-2 py-1 text-center text-xs text-text tabular-nums outline-none focus:border-accent',
    );
    pageInput.type = 'number';
    pageInput.min = '1';
    pageInput.value = String(currentPage);
    pageInput.setAttribute('aria-label', 'Current page');
    const nextPageBtn = el('button', `${BTN_GHOST} px-2 py-1 text-xs`, '+');
    nextPageBtn.type = 'button';
    nextPageBtn.setAttribute('aria-label', 'Next page');
    pageGroup.append(el('span', 'text-xs text-muted', 'Pg'), prevPageBtn, pageInput, nextPageBtn);

    const openTabLink = el('a', `${BTN_GHOST} no-underline`, 'New Tab');
    openTabLink.href = `${blobUrl}#page=${currentPage}`;
    openTabLink.target = '_blank';
    openTabLink.rel = 'noopener';

    const settingsBtn = el('button', BTN_GHOST, 'Settings');
    settingsBtn.type = 'button';
    settingsBtn.setAttribute('aria-haspopup', 'dialog');

    const fsBtn = el('button', BTN_GHOST, 'Fullscreen');
    fsBtn.type = 'button';

    bar.append(backBtn, titleEl, pageGroup, openTabLink, settingsBtn, fsBtn);

    const frame = el('iframe', 'w-full flex-1 border-0 bg-[#1a1a1f]');
    frame.title = getCollectionDisplayName(book.id, book.originalTitle);
    frame.src = `${blobUrl}#page=${currentPage}`;

    // Settings modal (display name, tags, reading status)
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
    modalPanel.setAttribute('aria-labelledby', 'book-settings-title');

    const modalHeader = el(
      'div',
      'flex items-center justify-between border-b border-border px-4 py-3',
    );
    const modalTitle = el('h3', 'm-0 text-[0.95rem] font-semibold', 'Book Settings');
    modalTitle.id = 'book-settings-title';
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
      book.originalTitle,
      () => getCustomCollectionName(book.id),
      (custom) => {
        setCollectionDisplayName(book.id, custom);
        const nextTitle = custom || book.originalTitle;
        titleEl.textContent = nextTitle;
        frame.title = nextTitle;
      },
    );

    const tagsEditor = createTagsEditor(
      () => getCollectionTags(book.id),
      (tags) => setCollectionTags(book.id, tags),
    );

    const statusGroup = el('div', 'flex flex-col gap-2 border-t border-border pt-4');
    statusGroup.append(el('div', 'text-sm font-medium text-text', 'Reading Status'));
    const statusRow = el('div', 'grid grid-cols-2 gap-2');
    const markReadBtn = el('button', `${BTN_GHOST} text-xs`, 'Mark as Read');
    markReadBtn.type = 'button';
    const resetProgBtn = el('button', `${BTN_GHOST} text-xs`, 'Reset Progress');
    resetProgBtn.type = 'button';
    const progressStatus = el('div', 'min-h-3.5 text-[0.7rem] text-muted');
    statusRow.append(markReadBtn, resetProgBtn);
    statusGroup.append(statusRow, progressStatus);

    markReadBtn.addEventListener('click', () => {
      isCompleted = true;
      void saveProgress(book.id, currentPage - 1, true);
      progressStatus.textContent = 'Marked as finished.';
    });

    resetProgBtn.addEventListener('click', () => {
      isCompleted = false;
      currentPage = 1;
      pageInput.value = '1';
      openTabLink.href = `${blobUrl}#page=1`;
      frame.src = `${blobUrl}#page=1`;
      void deleteProgress(book.id);
      progressStatus.textContent = 'Progress reset to unread.';
    });

    modalBody.append(nameEditor.row, tagsEditor.row, statusGroup);

    const modalFooter = el('div', 'flex justify-end border-t border-border px-4 py-3');
    const modalDoneBtn = el('button', BTN_PRIMARY, 'Done');
    modalDoneBtn.type = 'button';
    modalFooter.append(modalDoneBtn);

    modalPanel.append(modalHeader, modalBody, modalFooter);
    modalBackdrop.append(modalPanel);

    viewer.append(bar, frame, modalBackdrop);
    container.append(viewer);

    const applyPage = (page: number, reloadFrame: boolean) => {
      currentPage = Math.max(1, Math.floor(page) || 1);
      pageInput.value = String(currentPage);
      openTabLink.href = `${blobUrl}#page=${currentPage}`;
      void saveProgress(book.id, currentPage - 1, isCompleted || undefined);
      if (reloadFrame) {
        frame.src = `${blobUrl}#page=${currentPage}`;
      }
    };

    // Save opening page on first open
    if (!saved) {
      void saveProgress(book.id, 0);
    }

    const setSettingsOpen = (open: boolean) => {
      isSettingsOpen = open;
      modalBackdrop.classList.toggle('hidden', !open);
      modalBackdrop.classList.toggle('flex', open);
      if (open) {
        nameEditor.sync();
        tagsEditor.sync();
        progressStatus.textContent = '';
        modalCloseBtn.focus();
      } else {
        settingsBtn.focus();
      }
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
      if (isSettingsOpen) {
        if (ev.key === 'Escape') setSettingsOpen(false);
        return;
      }
      if (ev.key === 'Escape') {
        renderShelf();
      } else if (ev.key.toLowerCase() === 'f') {
        void toggleFullscreen();
      }
    };

    prevPageBtn.addEventListener('click', () => applyPage(currentPage - 1, true));
    nextPageBtn.addEventListener('click', () => applyPage(currentPage + 1, true));
    pageInput.addEventListener('change', () => applyPage(Number(pageInput.value), true));
    backBtn.addEventListener('click', renderShelf);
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
    fsBtn.addEventListener('click', () => void toggleFullscreen());
    window.addEventListener('keydown', onKeyDown);

    activeCleanup = () => {
      window.removeEventListener('keydown', onKeyDown);
      if (document.fullscreenElement === viewer) {
        void document.exitFullscreen();
      }
      frame.src = 'about:blank';
      URL.revokeObjectURL(blobUrl);
    };
  };

  if (callbacks.initialCollectionId) {
    const target = books.find((b) => b.id === callbacks.initialCollectionId);
    if (target) {
      void openPdfViewer(target);
    } else {
      renderShelf();
    }
  } else {
    renderShelf();
  }

  return () => {
    disposed = true;
    activeCleanup?.();
  };
}

export const booksSection: GallerySection = {
  type: 'books',
  label: 'Books / PDFs',
  description: 'PDF bookshelf with native viewer & page tracking.',
  mount: mountBooksSection,
};
