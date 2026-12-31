import { createThumbnailUrl, ObjectUrlCache } from '../../core/image-utils';
import { getProgress, saveProgress } from '../../core/storage';
import type { GallerySection, LoadedLibrary, MediaCollection } from '../../core/types';

type ViewMode = 'single' | 'double' | 'webtoon';
type Direction = 'ltr' | 'rtl';
type FitMode = 'height' | 'width';

interface ReaderPrefs {
  viewMode: ViewMode;
  direction: Direction;
  fitMode: FitMode;
}

const PREFS_KEY = 'local-gallery-reader-prefs';

const BTN_GHOST =
  'cursor-pointer rounded-[7px] border border-border bg-transparent px-3 py-1.5 text-[0.85rem] font-medium text-text hover:border-accent';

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

function mountComicsSection(container: HTMLElement, library: LoadedLibrary): () => void {
  const prefs = loadPrefs();
  const coverUrls: string[] = [];
  const readerCache = new ObjectUrlCache(18);
  let activeCleanup: (() => void) | null = null;
  let disposed = false;

  const renderLibrary = () => {
    activeCleanup?.();
    activeCleanup = null;
    readerCache.clear();
    container.replaceChildren();

    const wrapper = el('div', 'mx-auto max-w-[1400px] p-5');
    const toolbar = el('div', 'mb-5 flex flex-wrap items-center justify-between gap-3');

    const title = el(
      'h2',
      'm-0 text-[1.1rem] font-semibold',
      `${library.rootName} (${library.collections.length})`,
    );
    const search = el(
      'input',
      'min-w-[220px] rounded-lg border border-border bg-surface px-3 py-1.5 text-[0.9rem] text-text outline-none focus:border-accent',
    );
    search.type = 'search';
    search.placeholder = 'Filter comics...';
    search.setAttribute('aria-label', 'Filter comics');

    toolbar.append(title, search);

    const grid = el('div', 'grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-4');
    wrapper.append(toolbar, grid);
    container.append(wrapper);

    const cards: {
      col: MediaCollection;
      node: HTMLElement;
      coverWrap: HTMLElement;
      progressBar: HTMLElement;
    }[] = [];

    for (const col of library.collections) {
      const card = el(
        'button',
        'flex cursor-pointer flex-col overflow-hidden rounded-[10px] border border-border bg-surface p-0 text-left text-inherit transition-[transform,border-color] duration-150 ease-out hover:-translate-y-0.5 hover:border-accent',
      );
      card.type = 'button';

      const coverWrap = el(
        'div',
        'flex aspect-2/3 items-center justify-center overflow-hidden bg-[#0b0b0e]',
      );
      const placeholder = el('div', 'text-xs text-muted', 'Loading...');
      coverWrap.append(placeholder);

      const meta = el('div', 'flex flex-col gap-1 px-3 py-2.5');
      const name = el('div', 'truncate text-[0.88rem] font-semibold', col.name);
      name.title = col.name;
      const count = el('div', 'text-xs text-muted', `${col.items.length} pages`);

      const progressTrack = el('div', 'mt-1 h-[3px] overflow-hidden rounded-sm bg-border');
      const progressBar = el('div', 'h-full w-0 bg-accent');
      progressTrack.append(progressBar);

      meta.append(name, count, progressTrack);
      card.append(coverWrap, meta);

      card.addEventListener('click', () => {
        void openReader(col);
      });

      grid.append(card);
      cards.push({ col, node: card, coverWrap, progressBar });

      // Load saved reading progress asynchronously
      void getProgress(col.id).then((saved) => {
        if (disposed || !saved || col.items.length === 0) return;
        const pct = Math.min(100, Math.round(((saved.pageIndex + 1) / col.items.length) * 100));
        progressBar.style.width = `${pct}%`;
        count.textContent = `Page ${saved.pageIndex + 1} / ${col.items.length}`;
      });
    }

    // Lazy-generate thumbnails as cards scroll into view
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const cardNode = entry.target as HTMLElement;
          observer.unobserve(cardNode);

          const match = cards.find((c) => c.node === cardNode);
          const firstItem = match?.col.items[0];
          if (!match || !firstItem) continue;

          void firstItem.getFile().then(async (file) => {
            if (disposed) return;
            const thumbUrl = await createThumbnailUrl(file, 360);
            if (disposed) {
              URL.revokeObjectURL(thumbUrl);
              return;
            }
            coverUrls.push(thumbUrl);
            const img = el('img', 'h-full w-full object-cover');
            img.src = thumbUrl;
            img.alt = match.col.name;
            img.loading = 'lazy';
            match.coverWrap.replaceChildren(img);
          });
        }
      },
      { rootMargin: '200px' },
    );

    for (const c of cards) observer.observe(c.node);

    const onSearch = () => {
      const q = search.value.trim().toLowerCase();
      for (const c of cards) {
        const shouldHide = q.length > 0 && !c.col.name.toLowerCase().includes(q);
        c.node.classList.toggle('hidden', shouldHide);
        c.node.classList.toggle('flex', !shouldHide);
      }
    };
    search.addEventListener('input', onSearch);

    activeCleanup = () => {
      observer.disconnect();
      search.removeEventListener('input', onSearch);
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
    let renderToken = 0;

    const reader = el('div', 'fixed inset-0 z-20 flex flex-col bg-[#0a0a0c]');
    const bar = el('div', 'flex items-center gap-2 border-b border-border bg-bg/95 px-3 py-2');

    const backBtn = el('button', BTN_GHOST, '← Library');
    backBtn.type = 'button';

    const titleEl = el('div', 'flex-1 truncate text-[0.9rem] font-semibold', col.name);
    const controls = el('div', 'flex gap-1.5');

    const modeBtn = el('button', BTN_GHOST);
    modeBtn.type = 'button';
    const dirBtn = el('button', BTN_GHOST);
    dirBtn.type = 'button';
    const fitBtn = el('button', BTN_GHOST);
    fitBtn.type = 'button';
    const fsBtn = el('button', BTN_GHOST, 'Fullscreen');
    fsBtn.type = 'button';

    controls.append(modeBtn, dirBtn, fitBtn, fsBtn);
    bar.append(backBtn, titleEl, controls);

    const stage = el(
      'div',
      'group flex flex-1 items-start justify-center overflow-auto select-none data-[mode=webtoon]:flex-col data-[mode=webtoon]:items-center',
    );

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
    reader.append(bar, stage, footer);
    container.append(reader);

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
        prefs.viewMode === 'single' ? 'Single' : prefs.viewMode === 'double' ? 'Double' : 'Webtoon';
      dirBtn.textContent = prefs.direction.toUpperCase();
      fitBtn.textContent = prefs.fitMode === 'height' ? 'Fit H' : 'Fit W';
      const isWebtoon = prefs.viewMode === 'webtoon';
      dirBtn.classList.toggle('hidden', isWebtoon);
      fitBtn.classList.toggle('hidden', isWebtoon);
      stage.dataset.mode = prefs.viewMode;
      stage.dataset.fit = prefs.fitMode;
    };

    const renderPage = async () => {
      const token = ++renderToken;
      syncButtons();
      slider.value = String(currentIndex);
      void saveProgress(col.id, currentIndex);

      if (prefs.viewMode === 'webtoon') {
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
              void saveProgress(col.id, idx);
            }
          },
          { root: stage, rootMargin: '600px 0px' },
        );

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
        spread.append(img);
      });

      stage.replaceChildren(spread);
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
      if (prefs.viewMode === 'webtoon') return;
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
    window.addEventListener('keydown', onKeyDown);

    slider.addEventListener('input', () => {
      currentIndex = Number(slider.value);
      void renderPage();
    });

    modeBtn.addEventListener('click', () => {
      prefs.viewMode =
        prefs.viewMode === 'single' ? 'double' : prefs.viewMode === 'double' ? 'webtoon' : 'single';
      savePrefs(prefs);
      void renderPage();
    });

    dirBtn.addEventListener('click', () => {
      prefs.direction = prefs.direction === 'rtl' ? 'ltr' : 'rtl';
      savePrefs(prefs);
      void renderPage();
    });

    fitBtn.addEventListener('click', () => {
      prefs.fitMode = prefs.fitMode === 'height' ? 'width' : 'height';
      savePrefs(prefs);
      syncButtons();
    });

    fsBtn.addEventListener('click', () => {
      void toggleFullscreen();
    });

    activeCleanup = () => {
      renderToken++;
      window.removeEventListener('keydown', onKeyDown);
      if (document.fullscreenElement === reader) {
        void document.exitFullscreen();
      }
    };

    await renderPage();
  };

  renderLibrary();

  return () => {
    disposed = true;
    activeCleanup?.();
    readerCache.clear();
    for (const url of coverUrls) {
      URL.revokeObjectURL(url);
    }
  };
}

export const comicsSection: GallerySection = {
  id: 'comics',
  label: 'Comics / Manga',
  mount: mountComicsSection,
};
