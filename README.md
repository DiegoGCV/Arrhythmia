# Arrhythmia

A lightweight, local-first, offline-capable **PWA** for browsing comics, manga, photos, videos, and PDFs directly from your computer. There is no backend and no uploading—your files stay on disk.

## Features

### Custom Sections & Sidebar
- Create as many sections as you want (e.g., *Comics*, *Manga*, *Trips*, *Manuals*) backed by one of three gallery types:
  - **Comic / Manga** — Page reader with **Single**, **Double**, and **Webtoon** modes, **LTR / RTL** direction, **Fit Height / Fit Width**, reading progress bars, and strict image-only filtering.
  - **Photos & Videos** — Folder and album grids with **All / Photos / Videos** filters, a simple full-screen lightbox, and an optional **Info** panel displaying file details and lazy-loaded EXIF metadata (`exifr`).
  - **Books / PDFs** — Typographic bookshelf powered by the browser's built-in PDF viewer (`#page=N`) with a manual page tracker, reading status, and an **Open in New Tab** fallback.
- Collapsible **left sidebar** toggled via the `☰` button next to the title (state persists on desktop; slide-over drawer on mobile).
- Customizable **Section Name** (sidebar), optional **Displayed Title** (overrides the loaded folder heading), and per-gallery **Display Name** overrides.

### Local Folder Handling & Persistence
- **Additive folder loading** via **Open / Add Folder** or **drag & drop** directly onto the window.
- Remembers opened folders per section in IndexedDB using the File System Access API (`showDirectoryPicker`), with an `<input webkitdirectory>` fallback for Firefox and Safari.
- Independent **Reopen saved folders** and **Clear section database** actions per section (clearing one section leaves others and their progress intact).
- Checkbox-gated **Delete Entire Database** option that leaves the app completely empty (does not recreate default sections on reload).
- **Export / Import Backup (`.json`)** for sections, custom names, tags, hidden items, reading progress, and reader preferences. *(Note: browser folder handles cannot be serialized to JSON, so folders must be re-selected once on a new device.)*

### Organization, Filtering & Viewing
- **Quick-Jump Palette (`Ctrl+K` / `Cmd+K`)** to search and jump directly to any section, gallery, or tag from anywhere in the app.
- **Tags** — Add comma-separated tags (e.g., `action, suspense, horror`) inside each gallery's **Settings** modal. Badges appear on cards, are clickable to filter immediately, and combine with AND logic alongside name search.
- **Reading status badges & filter** (`All` / `Unread` / `In Progress` / `Finished`) with **Mark as Read** and **Reset Progress** controls in Comics and Books.
- **Sort dropdown** in every section (Name A–Z / Z–A, Recently Read, Page/Item Count, Progress, or File Size depending on section type).
- **Zoom & pan** in Comics (Single & Double) and Photos: double-click or `Ctrl` + scroll wheel to zoom, drag to pan, and `0` to reset.
- **Memory-safe media handling**: downscaled WebP thumbnails via `createImageBitmap`, bounded LRU `ObjectURL` caching for images, lazy adjacent-page preloading in Comics, and immediate video pausing/URL revocation when leaving a video.
- **Remove gallery (`×`)** on the upper-right of each card (persisted per section; re-adding the folder explicitly restores removed entries).

## Supported File Types

| Kind | Extensions |
| --- | --- |
| **Images** | `.png`, `.jpg`, `.jpeg`, `.webp`, `.avif`, `.gif`, `.bmp` |
| **Videos** | `.mp4`, `.webm`, `.mov`, `.m4v`, `.ogg`, `.ogv`, `.mkv` |
| **Books** | `.pdf` |

Files with other extensions are ignored automatically. Each section strictly filters to its supported media kind(s).

## Keyboard Shortcuts

### Global
| Shortcut | Action |
| --- | --- |
| `Ctrl+K` / `Cmd+K` | Open Quick-Jump palette |
| `Esc` | Close active modal or mobile sidebar |

### Comic / Manga Reader
| Shortcut | Action |
| --- | --- |
| `←` / `→` | Previous / next page (respects **LTR / RTL** setting) |
| `Space` | Next page |
| `Ctrl` + Scroll / Double-click | Zoom in or toggle `2×` zoom |
| `0` | Reset zoom |
| `F` | Toggle fullscreen |
| `Esc` | Close settings modal, or return to library |

### Photos & Videos Viewer
| Shortcut | Action |
| --- | --- |
| `←` / `→` | Previous / next item |
| `Space` | Play / pause video |
| `M` | Mute / unmute video |
| `J` / `L` or `Shift + ←/→` | Seek video `-5s` / `+5s` |
| `Ctrl` + Scroll / Double-click | Zoom image |
| `0` | Reset image zoom |
| `F` | Toggle fullscreen |
| `Esc` | Close Info panel, or return to album |

### Books / PDFs Viewer
| Shortcut | Action |
| --- | --- |
| `F` | Toggle fullscreen |
| `Esc` | Close settings modal, or return to shelf |

## Folder Structure Example

Arrhythmia works with nested folders or a single flat folder selected directly:

```text
Comics/
├── Comic One/
│   ├── 1.png
│   ├── 2.png
│   └── 10.png
└── Series Two/
    ├── Vol 1/
    │   └── 1.webp
    └── Vol 2/
        └── 1.webp

Books/
├── Dune.pdf
└── Guides/
    └── TypeScript Handbook.pdf
```

Files and folders are sorted using natural numeric order (`1`, `2`, `10`).

## Tech Stack

- **Runtime:** Node `>= 26.15.1` (`.nvmrc` pinned to `26.15.1`)
- **Language & Bundler:** TypeScript `7.1.2`, Vite `8.4.6`
- **Styling:** Tailwind CSS v4 (`@tailwindcss/vite`)
- **PWA & Icons:** `vite-plugin-pwa`, `@vite-pwa/assets-generator`, `sharp`
- **Linting & Formatting:** Biome `2.6.12`
- **Runtime Dependencies:** `idb` (IndexedDB wrapper), `exifr` (lazy EXIF metadata parsing)

## Getting Started

```bash
npm install
npm run generate-pwa-assets
npm run dev
```

Build and preview the production PWA locally (you can install it from your browser's address bar):

```bash
npm run build
npm run preview
```

## Available Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the Vite development server |
| `npm run build` | Run TypeScript typechecking and build `dist/` |
| `npm run preview` | Serve `dist/` locally to test the PWA |
| `npm run generate-pwa-assets` | Generate PNG/ICO PWA icons from `public/icon.svg` |
| `npm run check` | Run Biome lint, format, and import checks |
| `npm run check:fix` | Auto-fix Biome issues |
| `npm run format` | Format files with Biome |
| `npm run typecheck` | Run `tsc --noEmit` |

## Project Layout

```text
arrhythmia/
├── .nvmrc
├── biome.json
├── index.html
├── package.json
├── pwa-assets.config.ts
├── tsconfig.json
├── vite.config.ts
├── public/
│   └── icon.svg
└── src/
    ├── main.ts
    ├── styles.css
    ├── core/
    │   ├── fs-loader.ts       # File System Access API, drag & drop, fallback loader
    │   ├── image-utils.ts     # Extension checks, natural sort, LRU cache, thumbnails
    │   ├── storage.ts         # IndexedDB + localStorage persistence, backup/restore
    │   ├── tags-ui.ts         # Reusable tag badges, editors, and filter chips
    │   ├── types.ts           # Shared section and media types
    │   └── zoom-pan.ts        # Shared zoom & pan controller
    └── sections/
        ├── registry.ts        # Gallery type registry
        ├── books/
        │   └── books-section.ts
        ├── comics/
        │   └── comics-section.ts
        └── photos/
            └── photos-section.ts
```

## Browser Notes

- **Chromium (Chrome, Edge, Brave, Arc):** Full support for persistent folder handles (`showDirectoryPicker`), drag & drop handles (`getAsFileSystemHandle`), and PWA installation.
- **Firefox / Safari:** Folder loading works via the `<input webkitdirectory>` fallback, though handles cannot persist across browser restarts.
- **Video codecs:** Playback and video poster frame generation depend on codecs supported by your browser. Unsupported formats fall back gracefully to a labeled video tile.

## Adding a New Section Type

1. Add a new key to `SectionType` in `src/core/types.ts` (and `VALID_TYPES` in `src/core/storage.ts`).
2. Create `src/sections/<name>/<name>-section.ts` exporting a `GallerySection` object.
3. Register it in `src/sections/registry.ts`.
4. Add its hint and default name entries in `EMPTY_HINT` and `DEFAULT_SECTION_NAME` in `src/main.ts`.