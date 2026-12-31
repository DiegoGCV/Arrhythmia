export type ThemeId = 'dark' | 'oled' | 'light' | 'sepia' | 'nord';

export interface ThemeOption {
  id: ThemeId;
  label: string;
  swatchBg: string;
  swatchAccent: string;
  themeColor: string;
}

export const THEME_KEY = 'arrhythmia-theme';
const THEME_CHANGE_EVENT = 'arrhythmia:themechange';

export const THEMES: ThemeOption[] = [
  {
    id: 'dark',
    label: 'Dark',
    swatchBg: '#111114',
    swatchAccent: '#818cf8',
    themeColor: '#111114',
  },
  {
    id: 'oled',
    label: 'OLED',
    swatchBg: '#000000',
    swatchAccent: '#818cf8',
    themeColor: '#000000',
  },
  {
    id: 'light',
    label: 'Light',
    swatchBg: '#f5f5f7',
    swatchAccent: '#4f46e5',
    themeColor: '#f5f5f7',
  },
  {
    id: 'sepia',
    label: 'Sepia',
    swatchBg: '#f4ecd8',
    swatchAccent: '#8c5a2b',
    themeColor: '#f4ecd8',
  },
  {
    id: 'nord',
    label: 'Nord',
    swatchBg: '#2e3440',
    swatchAccent: '#88c0d0',
    themeColor: '#2e3440',
  },
];

const VALID_THEME_IDS = new Set<ThemeId>(THEMES.map((t) => t.id));

export function isValidTheme(value: unknown): value is ThemeId {
  return typeof value === 'string' && VALID_THEME_IDS.has(value as ThemeId);
}

export function getSavedTheme(): ThemeId {
  try {
    const raw = localStorage.getItem(THEME_KEY);
    if (isValidTheme(raw)) return raw;
  } catch {
    // Ignore storage errors
  }
  return 'dark';
}

export function applyTheme(theme: ThemeId, persist = true): void {
  const safeTheme: ThemeId = isValidTheme(theme) ? theme : 'dark';
  document.documentElement.dataset.theme = safeTheme;

  const option = THEMES.find((t) => t.id === safeTheme);
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta && option) {
    meta.content = option.themeColor;
  }

  if (persist) {
    try {
      localStorage.setItem(THEME_KEY, safeTheme);
    } catch {
      // Ignore storage errors
    }
  }

  window.dispatchEvent(new CustomEvent<ThemeId>(THEME_CHANGE_EVENT, { detail: safeTheme }));
}

export function initTheme(): ThemeId {
  const theme = getSavedTheme();
  applyTheme(theme, false);
  return theme;
}

/**
 * Reusable theme picker row for Settings modals.
 */
export function createThemeSelector(): { row: HTMLElement; sync: () => void; destroy: () => void } {
  const row = document.createElement('div');
  row.className = 'flex flex-col gap-2';

  const labelWrap = document.createElement('div');
  labelWrap.className = 'flex flex-col gap-0.5';
  const heading = document.createElement('div');
  heading.className = 'text-sm font-medium text-text';
  heading.textContent = 'Theme';
  const desc = document.createElement('div');
  desc.className = 'text-xs text-muted';
  desc.textContent = 'Applies to the reader and interface.';
  labelWrap.append(heading, desc);

  const grid = document.createElement('div');
  grid.className = 'grid grid-cols-5 gap-1.5';

  const buttons: { id: ThemeId; btn: HTMLButtonElement }[] = [];

  const sync = () => {
    const current = (document.documentElement.dataset.theme as ThemeId | undefined) ?? getSavedTheme();
    for (const entry of buttons) {
      const isActive = entry.id === current;
      entry.btn.setAttribute('aria-pressed', String(isActive));
      entry.btn.className = isActive
        ? 'flex cursor-pointer flex-col items-center gap-1 rounded-lg border border-accent bg-stageccent/15 px-1 py-2 text-[0.7rem] font-semibold text-text'
        : 'flex cursor-pointer flex-col items-center gap-1 rounded-lg border border-border bg-bg px-1 py-2 text-[0.7rem] font-medium text-muted hover:border-accent hover:text-text';
    }
  };

  for (const theme of THEMES) {
    const btn = document.createElement('button');
    btn.type = 'button';

    const swatch = document.createElement('span');
    swatch.className = 'flex h-5 w-5 items-center justify-center rounded-full border border-border';
    swatch.style.backgroundColor = theme.swatchBg;
    swatch.setAttribute('aria-hidden', 'true');

    const dot = document.createElement('span');
    dot.className = 'h-2 w-2 rounded-full';
    dot.style.backgroundColor = theme.swatchAccent;
    swatch.append(dot);

    const text = document.createElement('span');
    text.textContent = theme.label;

    btn.append(swatch, text);
    btn.addEventListener('click', () => applyTheme(theme.id));
    buttons.push({ id: theme.id, btn });
    grid.append(btn);
  }

  const onExternalChange = () => sync();
  window.addEventListener(THEME_CHANGE_EVENT, onExternalChange);

  sync();
  row.append(labelWrap, grid);

  return {
    row,
    sync,
    destroy: () => window.removeEventListener(THEME_CHANGE_EVENT, onExternalChange),
  };
}