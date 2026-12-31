import { registerSW } from 'virtual:pwa-register';
import {
  ensureReadPermission,
  pickDirectoryFallback,
  pickDirectoryHandle,
  scanDirectoryHandle,
  scanDroppedItems,
  supportsDirectoryPicker,
} from './core/fs-loader';
import { compareNatural } from './core/image-utils';
import {
  addSavedDirectoryHandle,
  clearSectionData,
  exportBackupData,
  getCollectionDisplayName,
  getCollectionTags,
  getRemovedCollectionIds,
  getSavedDirectoryHandles,
  getUserSections,
  importBackupData,
  markCollectionRemoved,
  nukeAllData,
  saveUserSections,
  unmarkCollectionsRemoved,
} from './core/storage';
import { createThemeSelector, initTheme } from './core/theme';
import type {
  LoadedLibrary,
  MediaCollection,
  SectionId,
  SectionType,
  UserSection,
} from './core/types';
import { getSectionHandler, SECTION_TYPES } from './sections/registry';
import './styles.css';

registerSW({ immediate: true });
initTheme();

const SIDEBAR_KEY = 'arrhythmia-sidebar-open';

const BTN_PRIMARY =
  'cursor-pointer rounded-[7px] border border-transparent bg-accent px-3.5 py-[0.42rem] text-[0.85rem] font-medium text-accent-fg hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40';
const BTN_GHOST =
  'cursor-pointer rounded-[7px] border border-border bg-transparent px-3.5 py-[0.42rem] text-[0.85rem] font-medium text-text hover:border-accent disabled:cursor-not-allowed disabled:opacity-40';
const BTN_DANGER =
  'cursor-pointer rounded-[7px] border border-red-500/60 bg-red-500/15 px-3.5 py-[0.42rem] text-[0.85rem] font-medium text-red-300 hover:bg-red-500/25 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-red-500/15';
const MODAL_BACKDROP =
  'fixed inset-0 z-30 hidden items-center justify-center bg-black/65 p-4 backdrop-blur-xs';
const MODAL_CLOSE =
  'flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-transparent bg-transparent pb-px text-lg leading-none text-muted hover:bg-border hover:text-text';
const INPUT_CLASS =
  'w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text outline-none focus:border-accent';
const SIDEBAR_BASE =
  'fixed inset-y-0 left-0 z-20 flex w-64 shrink-0 flex-col overflow-hidden border-border bg-surface transition-[transform,width] duration-150 md:static md:z-auto';

const EMPTY_HINT: Record<SectionType, string> = {
  comics:
    'Select or drop a folder containing comic/manga subfolders (1.png, 2.png, ...). Non-image files are ignored.',
  photos:
    'Select or drop a folder containing photos or videos (.jpg, .png, .webp, .mp4, .mov, ...).',
  books: 'Select or drop a folder containing PDF books or documents (.pdf).',
};

const DEFAULT_SECTION_NAME: Record<SectionType, string> = {
  comics: 'Comics',
  photos: 'Photos',
  books: 'Books',
};

function loadSidebarPref(): boolean {
  try {
    const raw = localStorage.getItem(SIDEBAR_KEY);
    if (raw === '0') return false;
    if (raw === '1') return true;
  } catch {
    // Ignore storage errors
  }
  return true;
}

function saveSidebarPref(open: boolean): void {
  try {
    localStorage.setItem(SIDEBAR_KEY, open ? '1' : '0');
  } catch {
    // Ignore storage errors
  }
}

const desktopMediaQuery = window.matchMedia('(min-width: 768px)');
const libraries = new Map<SectionId, LoadedLibrary | null>();
let userSections: UserSection[] = getUserSections();
let activeSectionId: SectionId | null = userSections[0]?.id ?? null;

let unmountSection: (() => void) | null = null;
let renderToken = 0;
let settingsOpen = false;
let settingsToken = 0;
let newSectionOpen = false;
let pendingDeleteSection: UserSection | null = null;
let quickJumpOpen = false;
let desktopSidebarOpen = loadSidebarPref();
let mobileSidebarOpen = false;

const app = document.querySelector<HTMLElement>('#app');
if (!app) throw new Error('Missing #app container');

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

function getActiveSection(): UserSection | null {
  if (!activeSectionId) return null;
  return userSections.find((s) => s.id === activeSectionId) ?? null;
}

function setModalVisible(backdrop: HTMLElement, open: boolean): void {
  backdrop.classList.toggle('hidden', !open);
  backdrop.classList.toggle('flex', open);
}

// ---------- App Shell ----------
const shell = el('div', 'flex h-screen flex-col overflow-hidden');

const header = el(
  'header',
  'flex shrink-0 items-center gap-3 border-b border-border bg-surface px-4 py-2.5',
);

const menuBtn = el(
  'button',
  'flex h-8 w-8 cursor-pointer items-center justify-center rounded-md border border-border bg-transparent text-text hover:border-accent',
  '☰',
);
menuBtn.type = 'button';
menuBtn.setAttribute('aria-label', 'Toggle sections sidebar');
menuBtn.setAttribute('aria-controls', 'sections-sidebar');

const brand = el('div', 'text-base font-bold tracking-[-0.01em]', 'Arrhythmia');
const activeHeading = el('div', 'hidden flex-1 truncate text-sm text-muted sm:block');

const actions = el('div', 'ml-auto flex items-center gap-2');

const quickJumpBtn = el(
  'button',
  `${BTN_GHOST} hidden items-center gap-1.5 text-xs text-muted sm:inline-flex`,
  'Search',
);
quickJumpBtn.type = 'button';
quickJumpBtn.title = 'Quick Jump (Ctrl+K)';
quickJumpBtn.append(
  el(
    'kbd',
    'rounded border border-border bg-bg px-1 py-0.5 font-sans text-[0.65rem] text-muted',
    'Ctrl+K',
  ),
);

const openBtn = el('button', BTN_PRIMARY, 'Open Folder');
openBtn.type = 'button';

const settingsBtn = el('button', BTN_GHOST, 'Settings');
settingsBtn.type = 'button';
settingsBtn.setAttribute('aria-haspopup', 'dialog');

actions.append(quickJumpBtn, openBtn, settingsBtn);
header.append(menuBtn, brand, activeHeading, actions);

const bodyRow = el('div', 'relative flex min-h-0 flex-1 overflow-hidden');
const sidebarBackdrop = el('div', 'fixed inset-0 z-10 hidden bg-black/50 md:hidden');

const sidebar = el('aside', SIDEBAR_BASE);
sidebar.id = 'sections-sidebar';
sidebar.setAttribute('aria-label', 'Sections');

const sidebarInner = el('div', 'flex h-full w-64 flex-col md:w-60');
const sidebarTop = el(
  'div',
  'flex items-center justify-between border-b border-border px-3 py-2.5',
);
sidebarTop.append(
  el('span', 'text-[0.7rem] font-semibold tracking-wider text-muted uppercase', 'Sections'),
);

const newSectionBtn = el(
  'button',
  'cursor-pointer rounded-md border border-border bg-transparent px-2 py-1 text-xs font-medium text-text hover:border-accent',
  '+ New',
);
newSectionBtn.type = 'button';
newSectionBtn.setAttribute('aria-haspopup', 'dialog');
sidebarTop.append(newSectionBtn);

const sectionList = el('nav', 'flex flex-1 flex-col gap-1 overflow-y-auto p-2');
sidebarInner.append(sidebarTop, sectionList);
sidebar.append(sidebarInner);

const main = el('main', 'min-h-0 flex-1 overflow-y-auto');
bodyRow.append(sidebarBackdrop, sidebar, main);
shell.append(header, bodyRow);

// ---------- Drag & Drop Overlay ----------
const dropOverlay = el(
  'div',
  'pointer-events-none fixed inset-0 z-50 hidden items-center justify-center bg-bg/85 p-8 backdrop-blur-xs',
);
const dropCard = el(
  'div',
  'flex flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-accent bg-surface/95 px-10 py-8 text-center shadow-2xl',
);
const dropTitle = el('div', 'text-lg font-semibold text-text', 'Drop folder to add');
const dropSub = el('div', 'text-sm text-muted', '');
dropCard.append(dropTitle, dropSub);
dropOverlay.append(dropCard);

// ---------- Quick-Jump Palette (Ctrl+K) ----------
const qjBackdrop = el(
  'div',
  'fixed inset-0 z-40 hidden items-start justify-center bg-black/65 px-4 pt-[12vh] backdrop-blur-xs',
);
const qjPanel = el(
  'div',
  'flex max-h-[65vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-2xl',
);
qjPanel.setAttribute('role', 'dialog');
qjPanel.setAttribute('aria-modal', 'true');
qjPanel.setAttribute('aria-label', 'Quick jump search');

const qjInput = el(
  'input',
  'w-full border-0 border-b border-border bg-transparent px-4 py-3 text-sm text-text outline-none placeholder:text-muted',
);
qjInput.type = 'search';
qjInput.placeholder = 'Jump to section, gallery, or tag...';

const qjList = el('div', 'flex flex-1 flex-col gap-0.5 overflow-y-auto p-2');
const qjFooter = el(
  'div',
  'flex items-center justify-between border-t border-border px-4 py-2 text-[0.7rem] text-muted',
);
qjFooter.append(
  el('span', '', '↑↓ navigate · Enter select · Esc close'),
  el('span', '', 'Ctrl+K'),
);
qjPanel.append(qjInput, qjList, qjFooter);
qjBackdrop.append(qjPanel);

// ---------- New Section Modal ----------
const newBackdrop = el('div', MODAL_BACKDROP);
const newPanel = el(
  'form',
  'w-full max-w-md overflow-hidden rounded-xl border border-border bg-surface shadow-2xl',
);
newPanel.setAttribute('role', 'dialog');
newPanel.setAttribute('aria-modal', 'true');
newPanel.setAttribute('aria-labelledby', 'new-section-title');

const newHeader = el(
  'div',
  'flex items-center justify-between border-b border-border px-4 py-3',
);
const newTitle = el('h3', 'm-0 text-[0.95rem] font-semibold', 'New Section');
newTitle.id = 'new-section-title';
const newCloseBtn = el('button', MODAL_CLOSE, '×');
newCloseBtn.type = 'button';
newCloseBtn.setAttribute('aria-label', 'Close new section dialog');
newHeader.append(newTitle, newCloseBtn);

const newBody = el('div', 'flex flex-col gap-4 p-4');
const typeGroup = el('div', 'flex flex-col gap-2');
typeGroup.append(
  el('div', 'text-xs font-semibold tracking-wider text-muted uppercase', 'Gallery Type'),
);
const typeGrid = el('div', 'grid grid-cols-1 gap-2 sm:grid-cols-2');

let selectedType: SectionType = SECTION_TYPES[0]?.type ?? 'comics';
let nameManuallyEdited = false;

const typeButtons = new Map<SectionType, HTMLButtonElement>();

const syncTypeCards = () => {
  for (const [type, btn] of typeButtons.entries()) {
    const isSelected = type === selectedType;
    btn.setAttribute('aria-pressed', String(isSelected));
    btn.className = isSelected
      ? 'flex cursor-pointer flex-col items-start gap-1 rounded-lg border border-accent bg-accent/10 p-3 text-left'
      : 'flex cursor-pointer flex-col items-start gap-1 rounded-lg border border-border bg-bg p-3 text-left hover:border-muted';
  }
};

const nameGroup = el('label', 'flex flex-col gap-1.5');
nameGroup.append(
  el('span', 'text-xs font-semibold tracking-wider text-muted uppercase', 'Section Name'),
);
const newNameInput = el('input', INPUT_CLASS);
newNameInput.type = 'text';
newNameInput.placeholder = 'e.g. Manga, Comics, Books, Trips...';
newNameInput.maxLength = 48;
newNameInput.required = true;
newNameInput.addEventListener('input', () => {
  nameManuallyEdited = newNameInput.value.trim().length > 0;
});
nameGroup.append(newNameInput);

const newDisplayTitleGroup = el('label', 'flex flex-col gap-1.5');
newDisplayTitleGroup.append(
  el(
    'span',
    'text-xs font-semibold tracking-wider text-muted uppercase',
    'Displayed Title (optional)',
  ),
);
const newDisplayTitleInput = el('input', INPUT_CLASS);
newDisplayTitleInput.type = 'text';
newDisplayTitleInput.placeholder = 'Overrides loaded folder name';
newDisplayTitleInput.maxLength = 64;
newDisplayTitleGroup.append(newDisplayTitleInput);

for (const handler of SECTION_TYPES) {
  const btn = el('button');
  btn.type = 'button';
  btn.append(
    el('span', 'text-sm font-semibold text-text', handler.label),
    el('span', 'text-xs leading-snug text-muted', handler.description),
  );
  btn.addEventListener('click', () => {
    selectedType = handler.type;
    if (!nameManuallyEdited) {
      newNameInput.value = DEFAULT_SECTION_NAME[handler.type];
    }
    syncTypeCards();
  });
  typeButtons.set(handler.type, btn);
  typeGrid.append(btn);
}

typeGroup.append(typeGrid);
newBody.append(typeGroup, nameGroup, newDisplayTitleGroup);

const newFooter = el('div', 'flex items-center justify-end gap-2 border-t border-border px-4 py-3');
const newCancelBtn = el('button', BTN_GHOST, 'Cancel');
newCancelBtn.type = 'button';
const newCreateBtn = el('button', BTN_PRIMARY, 'Create Section');
newCreateBtn.type = 'submit';
newFooter.append(newCancelBtn, newCreateBtn);

newPanel.append(newHeader, newBody, newFooter);
newBackdrop.append(newPanel);

// ---------- Delete Section Confirmation Modal ----------
const delBackdrop = el('div', MODAL_BACKDROP);
const delPanel = el(
  'div',
  'w-full max-w-sm overflow-hidden rounded-xl border border-border bg-surface shadow-2xl',
);
delPanel.setAttribute('role', 'dialog');
delPanel.setAttribute('aria-modal', 'true');
delPanel.setAttribute('aria-labelledby', 'delete-section-title');

const delHeader = el(
  'div',
  'flex items-center justify-between border-b border-border px-4 py-3',
);
const delTitle = el('h3', 'm-0 text-[0.95rem] font-semibold', 'Delete Section');
delTitle.id = 'delete-section-title';
const delCloseBtn = el('button', MODAL_CLOSE, '×');
delCloseBtn.type = 'button';
delCloseBtn.setAttribute('aria-label', 'Close delete dialog');
delHeader.append(delTitle, delCloseBtn);

const delBody = el('div', 'p-4');
const delMessage = el('p', 'm-0 text-sm leading-relaxed text-muted');
delBody.append(delMessage);

const delFooter = el('div', 'flex items-center justify-end gap-2 border-t border-border px-4 py-3');
const delCancelBtn = el('button', BTN_GHOST, 'Cancel');
delCancelBtn.type = 'button';
const delConfirmBtn = el('button', BTN_DANGER, 'Delete Section');
delConfirmBtn.type = 'button';
delFooter.append(delCancelBtn, delConfirmBtn);

delPanel.append(delHeader, delBody, delFooter);
delBackdrop.append(delPanel);

// ---------- Global Settings Modal ----------
const modalBackdrop = el('div', MODAL_BACKDROP);
const modalPanel = el(
  'div',
  'max-h-[90vh] w-full max-w-md overflow-y-auto rounded-xl border border-border bg-surface shadow-2xl',
);
modalPanel.setAttribute('role', 'dialog');
modalPanel.setAttribute('aria-modal', 'true');
modalPanel.setAttribute('aria-labelledby', 'app-settings-title');

const modalHeader = el(
  'div',
  'flex items-center justify-between border-b border-border px-4 py-3',
);
const modalTitle = el('h3', 'm-0 text-[0.95rem] font-semibold', 'Settings');
modalTitle.id = 'app-settings-title';
const modalCloseBtn = el('button', MODAL_CLOSE, '×');
modalCloseBtn.type = 'button';
modalCloseBtn.setAttribute('aria-label', 'Close settings');
modalHeader.append(modalTitle, modalCloseBtn);

const modalBody = el('div', 'flex flex-col gap-5 p-4');

const sectionGroup = el('div', 'flex flex-col gap-3');
const sectionLabel = el('div', 'text-xs font-semibold tracking-wider text-muted uppercase');

const titlesForm = el('form', 'flex flex-col gap-3');

const renameField = el('label', 'flex flex-col gap-1');
renameField.append(el('span', 'text-xs text-muted', 'Section name (sidebar)'));
const renameInput = el('input', INPUT_CLASS);
renameInput.type = 'text';
renameInput.maxLength = 48;
renameInput.required = true;
renameField.append(renameInput);

const displayTitleField = el('label', 'flex flex-col gap-1');
displayTitleField.append(
  el('span', 'text-xs text-muted', 'Displayed title (blank = loaded folder name)'),
);
const displayTitleInput = el('input', INPUT_CLASS);
displayTitleInput.type = 'text';
displayTitleInput.placeholder = 'Use folder name';
displayTitleInput.maxLength = 64;
displayTitleField.append(displayTitleInput);

const saveTitlesBtn = el('button', `${BTN_GHOST} self-end`, 'Save Titles');
saveTitlesBtn.type = 'submit';
titlesForm.append(renameField, displayTitleField, saveTitlesBtn);

const modalReopenBtn = el('button', `${BTN_GHOST} w-full text-left`, 'Reopen saved folders');
modalReopenBtn.type = 'button';

const modalClearSectionBtn = el(
  'button',
  `${BTN_GHOST} w-full text-left`,
  'Clear this section database',
);
modalClearSectionBtn.type = 'button';

const modalStatus = el('p', 'm-0 min-h-4 text-xs text-muted');
modalStatus.setAttribute('role', 'status');

sectionGroup.append(sectionLabel, titlesForm, modalReopenBtn, modalClearSectionBtn, modalStatus);

// Theme group
const appThemeSelector = createThemeSelector();
const themeGroup = el('div', 'flex flex-col gap-3 border-t border-border pt-4');
themeGroup.append(appThemeSelector.row);

// Backup group
const backupGroup = el('div', 'flex flex-col gap-2.5 border-t border-border pt-4');
backupGroup.append(
  el('div', 'text-xs font-semibold tracking-wider text-muted uppercase', 'Backup & Restore'),
  el(
    'p',
    'm-0 text-xs leading-relaxed text-muted',
    'Export or import sections, custom names, tags, reading progress, theme, and preferences as JSON. Local folder handles must be re-selected once on a new device.',
  ),
);
const backupRow = el('div', 'grid grid-cols-2 gap-2');
const exportBtn = el('button', `${BTN_GHOST} text-xs`, 'Export JSON');
exportBtn.type = 'button';
const importBtn = el('button', `${BTN_GHOST} text-xs`, 'Import JSON');
importBtn.type = 'button';
backupRow.append(exportBtn, importBtn);
const backupStatus = el('p', 'm-0 min-h-4 text-xs text-muted');
backupStatus.setAttribute('role', 'status');
backupGroup.append(backupRow, backupStatus);

// Danger zone
const dangerGroup = el('div', 'flex flex-col gap-3 border-t border-border pt-4');
dangerGroup.append(
  el('div', 'text-xs font-semibold tracking-wider text-red-400 uppercase', 'Danger Zone'),
  el(
    'p',
    'm-0 text-xs leading-relaxed text-muted',
    'Removes all custom sections, saved folders, reading progress, custom names, tags, hidden items, theme, and reader preferences. Files on your computer are never touched.',
  ),
);

const confirmLabel = el(
  'label',
  'flex cursor-pointer items-center gap-2 text-xs text-text select-none',
);
const nukeCheckbox = el('input', 'h-4 w-4 accent-red-500');
nukeCheckbox.type = 'checkbox';
confirmLabel.append(
  nukeCheckbox,
  el('span', '', 'I understand this clears the entire Arrhythmia database.'),
);

const nukeBtn = el('button', `${BTN_DANGER} w-full`, 'Delete Entire Database');
nukeBtn.type = 'button';
nukeBtn.disabled = true;

dangerGroup.append(confirmLabel, nukeBtn);
modalBody.append(sectionGroup, themeGroup, backupGroup, dangerGroup);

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

app.replaceChildren(shell, dropOverlay, qjBackdrop, newBackdrop, delBackdrop, modalBackdrop);

// ---------- Helpers ----------
function syncSidebar() {
  const isDesktop = desktopMediaQuery.matches;
  const mobileCls = mobileSidebarOpen ? 'translate-x-0 border-r' : '-translate-x-full border-r';
  const desktopCls = desktopSidebarOpen
    ? 'md:w-60 md:translate-x-0 md:border-r'
    : 'md:w-0 md:-translate-x-full md:border-r-0';

  sidebar.className = `${SIDEBAR_BASE} ${mobileCls} ${desktopCls}`;
  sidebar.toggleAttribute('inert', isDesktop && !desktopSidebarOpen);
  sidebarBackdrop.classList.toggle('hidden', !mobileSidebarOpen);
  menuBtn.setAttribute('aria-expanded', String(isDesktop ? desktopSidebarOpen : mobileSidebarOpen));
}

function setMobileSidebarOpen(open: boolean) {
  mobileSidebarOpen = open;
  syncSidebar();
}

function syncHeader() {
  const section = getActiveSection();
  openBtn.disabled = !section;
  openBtn.textContent = section && libraries.get(section.id) ? 'Add Folder' : 'Open Folder';
  activeHeading.textContent = section
    ? `${section.name} · ${getSectionHandler(section.type).label}`
    : '';
}

function mergeLibraries(
  existing: LoadedLibrary | null,
  incoming: LoadedLibrary,
): LoadedLibrary {
  const byId = new Map<string, MediaCollection>();
  if (existing) {
    for (const col of existing.collections) byId.set(col.id, col);
  }
  for (const col of incoming.collections) byId.set(col.id, col);

  const collections = [...byId.values()].sort((a, b) => compareNatural(a.name, b.name));
  const rootName =
    !existing || existing.rootName === incoming.rootName ? incoming.rootName : 'Library';
  return { rootName, collections };
}

function getItemKeysForSection(sectionId: SectionId): string[] {
  const lib = libraries.get(sectionId);
  if (!lib) return [];
  const keys: string[] = [];
  for (const col of lib.collections) {
    keys.push(col.id);
    for (const item of col.items) {
      if (item.kind === 'pdf') keys.push(`${col.id}::${item.path}`);
    }
  }
  return keys;
}

async function reopenSectionFolders(sectionId: SectionId): Promise<'ok' | 'empty'> {
  const savedHandles = await getSavedDirectoryHandles(sectionId);
  if (savedHandles.length === 0) return 'empty';

  const removed = getRemovedCollectionIds(sectionId);
  let merged: LoadedLibrary | null = null;
  let fallback: LoadedLibrary | null = null;

  for (const handle of savedHandles) {
    const granted = await ensureReadPermission(handle);
    if (!granted) continue;
    const scanned = await scanDirectoryHandle(handle);
    if (scanned.collections.length === 0) continue;

    fallback = mergeLibraries(fallback, scanned);

    const visible: LoadedLibrary = {
      rootName: scanned.rootName,
      collections: scanned.collections.filter((c) => !removed.has(c.id)),
    };
    if (visible.collections.length > 0) {
      merged = mergeLibraries(merged, visible);
    }
  }

  if (!merged && fallback) {
    unmarkCollectionsRemoved(
      sectionId,
      fallback.collections.map((c) => c.id),
    );
    merged = fallback;
  }

  if (!merged) return 'empty';

  libraries.set(sectionId, merged);
  if (activeSectionId === sectionId) {
    renderView();
  }
  return 'ok';
}

function renderSidebar() {
  sectionList.replaceChildren();

  if (userSections.length === 0) {
    sectionList.append(el('div', 'px-2 py-4 text-center text-xs text-muted', 'No sections yet.'));
    return;
  }

  for (const section of userSections) {
    const isActive = section.id === activeSectionId;
    const handler = getSectionHandler(section.type);

    const row = el(
      'div',
      isActive
        ? 'group flex items-center gap-1 rounded-lg bg-border text-text'
        : 'group flex items-center gap-1 rounded-lg text-muted hover:bg-bg/70 hover:text-text',
    );

    const selectBtn = el(
      'button',
      'flex min-w-0 flex-1 cursor-pointer flex-col border-0 bg-transparent px-2.5 py-2 text-left text-inherit',
    );
    selectBtn.type = 'button';
    selectBtn.append(
      el('span', 'w-full truncate text-[0.86rem] font-medium', section.name),
      el('span', 'text-[0.68rem] text-muted', handler.label),
    );
    selectBtn.addEventListener('click', () => {
      activeSectionId = section.id;
      setMobileSidebarOpen(false);
      renderSidebar();
      renderView();
    });

    const deleteBtn = el(
      'button',
      'mr-1 flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent pb-px text-sm leading-none text-muted opacity-100 hover:bg-red-500/20 hover:text-red-300 focus-visible:opacity-100 md:opacity-0 md:group-hover:opacity-100',
      '×',
    );
    deleteBtn.type = 'button';
    deleteBtn.title = `Delete "${section.name}"`;
    deleteBtn.setAttribute('aria-label', `Delete section ${section.name}`);
    deleteBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      openDeleteModal(section);
    });

    row.append(selectBtn, deleteBtn);
    sectionList.append(row);
  }
}

async function renderEmptyState(section: UserSection, token: number) {
  main.replaceChildren();
  const savedHandles = await getSavedDirectoryHandles(section.id);
  if (token !== renderToken) return;

  const box = el('div', 'mx-auto mt-[16vh] max-w-[480px] px-5 text-center');
  box.append(
    el('h1', 'm-0 mb-2 text-2xl font-semibold', section.displayTitle || section.name),
    el('p', 'm-0 mb-6 leading-relaxed text-muted', EMPTY_HINT[section.type]),
  );

  const ctaRow = el('div', 'flex flex-wrap justify-center gap-3');

  const pickBtn = el('button', BTN_PRIMARY, 'Choose Folder');
  pickBtn.type = 'button';
  pickBtn.addEventListener('click', () => void handleOpenFolder());
  ctaRow.append(pickBtn);

  const statusEl = el('p', 'mt-3 text-sm text-muted');
  statusEl.setAttribute('role', 'status');

  if (savedHandles.length > 0) {
    const reopenBtn = el(
      'button',
      BTN_GHOST,
      savedHandles.length === 1
        ? `Reopen "${savedHandles[0]?.name ?? 'Folder'}"`
        : `Reopen ${savedHandles.length} folders`,
    );
    reopenBtn.type = 'button';
    reopenBtn.addEventListener('click', async () => {
      const result = await reopenSectionFolders(section.id);
      if (result === 'empty') {
        statusEl.textContent = 'No media found in saved folders (permission denied or moved).';
      }
    });
    ctaRow.append(reopenBtn);
  }

  box.append(ctaRow, statusEl);
  main.append(box);
}

function renderNoSectionsState() {
  const box = el('div', 'mx-auto mt-[16vh] max-w-[480px] px-5 text-center');
  box.append(
    el('h1', 'm-0 mb-2 text-2xl font-semibold', 'No sections yet'),
    el(
      'p',
      'm-0 mb-6 leading-relaxed text-muted',
      'Create a section from the sidebar to start organizing comics, manga, photos, videos, or PDFs.',
    ),
  );
  const createBtn = el('button', BTN_PRIMARY, 'Create Section');
  createBtn.type = 'button';
  createBtn.addEventListener('click', () => setNewSectionOpen(true));
  box.append(createBtn);
  main.append(box);
}

function handleRemoveCollection(sectionId: SectionId, collectionId: string) {
  markCollectionRemoved(sectionId, collectionId);
  const current = libraries.get(sectionId);
  if (!current) return;

  const remaining = current.collections.filter((c) => c.id !== collectionId);
  if (remaining.length === 0) {
    libraries.set(sectionId, null);
    if (activeSectionId === sectionId) renderView();
    return;
  }

  libraries.set(sectionId, { ...current, collections: remaining });
}

function renderView(opts?: { initialCollectionId?: string; initialTag?: string }) {
  const token = ++renderToken;
  unmountSection?.();
  unmountSection = null;
  syncHeader();

  const section = getActiveSection();
  if (!section) {
    main.replaceChildren();
    renderNoSectionsState();
    return;
  }

  const currentLibrary = libraries.get(section.id) ?? null;
  if (!currentLibrary) {
    void renderEmptyState(section, token);
    return;
  }

  const displayLibrary: LoadedLibrary = section.displayTitle
    ? { ...currentLibrary, rootName: section.displayTitle }
    : currentLibrary;

  const handler = getSectionHandler(section.type);
  unmountSection = handler.mount(main, displayLibrary, {
    sectionId: section.id,
    onRemoveCollection: (id) => handleRemoveCollection(section.id, id),
    initialCollectionId: opts?.initialCollectionId,
    initialTag: opts?.initialTag,
  });
}

async function handleOpenFolder() {
  const section = getActiveSection();
  if (!section) {
    setNewSectionOpen(true);
    return;
  }

  let incoming: LoadedLibrary | null = null;
  if (supportsDirectoryPicker()) {
    const handle = await pickDirectoryHandle();
    if (!handle) return;
    await addSavedDirectoryHandle(section.id, handle);
    incoming = await scanDirectoryHandle(handle);
  } else {
    incoming = await pickDirectoryFallback();
  }

  if (!incoming || incoming.collections.length === 0) return;

  unmarkCollectionsRemoved(
    section.id,
    incoming.collections.map((c) => c.id),
  );
  const merged = mergeLibraries(libraries.get(section.id) ?? null, incoming);
  libraries.set(section.id, merged);

  if (activeSectionId === section.id) {
    renderView();
  }
}

// ---------- Quick-Jump Palette Logic ----------
interface QuickJumpItem {
  kind: 'Section' | 'Gallery' | 'Tag';
  title: string;
  subtitle: string;
  searchText: string;
  action: () => void;
}

let qjMatches: QuickJumpItem[] = [];
let qjActiveIdx = 0;

function collectQuickJumpItems(): QuickJumpItem[] {
  const items: QuickJumpItem[] = [];

  for (const section of userSections) {
    const handler = getSectionHandler(section.type);
    items.push({
      kind: 'Section',
      title: section.name,
      subtitle: handler.label,
      searchText: `${section.name} ${handler.label}`.toLowerCase(),
      action: () => {
        activeSectionId = section.id;
        renderSidebar();
        renderView();
      },
    });

    const lib = libraries.get(section.id);
    if (!lib) continue;

    const sectionTags = new Set<string>();

    for (const col of lib.collections) {
      if (section.type === 'books') {
        for (const item of col.items) {
          if (item.kind !== 'pdf') continue;
          const id = `${col.id}::${item.path}`;
          const orig = item.name.toLowerCase().endsWith('.pdf') ? item.name.slice(0, -4) : item.name;
          const display = getCollectionDisplayName(id, orig);
          const tags = getCollectionTags(id);
          for (const t of tags) sectionTags.add(t);

          items.push({
            kind: 'Gallery',
            title: display,
            subtitle: `${section.name} · PDF${tags.length ? ` · ${tags.join(', ')}` : ''}`,
            searchText: `${display} ${orig} ${section.name} ${tags.join(' ')}`.toLowerCase(),
            action: () => {
              activeSectionId = section.id;
              renderSidebar();
              renderView({ initialCollectionId: id });
            },
          });
        }
        continue;
      }

      const display = getCollectionDisplayName(col.id, col.name);
      const tags = getCollectionTags(col.id);
      for (const t of tags) sectionTags.add(t);

      items.push({
        kind: 'Gallery',
        title: display,
        subtitle: `${section.name}${tags.length ? ` · ${tags.join(', ')}` : ''}`,
        searchText: `${display} ${col.name} ${section.name} ${tags.join(' ')}`.toLowerCase(),
        action: () => {
          activeSectionId = section.id;
          renderSidebar();
          renderView({ initialCollectionId: col.id });
        },
      });
    }

    for (const tag of [...sectionTags].sort(compareNatural)) {
      items.push({
        kind: 'Tag',
        title: `#${tag}`,
        subtitle: `Filter ${section.name}`,
        searchText: `${tag} #${tag} ${section.name}`.toLowerCase(),
        action: () => {
          activeSectionId = section.id;
          renderSidebar();
          renderView({ initialTag: tag });
        },
      });
    }
  }

  return items;
}

function renderQuickJumpList() {
  const q = qjInput.value.trim().toLowerCase();
  const all = collectQuickJumpItems();
  qjMatches = (q.length === 0 ? all : all.filter((i) => i.searchText.includes(q))).slice(0, 40);
  qjActiveIdx = Math.min(qjActiveIdx, Math.max(0, qjMatches.length - 1));

  qjList.replaceChildren();
  if (qjMatches.length === 0) {
    qjList.append(el('div', 'px-3 py-6 text-center text-xs text-muted', 'No matches found.'));
    return;
  }

  qjMatches.forEach((item, idx) => {
    const row = el(
      'button',
      idx === qjActiveIdx
        ? 'flex w-full cursor-pointer items-center justify-between gap-3 rounded-lg bg-border px-3 py-2 text-left text-text'
        : 'flex w-full cursor-pointer items-center justify-between gap-3 rounded-lg bg-transparent px-3 py-2 text-left text-text hover:bg-bg/70',
    );
    row.type = 'button';

    const left = el('div', 'min-w-0 flex-1');
    left.append(
      el('div', 'truncate text-sm font-medium', item.title),
      el('div', 'truncate text-xs text-muted', item.subtitle),
    );
    const kindBadge = el(
      'span',
      'shrink-0 rounded border border-border bg-bg px-1.5 py-0.5 text-[0.65rem] text-muted',
      item.kind,
    );
    row.append(left, kindBadge);
    row.addEventListener('click', () => {
      setQuickJumpOpen(false);
      item.action();
    });
    qjList.append(row);
  });
}

function setQuickJumpOpen(open: boolean) {
  quickJumpOpen = open;
  setModalVisible(qjBackdrop, open);
  if (!open) return;
  qjInput.value = '';
  qjActiveIdx = 0;
  renderQuickJumpList();
  qjInput.focus();
}

// ---------- Modal Controls ----------
function setNewSectionOpen(open: boolean) {
  newSectionOpen = open;
  setModalVisible(newBackdrop, open);
  if (!open) {
    newSectionBtn.focus();
    return;
  }
  selectedType = SECTION_TYPES[0]?.type ?? 'comics';
  nameManuallyEdited = false;
  newNameInput.value = '';
  newDisplayTitleInput.value = '';
  syncTypeCards();
  newNameInput.focus();
}

function openDeleteModal(section: UserSection) {
  pendingDeleteSection = section;
  delMessage.textContent = `Delete "${section.name}" and its saved folder references? Files on your computer are never touched.`;
  setModalVisible(delBackdrop, true);
  delCancelBtn.focus();
}

function closeDeleteModal() {
  pendingDeleteSection = null;
  setModalVisible(delBackdrop, false);
}

async function setSettingsOpen(open: boolean) {
  settingsOpen = open;
  const token = ++settingsToken;
  setModalVisible(modalBackdrop, open);

  if (!open) {
    settingsBtn.focus();
    return;
  }

  modalStatus.textContent = '';
  backupStatus.textContent = '';
  nukeCheckbox.checked = false;
  nukeBtn.disabled = true;
  appThemeSelector.sync();

  const section = getActiveSection();
  sectionGroup.classList.toggle('hidden', !section);
  modalCloseBtn.focus();

  if (!section) return;

  const handler = getSectionHandler(section.type);
  sectionLabel.textContent = `${section.name} · ${handler.label}`;
  renameInput.value = section.name;
  displayTitleInput.value = section.displayTitle ?? '';
  modalClearSectionBtn.textContent = `Clear "${section.name}" database`;
  modalReopenBtn.disabled = true;
  modalReopenBtn.textContent = 'Checking saved folders...';

  const savedHandles = await getSavedDirectoryHandles(section.id);
  if (token !== settingsToken || !settingsOpen) return;

  if (savedHandles.length === 0) {
    modalReopenBtn.disabled = true;
    modalReopenBtn.textContent = 'No saved folders to reopen';
  } else {
    modalReopenBtn.disabled = false;
    modalReopenBtn.textContent =
      savedHandles.length === 1
        ? `Reopen "${savedHandles[0]?.name ?? 'Folder'}"`
        : `Reopen ${savedHandles.length} saved folders`;
  }
}

// ---------- Event Bindings ----------
menuBtn.addEventListener('click', () => {
  if (desktopMediaQuery.matches) {
    desktopSidebarOpen = !desktopSidebarOpen;
    saveSidebarPref(desktopSidebarOpen);
  } else {
    mobileSidebarOpen = !mobileSidebarOpen;
  }
  syncSidebar();
});
desktopMediaQuery.addEventListener('change', syncSidebar);
sidebarBackdrop.addEventListener('click', () => setMobileSidebarOpen(false));
newSectionBtn.addEventListener('click', () => setNewSectionOpen(true));
quickJumpBtn.addEventListener('click', () => setQuickJumpOpen(true));
openBtn.addEventListener('click', () => void handleOpenFolder());
settingsBtn.addEventListener('click', () => void setSettingsOpen(true));

// Quick-Jump events
qjBackdrop.addEventListener('click', (ev) => {
  if (ev.target === qjBackdrop) setQuickJumpOpen(false);
});
qjInput.addEventListener('input', () => {
  qjActiveIdx = 0;
  renderQuickJumpList();
});
qjInput.addEventListener('keydown', (ev) => {
  if (ev.key === 'ArrowDown') {
    ev.preventDefault();
    if (qjMatches.length > 0) {
      qjActiveIdx = (qjActiveIdx + 1) % qjMatches.length;
      renderQuickJumpList();
    }
  } else if (ev.key === 'ArrowUp') {
    ev.preventDefault();
    if (qjMatches.length > 0) {
      qjActiveIdx = (qjActiveIdx - 1 + qjMatches.length) % qjMatches.length;
      renderQuickJumpList();
    }
  } else if (ev.key === 'Enter') {
    ev.preventDefault();
    const chosen = qjMatches[qjActiveIdx];
    if (chosen) {
      setQuickJumpOpen(false);
      chosen.action();
    }
  }
});

// Drag & Drop folders/files
let dragDepth = 0;
const hasFiles = (ev: DragEvent): boolean =>
  Array.from(ev.dataTransfer?.types ?? []).includes('Files');

window.addEventListener('dragenter', (ev) => {
  if (!hasFiles(ev)) return;
  ev.preventDefault();
  dragDepth++;
  const section = getActiveSection();
  dropTitle.textContent = section ? `Drop to add to "${section.name}"` : 'Create a section first';
  dropSub.textContent = section ? getSectionHandler(section.type).label : '';
  dropOverlay.classList.remove('hidden');
  dropOverlay.classList.add('flex');
});

window.addEventListener('dragover', (ev) => {
  if (!hasFiles(ev)) return;
  ev.preventDefault();
});

window.addEventListener('dragleave', () => {
  if (dragDepth === 0) return;
  dragDepth--;
  if (dragDepth === 0) {
    dropOverlay.classList.add('hidden');
    dropOverlay.classList.remove('flex');
  }
});

window.addEventListener('drop', (ev) => {
  if (!hasFiles(ev)) return;
  ev.preventDefault();
  dragDepth = 0;
  dropOverlay.classList.add('hidden');
  dropOverlay.classList.remove('flex');

  const section = getActiveSection();
  const transfer = ev.dataTransfer;
  if (!section || !transfer) return;

  void scanDroppedItems(transfer).then(async ({ handles, library }) => {
    if (!library) return;
    for (const h of handles) {
      await addSavedDirectoryHandle(section.id, h);
    }
    unmarkCollectionsRemoved(
      section.id,
      library.collections.map((c) => c.id),
    );
    const merged = mergeLibraries(libraries.get(section.id) ?? null, library);
    libraries.set(section.id, merged);
    if (activeSectionId === section.id) renderView();
  });
});

// New Section modal
newCloseBtn.addEventListener('click', () => setNewSectionOpen(false));
newCancelBtn.addEventListener('click', () => setNewSectionOpen(false));
newBackdrop.addEventListener('click', (ev) => {
  if (ev.target === newBackdrop) setNewSectionOpen(false);
});
newPanel.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const name = newNameInput.value.trim();
  if (!name) return;
  const displayTitle = newDisplayTitleInput.value.trim() || undefined;

  const created: UserSection = {
    id: crypto.randomUUID(),
    name,
    displayTitle,
    type: selectedType,
    createdAt: Date.now(),
  };
  userSections = [...userSections, created];
  saveUserSections(userSections);
  activeSectionId = created.id;
  setNewSectionOpen(false);
  setMobileSidebarOpen(false);
  renderSidebar();
  renderView();
});

// Delete Section modal
delCloseBtn.addEventListener('click', closeDeleteModal);
delCancelBtn.addEventListener('click', closeDeleteModal);
delBackdrop.addEventListener('click', (ev) => {
  if (ev.target === delBackdrop) closeDeleteModal();
});
delConfirmBtn.addEventListener('click', async () => {
  const target = pendingDeleteSection;
  if (!target) return;
  closeDeleteModal();

  await clearSectionData(target.id, getItemKeysForSection(target.id));
  libraries.delete(target.id);
  userSections = userSections.filter((s) => s.id !== target.id);
  saveUserSections(userSections);

  if (activeSectionId === target.id) {
    activeSectionId = userSections[0]?.id ?? null;
  }
  renderSidebar();
  renderView();
});

// Settings modal
modalCloseBtn.addEventListener('click', () => void setSettingsOpen(false));
modalDoneBtn.addEventListener('click', () => void setSettingsOpen(false));
modalBackdrop.addEventListener('click', (ev) => {
  if (ev.target === modalBackdrop) void setSettingsOpen(false);
});

titlesForm.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const section = getActiveSection();
  const nextName = renameInput.value.trim();
  if (!section || !nextName) return;

  const nextDisplayTitle = displayTitleInput.value.trim() || undefined;
  const displayTitleChanged = nextDisplayTitle !== section.displayTitle;

  userSections = userSections.map((s) =>
    s.id === section.id ? { ...s, name: nextName, displayTitle: nextDisplayTitle } : s,
  );
  saveUserSections(userSections);

  sectionLabel.textContent = `${nextName} · ${getSectionHandler(section.type).label}`;
  modalClearSectionBtn.textContent = `Clear "${nextName}" database`;
  modalStatus.textContent = 'Titles saved.';
  renderSidebar();
  syncHeader();

  if (displayTitleChanged) renderView();
});

exportBtn.addEventListener('click', async () => {
  try {
    const data = await exportBackupData();
    const json = JSON.stringify(data, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const dateStamp = new Date().toISOString().slice(0, 10);

    const a = document.createElement('a');
    a.href = url;
    a.download = `arrhythmia-backup-${dateStamp}.json`;
    a.click();
    URL.revokeObjectURL(url);
    backupStatus.textContent = 'Backup exported.';
  } catch {
    backupStatus.textContent = 'Failed to export backup.';
  }
});

importBtn.addEventListener('click', () => {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const summary = await importBackupData(text);
      initTheme();
      userSections = getUserSections();
      if (!activeSectionId || !userSections.some((s) => s.id === activeSectionId)) {
        activeSectionId = userSections[0]?.id ?? null;
      }
      renderSidebar();
      renderView();
      backupStatus.textContent = `Imported ${summary.sectionsCount} sections, ${summary.tagsCount} tagged items, ${summary.progressCount} progress entries.`;
    } catch {
      backupStatus.textContent = 'Invalid backup JSON file.';
    }
  });
  input.click();
});

nukeCheckbox.addEventListener('change', () => {
  nukeBtn.disabled = !nukeCheckbox.checked;
});

modalReopenBtn.addEventListener('click', async () => {
  const section = getActiveSection();
  if (!section) return;
  const result = await reopenSectionFolders(section.id);
  if (result === 'ok') {
    void setSettingsOpen(false);
  } else {
    modalStatus.textContent = 'No media found in saved folders (permission denied or moved).';
  }
});

modalClearSectionBtn.addEventListener('click', async () => {
  const section = getActiveSection();
  if (!section) return;
  await clearSectionData(section.id, getItemKeysForSection(section.id));
  libraries.set(section.id, null);
  if (activeSectionId === section.id) {
    renderView();
  }
  modalReopenBtn.disabled = true;
  modalReopenBtn.textContent = 'No saved folders to reopen';
  modalStatus.textContent = `Cleared saved data for "${section.name}".`;
});

nukeBtn.addEventListener('click', async () => {
  if (!nukeCheckbox.checked) return;
  await nukeAllData();
  initTheme();
  libraries.clear();
  userSections = getUserSections();
  activeSectionId = userSections[0]?.id ?? null;
  void setSettingsOpen(false);
  renderSidebar();
  renderView();
});

window.addEventListener('keydown', (ev) => {
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') {
    ev.preventDefault();
    setQuickJumpOpen(!quickJumpOpen);
    return;
  }

  if (ev.key !== 'Escape') return;
  if (quickJumpOpen) setQuickJumpOpen(false);
  else if (newSectionOpen) setNewSectionOpen(false);
  else if (pendingDeleteSection) closeDeleteModal();
  else if (settingsOpen) void setSettingsOpen(false);
  else if (mobileSidebarOpen) setMobileSidebarOpen(false);
});

syncSidebar();
renderSidebar();
renderView();