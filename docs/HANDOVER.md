# Development handover

Updated: 23 December 2026

## State

- Active branch: `codex/v0.3.1-project-save`. `main` is still the web demo baseline `fc81acc`; nothing here is merged or deployed.
- Done: V0.2.3 native save dialog and replace confirmation, V0.3.1a–c project file (Save, Save as, ⌘S, status), the desktop navigation refinement, and V0.3.1d project switching below.
- V0.3.1 is complete as a slice. From V0.3.3, only the close and quit protection below is done. Autosave to the project file waits for the V0.3.2 linked format, because portable v1 rewrites every original on each save. The owner chooses the next task.
- V0.2 packaging and full offline validation are still open.

## Desktop navigation refinement

The owner replaced the green vertical sidebar of V2.1 section 5 with top navigation only.

| Function                                            | Now                                                     |
| --------------------------------------------------- | ------------------------------------------------------- |
| Editor, Storyboard, Preflight (with count), Retouch | Header tabs, the only main navigation                   |
| Layout browser                                      | **All layouts** in the layout toolbar under the canvas  |
| Auto design                                         | Layout toolbar; removed from the project menu           |
| Preview                                             | Toggle above the canvas; Esc also leaves it             |
| Album settings                                      | Project menu, and the page size button above the canvas |
| Help and storage                                    | Header icon, available in every view                    |
| Storyboard link beside the spreads                  | Removed, duplicate of the header tab                    |

No change to the document model, storage, saving, layout engine or export.

Paper width in Fit at 1440 × 900: Essentials 976 → 994, Studio 848 → 926, Focus 1220 → 1266 px. The paper is now limited by height there, so the targets in `tests/fixtures/check-fit.js` were updated to these values.

## V0.3.1d Open project and safe switching

- **Open project…** (⌘O) and **New project** (⌘N) on desktop. Unsaved work asks first: Save, Don't save or Cancel. A cancelled or failed save stops the switch.
- `open_project` shows the native dialog and returns the contents. `adopt_project` binds that file only after the contents are validated and shown, so ⌘S then writes to the opened file. A cancelled, damaged or unsupported file leaves the current project and its file alone.
- The file is stamped before reading; if another app changes it afterwards, Save refuses to overwrite it.
- Copies of an album share an ID, so the old file is released before such a copy is opened.
- If the recovery write fails while opening, the current project stays open and its autosave is retried.
- The web demo keeps its own portable open and replace confirmation.

## V0.3.3 Close and quit protection

- The close button, ⌘W, ⌘Q, Quit in the Dock and logging out ask first when there is unsaved work: Save, Quit without saving or Cancel. Saved work and a project that was never edited close at once.
- The recovery copy is written before asking. Quit without saving therefore keeps the work on this Mac for the next launch; if that write fails, the dialog says the changes will be lost.
- `src/close.ts` reports unsaved work with `set_unsaved`. `src-tauri/src/close.rs` holds a close request back only while that is true, so a webview that failed to start cannot trap the user.
- Tauri has no event for ⌘Q, the Dock or logging out. `close::macos::install` adds `applicationShouldTerminate:` to the app delegate through `objc2`, which Tauri already used. Check this again when Tauri or tao is upgraded.

## V0.3.2 Linked originals (in progress)

Approved plan: a JSON project file with a new format version that holds the design and links to the photographs, not their bytes. Old portable files stay readable and are never overwritten with the new format.

- **a. Show and export from disk: done, not yet used by the editor.** `src-tauri/src/photos.rs` serves a linked photograph as `foliq-photo://localhost/<id>`. It only reads, refuses files that changed or are not JPEG, PNG or WebP, and never tells the webview a path.
- **b. Format and fixtures: done, not yet used by the editor.** `src-tauri/src/linked.rs` writes and reads the format in [PROJECT_FORMAT.md](PROJECT_FORMAT.md). Frozen samples are in `tests/fixtures`: `portable-v1.foliq` and the folder `linked-v1`. Never regenerate them; add a new sample when a format changes.
- c. Import, Save and Open with links; Missing and Changed states; blocked export.
- d. Convert an old project; its photographs are copied beside the new project.

Decisions by the owner: photographs from old projects are copied, a photograph overwritten by Lightroom is marked Changed until Refresh, and the extension stays `.foliq`.

Finding for c: WebKit shows a linked photograph but refuses to export a canvas containing it (`SecurityError`) unless the image is loaded with `crossOrigin = "anonymous"`. `readImage` must set that for `foliq-photo:` URLs. An image already on screen can stay visible after its file changes, so Missing and Changed must be checked in Rust and not guessed from image errors.

For c: `open_project` must call `linked::kind` first and send portable files to `parsePortable` as now. Give the webview only `Opened.project` and `Opened.photos`, and pass `Opened.links` to `Photos::restore` after `validateProject` accepts the design. Opening a file whose photographs have new dates reads every photograph once, so do it off the main thread and show progress.

## Run and check

- Rust is outside `~/.cargo`: on the owner's Mac, source `foliq-mac-toolchain/env.sh` beside this checkout first.
- `npm test`, `npx playwright test`, `cargo test --lib` in `src-tauri`, `npm run tauri -- build --no-bundle`.
- `src-tauri/examples/photo_check.rs` checks linked photographs in the real macOS WebKit. The command is at the top of the file.

## Known limits

- Project files embed originals (portable v1): 500 MB limit, manual save only.
- Force Quit, a crash or a power cut cannot ask; the recovery copy is at most about 600 ms behind.
- Not tested natively: disk full, external drive removal, large albums.
