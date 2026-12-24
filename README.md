# Foliq Studio

Foliq Studio is a local-first wedding album editor in alpha. React + TypeScript + Vite, with a Tauri 2 desktop shell. The editor runs now in a browser; native compilation is pending a Rust toolchain.

[Try the web demo](https://rijalkash91.github.io/foliq-studio/) · [Report a bug or suggest a feature](https://github.com/rijalkash91/foliq-studio/issues)

## Run the editor

```sh
npm ci
npm run dev
```

Open **http://127.0.0.1:1420**. A six-spread sample wedding album opens on first launch. Sample photos are bundled, so the running editor needs no internet access. Keep the local server running while using the browser build. Use the same browser and origin to recover the same local project.

```sh
npm run build       # TypeScript checks and production bundle
npm run preview     # Serve the production bundle on the same origin
npm test            # Document geometry and transactional storage tests
npm run test:e2e    # Chrome end-to-end tests (requires installed Google Chrome)
```

Node 22.18+ or a modern Node 24/26 release is recommended; the test command uses native TypeScript stripping. This build was developed with Node 26.7.0. Dependencies are locked in package-lock.json.

## Contribute

Open an [issue](https://github.com/rijalkash91/foliq-studio/issues) for a bug or feature, or fork the repository for a pull request. Good starting points are browser usability, layout presets, proof export and tests for project recovery. Check [the build status](docs/BUILD_STATUS.md) before taking on a larger feature.

1. Run `npm ci` and `npm run dev` from your fork.
2. Make the change on a branch. Use the bundled sample album or synthetic test images in reports and fixtures.
3. Run `npm test` and `npm run build`. For editor, storage or export changes, also run `npm run test:e2e` with Google Chrome installed.
4. Open a pull request with reproduction steps or a before/after example, plus the checks you ran.

The project owner hasn't selected a source-code license yet. The demo photos carry their own source credits.

## What works

- Managed JPEG, PNG and WebP import, local original storage, search, selection, drag to place, and an editable sample album.
- Album dimensions, target PPI, safe-zone guides and stored bleed preset.
- A catalog of 18 layout presets for 1–8 photos, filtered by available geometry, including edge-to-edge layouts, fold avoidance, opening-right / closing-left pages, spread background colors and saved custom templates.
- Normalized crops, drag to pan, crop zoom/reset, stable frame IDs, up to 50 persisted undo/redo steps, spread duplication/reordering and locks.
- Essentials, Studio and Focus workspaces; light/dark themes; preview that disables canvas editing.
- Transactional IndexedDB autosave after 600 ms of inactivity, recovery on reload, and portable `.foliq` download/open including current original files, even when an autosave write fails.
- Retouch refresh across all usages: matching proportions preserve crops; different proportions refit crops and require review. All prior original versions remain in local storage for undo. CSV includes every usage; filename list is unique.
- Live preflight checks for missing stored originals, out-of-bounds geometry, fold crossings, effective PPI, empty spreads and retouch review. Findings navigate to their exact spread/frame.
- **Export for Print** (Mac app): full-resolution sRGB JPEGs without a watermark, 300 PPI unless you choose otherwise, with optional bleed. Test on copies. Not lab-certified. Do not send production jobs without validation.
- Watermarked JPEG screen proofs (72/100/150 PPI), whole-album ZIPs and a revision-specific report. Opening/closing pages export only the active single page.

## Shortcuts

| Shortcut                 | Action                                             |
| ------------------------ | -------------------------------------------------- |
| ⌘/Ctrl Z                 | Undo                                               |
| ⇧⌘/Ctrl Z                | Redo                                               |
| ⌘/Ctrl S                 | Save project; in the browser, download a backup    |
| ⇧⌘S, ⌘N, ⌘O (desktop)    | Save as, New project, Open project                 |
| ⌘/Ctrl A                 | Select all photos shown in the library             |
| Delete / Backspace       | Remove the selected photo from the spread          |
| ← / →                    | Previous / next spread                             |
| ↑ / ↓                    | Previous / next layout                             |
| Tab, with canvas focused | Focus workspace, and back to the previous one      |
| Escape                   | Close dialog, clear the selection or leave preview |

Normal field and dialog keyboard navigation is preserved.

## Current boundaries

This is an **editor alpha, not a print-pilot release**. Print files are always sRGB and have not been checked against a test print or any lab; there is no PDF, TrimBox or lab profile. CMYK photos are refused. Screen proofs can optionally include the project bleed using extended edge pixels. No print-readiness or crash-recovery certification is claimed.

Portable import supports Foliq Studio v1 projects. V4–V6 migration needs a representative portable fixture with cleared photo rights.

The current storage adapter is IndexedDB, including inside the scaffolded native shell. SQLite, linked folders/relinking, native file watching, image proxies, background processing, libvips/Little CMS, proofing links and client approvals are pending. Original versions are deliberately retained; storage reclamation is not yet implemented. Image import is limited to 100 MB / 120 MP per file, 8 frames per spread; portable open is limited to 500 MB. The full-resolution browser path has not been benchmarked with 1,000 photos. Download portable backups regularly: browser storage can be removed by clearing site data, private-browsing shutdown, storage eviction or an OS reset.

New Album replaces the active working album and keeps the prior state in Undo. There is no multi-project library yet; save an independent portable backup before switching jobs. Portable backups contain the current document/originals, not the undo timeline. These full-resolution backups preserve the user's originals and must not be used as client proofs.

## Desktop development

The checked-in `src-tauri` shell follows the [Tauri 2 Vite integration](https://v2.tauri.app/start/frontend/vite/). First install the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/), including Rust and macOS Command Line Tools, then:

```sh
npm run tauri dev
npm run tauri build -- --no-bundle
```

The native shell compiles and runs on Apple Silicon. **Save project** (⌘S) asks for a file once and then writes to it again, also after a restart; **Save as…** (⇧⌘S) switches to another file. **Open project…** (⌘O) and **New project** (⌘N) ask about unsaved changes first, and an opened file becomes the file that ⌘S writes to. Closing or quitting with unsaved changes asks too. The header shows whether that file is current; IndexedDB is only the recovery copy. New projects link to the chosen photos instead of copying them, and mark photos that were moved or changed ([format](docs/PROJECT_FORMAT.md)). Older projects keep their embedded originals and the 500 MB limit until **Convert to linked photos…** saves a new file with the photos in a folder beside it. The app opens with a start screen that lists recent projects; it can be turned off there. A linked project is also written to its file automatically, 2 seconds after an edit; older projects are saved only with ⌘S. Backups, screen proofs and CSV files are saved through the native save dialog: `save_file` writes a temporary file beside the chosen location and renames it, so a failed save leaves no partial file. macOS can also ask once for access to folders such as Downloads. Installer bundling is disabled until native storage, signing, final app icons and distribution are implemented. This is an unsigned development build, not a distributable `.app`.

## Structure

- `src/model.ts`: versioned document, layout/crop geometry, PPI, preflight, history, validation and CSV.
- `src/storage.ts`: managed originals, atomic snapshot storage, photo import, portable serialization.
- `src/project.ts`: the desktop project file: save, save as and its last known state.
- `src/save.ts`: native save dialog on desktop, browser download in the web demo.
- `src/export.ts`: screen-proof rasterization and staged ZIP creation.
- `src/print.ts`, `src/color.ts`, `src/jpeg.ts`: print pages, color profile checks, and JPEG resolution and profile.
- `src/App.tsx`: editor UI; workspace/theme/selection stay outside the document.
- `src-tauri/`: minimal Tauri desktop shell; native document/print services will replace browser adapters.
- `tests/`: model/storage regression tests and real Chrome user journeys.
- `docs/BUILD_STATUS.md`: verification results and next development milestones.

Sample image URLs are listed in `public/demo/CREDITS.md`. Photos are demo content and should be replaced with authorized real wedding fixtures for performance, migration and print testing.
