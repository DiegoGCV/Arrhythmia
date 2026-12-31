import { compareNatural } from './image-utils';
import { parseTagsInput } from './storage';

const TAG_BADGE_BASE =
  'inline-block rounded-full border px-2 py-0.5 text-[0.65rem] leading-tight transition-colors';
const TAG_BADGE_STATIC = `${TAG_BADGE_BASE} border-border bg-bg text-muted`;

function makeTagEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * Renders small clickable tag pill badges for a gallery card.
 * Must be placed outside any card <button> so buttons are never nested.
 */
export function renderTagBadges(
  container: HTMLElement,
  tags: string[],
  options?: {
    maxVisible?: number;
    selectedTags?: Set<string>;
    onTagClick?: (tag: string) => void;
  },
): void {
  const maxVisible = options?.maxVisible ?? 3;
  const selectedTags = options?.selectedTags;
  const onTagClick = options?.onTagClick;

  container.replaceChildren();
  container.classList.toggle('hidden', tags.length === 0);
  if (tags.length === 0) return;

  const visible = tags.slice(0, maxVisible);
  for (const tag of visible) {
    if (onTagClick) {
      const isActive = selectedTags?.has(tag) ?? false;
      const chip = makeTagEl(
        'button',
        isActive
          ? `${TAG_BADGE_BASE} cursor-pointer border-accent bg-stageccent font-medium text-[#0b0b0e]`
          : `${TAG_BADGE_BASE} cursor-pointer border-border bg-bg text-muted hover:border-accent hover:text-text`,
        tag,
      );
      chip.type = 'button';
      chip.setAttribute('aria-pressed', String(isActive));
      chip.title = isActive ? `Remove "${tag}" filter` : `Filter by "${tag}"`;
      chip.addEventListener('click', (ev) => {
        ev.stopPropagation();
        onTagClick(tag);
      });
      container.append(chip);
    } else {
      container.append(makeTagEl('span', TAG_BADGE_STATIC, tag));
    }
  }

  const extra = tags.length - visible.length;
  if (extra > 0) {
    container.append(makeTagEl('span', TAG_BADGE_STATIC, `+${extra}`));
  }
}

/**
 * Reusable comma-separated tag editor with live chip preview for Settings modals.
 */
export function createTagsEditor(
  getTags: () => string[],
  onSave: (tags: string[]) => void,
): { row: HTMLElement; sync: () => void; commit: () => void } {
  const row = makeTagEl('div', 'flex flex-col gap-2');

  const labelWrap = makeTagEl('div', 'flex flex-col gap-0.5');
  labelWrap.append(
    makeTagEl('div', 'text-sm font-medium text-text', 'Tags'),
    makeTagEl('div', 'text-xs text-muted', 'Separate with commas (e.g. action, suspense, horror).'),
  );

  const inputRow = makeTagEl('div', 'flex gap-2');
  const input = makeTagEl(
    'input',
    'min-w-0 flex-1 rounded-lg border border-border bg-bg px-3 py-1.5 text-sm text-text outline-none focus:border-accent',
  );
  input.type = 'text';
  input.placeholder = 'action, suspense, horror';
  input.setAttribute('aria-label', 'Gallery tags');

  const saveBtn = makeTagEl(
    'button',
    'shrink-0 cursor-pointer rounded-[7px] border border-border bg-transparent px-3 py-1.5 text-xs font-medium text-text hover:border-accent',
    'Save',
  );
  saveBtn.type = 'button';

  inputRow.append(input, saveBtn);

  const preview = makeTagEl('div', 'flex flex-wrap gap-1');
  const status = makeTagEl('div', 'min-h-3.5 text-[0.7rem] text-muted');
  status.setAttribute('role', 'status');

  const renderPreview = (tags: string[]) => {
    preview.replaceChildren();
    for (const tag of tags) {
      preview.append(makeTagEl('span', TAG_BADGE_STATIC, tag));
    }
  };

  const commit = () => {
    const parsed = parseTagsInput(input.value);
    onSave(parsed);
    input.value = parsed.join(', ');
    renderPreview(parsed);
    status.textContent = parsed.length === 0 ? 'Tags cleared.' : `Saved ${parsed.length} tags.`;
  };

  const sync = () => {
    const current = getTags();
    input.value = current.join(', ');
    renderPreview(current);
    status.textContent = '';
  };

  input.addEventListener('input', () => {
    renderPreview(parseTagsInput(input.value));
    status.textContent = '';
  });

  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      commit();
    }
  });

  saveBtn.addEventListener('click', commit);

  sync();
  row.append(labelWrap, inputRow, preview, status);
  return { row, sync, commit };
}

/**
 * Reusable per-gallery custom display name editor for Settings modals.
 */
export function createDisplayNameEditor(
  originalName: string,
  getCustomName: () => string,
  onSave: (name: string) => void,
): { row: HTMLElement; sync: () => void; commit: () => void } {
  const row = makeTagEl('div', 'flex flex-col gap-2');

  const labelWrap = makeTagEl('div', 'flex flex-col gap-0.5');
  labelWrap.append(
    makeTagEl('div', 'text-sm font-medium text-text', 'Display Name'),
    makeTagEl('div', 'text-xs text-muted', `Leave blank to use "${originalName}".`),
  );

  const inputRow = makeTagEl('div', 'flex gap-2');
  const input = makeTagEl(
    'input',
    'min-w-0 flex-1 rounded-lg border border-border bg-bg px-3 py-1.5 text-sm text-text outline-none focus:border-accent',
  );
  input.type = 'text';
  input.placeholder = originalName;
  input.maxLength = 96;
  input.setAttribute('aria-label', 'Gallery display name');

  const saveBtn = makeTagEl(
    'button',
    'shrink-0 cursor-pointer rounded-[7px] border border-border bg-transparent px-3 py-1.5 text-xs font-medium text-text hover:border-accent',
    'Save',
  );
  saveBtn.type = 'button';

  const status = makeTagEl('div', 'min-h-3.5 text-[0.7rem] text-muted');
  status.setAttribute('role', 'status');

  const commit = () => {
    const trimmed = input.value.trim();
    onSave(trimmed);
    input.value = trimmed;
    status.textContent = trimmed ? 'Display name saved.' : 'Reverted to folder name.';
  };

  const sync = () => {
    input.value = getCustomName();
    status.textContent = '';
  };

  input.addEventListener('input', () => {
    status.textContent = '';
  });

  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      commit();
    }
  });

  saveBtn.addEventListener('click', commit);

  inputRow.append(input, saveBtn);
  sync();
  row.append(labelWrap, inputRow, status);
  return { row, sync, commit };
}

/**
 * Renders clickable filter chips for all unique tags across the active section.
 * Multiple selected tags use AND matching.
 */
export function renderTagFilterBar(
  bar: HTMLElement,
  allTagsLists: string[][],
  selectedTags: Set<string>,
  onChange: () => void,
): void {
  const unique = new Set<string>();
  for (const list of allTagsLists) {
    for (const tag of list) unique.add(tag);
  }

  for (const active of [...selectedTags]) {
    if (!unique.has(active)) selectedTags.delete(active);
  }

  const sorted = [...unique].sort(compareNatural);
  bar.replaceChildren();
  bar.classList.toggle('hidden', sorted.length === 0);
  bar.classList.toggle('flex', sorted.length > 0);
  if (sorted.length === 0) return;

  for (const tag of sorted) {
    const isActive = selectedTags.has(tag);
    const chip = makeTagEl(
      'button',
      isActive
        ? 'cursor-pointer rounded-full border border-accent bg-stageccent px-2.5 py-0.5 text-xs font-medium text-[#0b0b0e]'
        : 'cursor-pointer rounded-full border border-border bg-surface px-2.5 py-0.5 text-xs text-muted hover:border-accent hover:text-text',
      tag,
    );
    chip.type = 'button';
    chip.setAttribute('aria-pressed', String(isActive));
    chip.addEventListener('click', () => {
      if (selectedTags.has(tag)) selectedTags.delete(tag);
      else selectedTags.add(tag);
      onChange();
    });
    bar.append(chip);
  }

  if (selectedTags.size > 0) {
    const clearBtn = makeTagEl(
      'button',
      'cursor-pointer rounded-full border border-transparent bg-transparent px-2 py-0.5 text-xs text-muted hover:text-text',
      'Clear tags',
    );
    clearBtn.type = 'button';
    clearBtn.addEventListener('click', () => {
      selectedTags.clear();
      onChange();
    });
    bar.append(clearBtn);
  }
}

export function matchesSelectedTags(itemTags: string[], selectedTags: Set<string>): boolean {
  if (selectedTags.size === 0) return true;
  for (const req of selectedTags) {
    if (!itemTags.includes(req)) return false;
  }
  return true;
}
