import { registerSW } from 'virtual:pwa-register';
import {
  ensureReadPermission,
  pickDirectoryFallback,
  pickDirectoryHandle,
  scanDirectoryHandle,
  supportsDirectoryPicker,
} from './core/fs-loader';
import { getLastDirectoryHandle, saveLastDirectoryHandle } from './core/storage';
import type { LoadedLibrary, SectionId } from './core/types';
import { getSection, SECTIONS } from './sections/registry';
import './styles.css';

registerSW({ immediate: true });

const BTN_PRIMARY =
  'cursor-pointer rounded-[7px] border border-transparent bg-accent px-3.5 py-[0.42rem] text-[0.85rem] font-medium text-[#0b0b0e] hover:brightness-110';
const BTN_GHOST =
  'cursor-pointer rounded-[7px] border border-border bg-transparent px-3.5 py-[0.42rem] text-[0.85rem] font-medium text-text hover:border-accent';
const NAV_BTN_BASE = 'cursor-pointer rounded-md border-0 px-2.5 py-1.5 text-[0.88rem]';

let activeSectionId: SectionId = 'comics';
let currentLibrary: LoadedLibrary | null = null;
let unmountSection: (() => void) | null = null;

const app = document.querySelector<HTMLElement>('#app');
if (!app) throw new Error('Missing #app container');

const header = document.createElement('header');
header.className = 'flex items-center gap-4 border-b border-border bg-surface px-5 py-2.5';

const brand = document.createElement('div');
brand.className = 'text-base font-bold tracking-[-0.01em]';
brand.textContent = 'Arrhythmia';

const nav = document.createElement('nav');
nav.className = 'flex flex-1 gap-1';

const actions = document.createElement('div');

const openBtn = document.createElement('button');
openBtn.type = 'button';
openBtn.className = BTN_PRIMARY;
openBtn.textContent = 'Open Folder';

actions.append(openBtn);
header.append(brand, nav, actions);

const main = document.createElement('main');

app.replaceChildren(header, main);

function renderNav() {
  nav.replaceChildren();
  for (const section of SECTIONS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className =
      section.id === activeSectionId
        ? `${NAV_BTN_BASE} bg-border text-text`
        : `${NAV_BTN_BASE} bg-transparent text-muted hover:text-text`;
    btn.textContent = section.label;
    btn.addEventListener('click', () => {
      activeSectionId = section.id;
      renderNav();
      renderView();
    });
    nav.append(btn);
  }
}

async function renderEmptyState() {
  main.replaceChildren();
  const box = document.createElement('div');
  box.className = 'mx-auto mt-[18vh] max-w-[480px] px-5 text-center';

  const heading = document.createElement('h1');
  heading.className = 'm-0 mb-2 text-2xl font-semibold';
  heading.textContent = 'Open a local folder';

  const desc = document.createElement('p');
  desc.className = 'm-0 mb-6 leading-relaxed text-muted';
  desc.textContent =
    'Select a folder like Comics/ containing comic subfolders (1.png, 2.png, ...). Files stay completely local on your device.';

  const ctaRow = document.createElement('div');
  ctaRow.className = 'flex flex-wrap justify-center gap-3';

  const pickBtn = document.createElement('button');
  pickBtn.type = 'button';
  pickBtn.className = BTN_PRIMARY;
  pickBtn.textContent = 'Choose Folder';
  pickBtn.addEventListener('click', () => void handleOpenFolder());

  ctaRow.append(pickBtn);

  const lastHandle = await getLastDirectoryHandle();
  if (lastHandle) {
    const reopenBtn = document.createElement('button');
    reopenBtn.type = 'button';
    reopenBtn.className = BTN_GHOST;
    reopenBtn.textContent = `Reopen "${lastHandle.name}"`;
    reopenBtn.addEventListener('click', async () => {
      const granted = await ensureReadPermission(lastHandle);
      if (!granted) return;
      currentLibrary = await scanDirectoryHandle(lastHandle);
      renderView();
    });
    ctaRow.append(reopenBtn);
  }

  box.append(heading, desc, ctaRow);
  main.append(box);
}

function renderView() {
  unmountSection?.();
  unmountSection = null;

  if (!currentLibrary) {
    void renderEmptyState();
    return;
  }

  const section = getSection(activeSectionId);
  unmountSection = section.mount(main, currentLibrary);
}

async function handleOpenFolder() {
  if (supportsDirectoryPicker()) {
    const handle = await pickDirectoryHandle();
    if (!handle) return;
    await saveLastDirectoryHandle(handle);
    currentLibrary = await scanDirectoryHandle(handle);
  } else {
    const lib = await pickDirectoryFallback();
    if (!lib) return;
    currentLibrary = lib;
  }

  renderView();
}

openBtn.addEventListener('click', () => void handleOpenFolder());

renderNav();
renderView();
