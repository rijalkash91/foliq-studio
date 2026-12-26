# Development handover

Updated: 27 December 2026

## State

- Active branch: `codex/v0.3.1-project-save`. `main` is still the web demo baseline `fc81acc`; nothing here is merged or deployed.
- Done: V0.2.3 native save dialog and replace confirmation, V0.3.1a–c project file (Save, Save as, ⌘S, status), the desktop navigation refinement, and V0.3.1d project switching below.
- V0.3.1 is complete as a slice. V0.3.2 linked originals and V0.3.3 (close protection, autosave to the project file, crash and full-disk tests) are complete too, and so is V0.3.4 recent projects with the start screen. Tasks now follow the IDs of master context V2.2; DEV-001, the first slice of DEV-002, DEV-003, DEV-004 and DEV-005 are done. DEV-006 is done, and Auto design uses it. The owner chooses the next task.
- V0.2 packaging and full offline validation are still open.
- The work now follows the closed beta brief V2.3. BETA-000 is recorded below except for the pointer check of W3 to W5; BETA-001 and BETA-002 are done in the code; BETA-003 is measured and accepted by the owner. Next is BETA-004, when the owner says so.

## Interaction spec, P0 (INT-000 audit)

The owner's "Editor Interaction Master Spec" of 25 December is the current work order: P0 rows only, one commit for each task. It was written against `ebc9efa`; this table is about `2b978e9`. "Test" names the browser test that covers the row. Nothing here says that a real trackpad was tried.

Decided by the owner on 25 December: a click in the Photos panel selects one photo as in Finder; a click in the Storyboard selects and a double click or Enter opens; Delete asks first when photos are placed on spreads; the canvas zooms with a pinch or Command and the wheel, and swipes turn spreads only at Fit. Our own choices, as the spec recommends: a marquee takes what it touches, and moving several placed photos is refused as a whole when they do not fit.

| Rows                                  | State at `2b978e9`                                                                                                         | Task           |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | -------------- |
| 01-05, 09-11 selection                | Three separate selections; one photo on the spread; library toggles; no Shift range there; Storyboard opens at a click     | INT-001A       |
| 06-08 marquee                         | Missing                                                                                                                    | INT-001B       |
| 12-14, 16 drag, 42, 43, 44, 47        | There (swap, turn, order, panels, navigation, project specs)                                                               | Keep           |
| 15 several placed photos              | Missing                                                                                                                    | INT-002B       |
| 16 Storyboard order                   | One card, own code                                                                                                         | INT-002B       |
| 18, 20, 21 gesture ends               | There for photos and spreads; crop has no Escape                                                                           | INT-003A       |
| 19 files from Finder                  | Done after the spec was written (`c3fcc5a`, drop spec)                                                                     | Keep           |
| 22-25, 28-30 commands                 | Delete done for one photo, the library and spreads; duplicate and lock for one card; menu only on photos and the end pages | INT-002A       |
| 31 undo                               | There; selection is not checked against the album after an undo                                                            | INT-001A       |
| 32, 33 transform and crop             | There (arrange, swap specs)                                                                                                | Keep           |
| 36 nudge                              | There; held keys make a step each                                                                                          | INT-003A       |
| 38 zoom                               | Missing, only Fit                                                                                                          | INT-003B       |
| 45, 46 shortcuts                      | One handler and one list in `App.tsx`, not linked                                                                          | INT-002A       |
| 49, 50 messages, focus                | Mostly there                                                                                                               | With each task |
| 17, 26, 34, 35, 37, 39, 40, 48 and P2 | Not now                                                                                                                    | -              |

### INT-001A Unified selection (done)

- `src/selection.ts` holds the rules without React: `pickFor` (which click it is), `pick` (click, Command, Shift range with a fixed anchor) and `beside` (arrow keys in a grid). Control is no toggle on a Mac, it asks for the menu.
- `region` in `App.tsx` is what was pressed last (library, canvas, spreads, storyboard). It replaces `usedSpreads` and `usedLibrary`. Command+A, Delete and the arrows go by the focus first, and by `region` when no control has it, as in the Mac app.
- Photos on the spread: `selectedFrames`. The last one is `selectedFrame`, which the inspector, crop, transform and the keys for one photo work on. With several, Essentials keeps Photo settings closed, and moving with the keys asks for one photo.
- Photos panel: click selects one, Command and Shift as in Finder, arrows and Shift+arrows once something is selected. After Escape the arrows open spreads again. Selected photos that a search hides stay selected and counted.
- Storyboard: the same selection as the Spreads panel, so the open spread is always part of it. Double click or Enter opens. Command+A, Command+D, Escape, Delete and the arrows work.
- Delete on spreads needs a spread that was picked by a click or a key (`pickedSpread`), not only opened; Escape ends that.
- After every change of the album the selection drops what is gone.
- Tests: `tests/selection.test.ts`, `tests/browser/select.spec.ts`. The whole browser suite runs in about two minutes with `npx playwright test --fully-parallel --workers=5`.

### INT-001B Marquee (done)

- `src/marquee.tsx`, one component for the four regions. A press on an empty area that moves 5 pixels draws; what it touches is selected at the release. Shift adds and Command turns around, always from the selection before the press. Escape, a lost pointer or another window leaves the selection as it was.
- While it is drawn only `data-marquee` on the elements shows the result; React draws nothing but the rectangle. Places are measured once, in the coordinates of the list, so scrolling does not change them.
- Near an end of a list it scrolls on, only the way the pointer went. Only what is in view counts, so the ends of the panel are the ends of the rectangle.
- Between two spreads there is no empty room, so a press there can draw too; without moving it still adds a spread.
- `isEmptyArea` says what is empty, for the marquee and for the click that deselects. A new control that is no button belongs in its list.
- Tests: `tests/browser/marquee.spec.ts`; the four regions were also checked in WebKit with real mouse events. A real trackpad has not been tried.

### INT-002A Commands for everything selected (done)

- `src/batch.ts`: duplicate (a copy right behind each spread, new IDs, same crops), lock and clear for several spreads. `keepPhotos` and `removeAssets` in `src/move.ts` do the same for photos. Each is one undo step, and locked spreads stay as they are.
- Right-click (`src/ContextMenu.tsx`): placed photos, every spread in the panel, the storyboard and around the photos, and photos of the library. `frameCommands`, `spreadCommands`, `assetCommands` and `sideCommands` in `App.tsx` say what there is and why something is refused; the title of the item shows the reason. It works on the whole selection when that is what was clicked, and on one spread without opening it otherwise. No menu in Preview.
- The menu, the buttons and the keys call the same functions (`removeSpreads`, `clearPhotos`, `setLocked`, `copySpreads`, `removeFrames`, `removeFromLibrary`).
- **Clear** in the bar works on the chosen spreads, like Sort and Remove.
- Delete in the Photos panel asks when a photo is on a spread that is not locked; unused photos go at once. This replaces what the note on Delete in the panels says.
- Not done: the list in Help is still written by hand beside the key handler in `App.tsx`.
- Tests: `tests/batch.test.ts`, `tests/browser/batch.spec.ts`, `delete.spec.ts`.

### INT-002B Several photos and cards in one drag (done)

- A selected photo that is dragged takes the other selected ones along (`carried` in `App.tsx`, `movePhotos` in `src/move.ts`): to a spread in the panel, or held beside the paper to the next one. They keep their order, crops and IDs, one undo step. Over a photo they are added to that spread; several photos never swap. If they do not all fit, nothing moves and the message says how much room there is.
- After Escape or a drop that is refused, the first spread opens again with the photos still selected.
- Photos of the library are as before: what fits goes on, the rest stays selected.
- The storyboard uses the same rules as the Spreads panel (`dropSpread`, `movedSpreads`): chosen cards go together, a line shows the gap, and Option+Shift+arrows move them. A card now goes in front of or behind the one below the pointer, by its half; before, it always took that card's place.
- Tests: `tests/move.test.ts`, `turn.spec.ts`, `drop.spec.ts`.

### INT-003A Ends of gestures, and one step for one change (done)

- `follow` in `src/gesture.ts` follows a pressed pointer for moving, resizing and cropping: Escape, a lost pointer and another window end it, and nothing changes. Before, a crop with Option could not be cancelled. Dragging photos and the marquee end in the same ways in their own files.
- `change` in `App.tsx` takes a kind. Changes of the same kind less than 0.8 seconds apart are one undo step: the zoom slider, the name and color of a spread, and a held Option+Shift+arrow. Before, one pull of the slider filled the whole history of 50 steps.
- Tests: `tests/browser/gesture.spec.ts`, `tests/model.test.ts`.

### INT-003B Zoom and move the canvas (done)

- `src/zoom.ts` has the arithmetic, `src/useCanvasZoom.ts` the wheel, pinch and Space of the canvas. It took over the swipe between spreads from `App.tsx`; `swipes` is unchanged.
- As agreed with the owner: a pinch, or Command with the wheel (Ctrl on Windows), zooms at the pointer, up to 6 times Fit. Zoomed, two fingers or Space and drag move the spread; at Fit two fingers turn it as before. A click on **Fit** in the bar returns; zoomed it reads for example "182% · Fit". Nothing else of the app zooms.
- The zoom is no part of the album: not saved, no undo step, and every spread opens at Fit. The percentage is of Fit, not of the print size.
- The paper is really drawn larger, not scaled, so frames, crops, handles and the marquee work as at Fit and lines stay thin. `settle` keeps it in its room. Focus has the paper at the top, hence `top`.
- Zoomed, a photo held at the side turns no spread; it can still go to one in the panel. The neighbours at the sides are hidden. The arrow keys and buttons turn spreads as always.
- Space alone still selects the photo with the focus.
- Safari and the Mac app tell a pinch with `gesture` events, Chromium with Ctrl and the wheel; both are handled.
- Not done: a button for the real print size (row 38 names it; the owner's answer had none), and the keys for zoom (row 39, P1).
- Tests: `tests/zoom.test.ts`, `tests/browser/zoom.spec.ts`. In WebKit with real wheel, mouse and key events: Command with the wheel, moving, Space and drag, Fit, and the swipe after it. The pinch was only tried with made-up events: **a real trackpad has to be tried by hand**, and so does the glide after a swipe.

## BETA-003 Real album of 400 photographs (done)

On 27 December the owner tried the build of `c24c495` in Foliq Ujian and reported that everything works.

**Setup.** MacBook, Apple M2, 8 GB, macOS 26.6.2, internal SSD, window 1440 x 838 at 2x, other large apps open and about 2 GB of swap in use before the start. 400 real wedding JPEGs (copies on the same disk, 1.4 GB): 351 of 4512 x 3008 and 49 of 2944 x 1968 pixels, some portrait by their EXIF orientation, 32 names that occur twice. Auto design placed 120 of them on 40 spreads of 12 x 12 inch pages, with an opening and a closing page. A release build of this app with a temporary script pressed the real interface with synthetic events; that script is not in the repository. Memory is the footprint of the app and its WebKit processes, sampled about every second.

**What blocked.** Every thumbnail decoded its original at full size. The app reached 6.1 GB on this Mac of 8 GB (5.7 GB in a trial run) and swap grew by about 2 GB.

**The fix.** `foliq-photo:` addresses take `?small` (640 pixels) or `?medium` (1400, storyboard). macOS decodes the JPEG at that size (`src-tauri/src/reduce.rs`); the copies stay in memory, at most 96 MB, never on disk. The file is checked every time, so a missing or changed photograph is still refused. `sizedUrl` in `src/photos.ts` is used only where a picture is drawn. The open spread, the spreads beside it, print and proof use the original address.

| One run each, median (slowest)              | Before       | After        |
| ------------------------------------------- | ------------ | ------------ |
| Peak memory                                 | 6064 MB      | 2340 MB      |
| Memory after scrolling the library          | 1833 MB      | 410 MB       |
| Import of 400 photographs                   | 3.8 s        | 3.8 s        |
| Auto design, 120 photographs on 40 spreads  | 0.26 s       | 0.23 s       |
| Next spread until its photographs are sharp | 307 (379) ms | 164 (201) ms |
| Another layout                              | 34 (125) ms  | 34 (145) ms  |
| Undo, one step                              | 34 (980) ms  | 33 (254) ms  |
| Storyboard opens                            | 232 ms       | 67 ms        |
| Back from the storyboard to the editor      | 2020 ms      | 260 ms       |
| Save                                        | 68 ms        | 71 ms        |
| Export for Print, 40 pages                  | 14.2 s       | 11.7 s       |
| Export for Proof, 40 pages with ZIP         | not timed    | 6.5 s        |

- Drags include the scripted movement of the pointer, about 0.3 to 0.7 s, so only their worst frames say something: swap 19 ms, move to another spread 69 ms, library to spread 72 ms, order of spreads 83 ms, free transform 24 ms, pan 24 ms, zoom 71 ms. Turning a spread still has a frame of about 90 ms (up to 146 ms).
- Autosave came 2.1 s after an edit. 38 undo and 38 redo steps gave the same album. A locked spread offered no photograph to edit. After quitting and opening again all 40 spreads were the same.
- Print: 40 of 40 pages, 7200 x 3600 (first and last 3600 x 3600), 300 PPI, sRGB. 38 pages are the same bytes before and after the fix; on the other two a photograph was resized only in the second run, because that step failed in the first.
- No crash, no crash report. The photographer's own folder (2829 files) was only read; its contents, sizes and dates were compared before and after.

**Limits.** Memory still grows while spreads are turned, because the originals of the open spread are decoded; WebKit gives it back on its own time. Photographs in PNG or WebP and those that macOS cannot reduce are still shown at full size in thumbnails. The files that share a name also have the same contents, so this album does not prove that they are kept apart; Rust tests do. JPEGs of 24 megapixels or more, albums over 40 spreads, an external drive and a real trackpad or mouse are not measured.

- Tests: `tests/photos.test.ts`; in `photos.rs` that thumbnails are small and upright, that a changed file is refused although a copy was kept, that the original is served as it is, and that the copies stay below their limit.

## UI-TOOLBAR-01 A fixed layout bar below the canvas

Asked for by the owner on 26 December (Toolbar UX Refinement). It replaces the glass capsule of `236b641`. **Done: the owner approved the look and confirmed on 26 December that everything works in the installed test app. UI-TOOLBAR-02 (a bar for a selection) is not started; the owner decides whether it comes before the beta.**

- `.dock-row` is the last grid row of `.canvas-stage`: 42 pixels, as wide as the canvas, one line above it, no blur, shadow or fading. The canvas is what is left, and `usePaperFit` measures that as before. In Focus the dots are above the bar.
- The row is a container, so its controls follow its own width, not the window: tighter below 660 pixels, Clear and Sort as icons below 580, all but Layout as icons below 470. The names stay for screen readers and tooltips. Clear is in the quieter text colour.
- Handlers, shortcuts, disabled states and `data-testid="layout-dock"` are the same. Preview hides the row and gives its room to the canvas.
- During a drag, a marquee and Space it takes no pointer. In `src/photodrag.tsx`, a photo held over the bar no longer turns the spread. In free transform it can be used again, since it covers nothing.
- The handles that resize the panels lie over the edges of the bar (`z-index` of `.panel-handle`).
- The price: where the height decides, the spread at Fit is smaller than with the floating bar: Essentials 976 to 918 wide at 1280 x 800 and 1456 to 1372 at 1920 x 1080, Studio 1348 to 1296 and Focus 1760 to 1696 at 1920. At 1440 x 900 and 1600 x 1000 nothing changes.
- Tests: `tests/browser/dock.spec.ts` (no overlap at five window sizes, steady while used, no accidental command, Preview); `workspace`, `panels`, `deselect` and `check-fit.js` follow the new place. All 197 browser and 120 unit tests pass, `deselect` after its press was moved off the edge of the panel. In WebKit with real mouse events: layout steps, Sort menu, a photo dropped on the bar, resizing the tray, Preview.
- Screenshots before and after (all workspaces, both themes, four sizes) are outside the repository, in `outputs/bar-layout-26-dis/`.

## Panels fit their contents

Asked for by the owner on 25 December. The pictures in the row along the bottom take their size from the height of the panel (`cqh` in `src/workspace.css`), those at the left from its width, so nothing is cut off and nothing slides across. Lists that are longer than their panel still scroll, by trackpad or mouse wheel, without a visible bar.

## Delete in the panels, square thumbnails

Asked for by the owner on 25 December.

- **Delete** or Backspace acts on what was used last: the photo on the spread, the selected photos of the Photos panel, or the open or chosen spreads of the Spreads panel. The Mac app puts the focus on no button, so `usedLibrary` and `usedSpreads` in `App.tsx` remember the panel.
- Photos leave the album and the spreads they are on (`removeAssets` in `src/move.ts`), without a question; the message says so and one Undo brings everything back. The files on disk are never touched. Photos on locked spreads stay, and so do selected ones that a search or filter hides.
- Thumbnails of photos are square in both workspaces. A higher Photos panel in Studio shows two to four rows of whole photos and scrolls up and down; at its usual height it is one row that scrolls sideways.

## Drop photos and folders from Finder

Asked for by the owner on 25 December. JPEG, PNG and WebP files, or folders with them, dropped anywhere on the window go to the library like photos from Import: linked, or copied when the project contains its originals. One Undo takes them out again.

- `src-tauri/src/dropped.rs` keeps the paths. The webview hears `files-over` and `files-dropped` without them, asks `take_dropped` for the names, and links by position as after the dialog. Do not listen to the `tauri://drag-…` events in the webview; those carry paths.
- Folders are searched eight deep. Hidden files, links and packages (Photos libraries, apps) are passed over; more than 5000 photos are refused. Other files that were dropped themselves are counted in the message.
- While Foliq is busy or a dialog is open, a drop changes nothing and a message says so.
- `dragDropEnabled` is on again, so the web view gets no drops of its own at all. The Storyboard therefore drags with the pointer now (`cardDrag`), like everything else. Do not use the drag and drop of HTML in the Mac app.
- The same photo dropped or imported twice is there twice; Foliq does not compare yet.

## Drag a photo to the next spread

Asked for by the owner on 25 December. A photo of the spread that is held beside the paper for about half a second opens the next or previous spread, in every workspace; held on, it goes to the one after that about every second. Dropped on a photo there, the two change places, also when that spread is full (`swapAcross` in `src/swap.ts`); beside the photos it is added (`movePhoto`). Each is one undo step, and the other spread stays open. Without a valid drop, or with Escape, the first spread opens again and nothing changes. Shapes that do not suit each other still need Control. `src/photodrag.tsx` holds the timing (`sideAt`, `firstTurn`, `nextTurn`). On a spread without free room between its photos, adding goes through its picture in the spread panel. Photos from the library do not turn spreads.

## Swipe between spreads

Asked for by the owner on 25 December. Over the canvas two fingers sideways, or Shift with a mouse wheel, open the next or previous spread, in every workspace and in Preview. `src/swipe.ts` makes one step of one swipe: macOS keeps sending events while a swipe glides on. A new swipe during that glide counts. Up and down, a pinch, and swiping while something is dragged do nothing. In the Spreads and Photos panels two fingers still scroll the list.

## Normal and Free Transform

Asked for by the owner on 25 December, to work like SmartAlbums. There is no grip on a photo any more; this replaces what the notes on W5, DEV-014 and DEV-015 say about it.

- **Normal:** a click selects. Dragging a photo onto another one swaps them, onto another spread moves it there. Option and drag moves the picture inside its frame (a plain drag did that before).
- **Free Transform:** a double click, or Enter on the selected photo. Dragging moves the photo anywhere, also over another one; corners and sides resize it, Shift with a corner keeps the shape. Each drag is one undo step. Escape, an empty place or pressing another photo ends it; that press moves nothing.
- The second press of a double click never drags, swaps or crops (within 500 ms and 6 pixels, `pointerDown` in `App.tsx`).
- The handles are a box above all photos (`.transform-box`), so a photo behind others can still be held. It does not change what lies on top.
- **Bring Forward / Send Backward:** right-click a photo on the open spread. One step passes the next photo that it overlaps (`restack`). A dragged photo comes to the front only over a photo that it did not cover before.
- **Arranged by hand:** `custom` on a spread, set by moving, resizing or stacking, and saved. The field is optional, so older files open as before. On such a spread adding, removing or moving photos leaves the others where they are (a new one goes where there is room, `freePlace`), and Auto design neither continues nor refills it. Choosing a layout, changing the page type, or turning on fold protection while a photo crosses the fold lays it out again. Spreads arranged by hand before this version have no `custom` yet; they get it with the next change by hand.
- In Essentials, Photo settings comes 0.4 seconds after the click, because it can cover the photo and would catch the second click. It stays away during Free Transform.
- Pressing with Control held opens the menu. To swap photos that do not suit each other, hold it before letting go.
- `arrange.spec.ts` compares the pixels of a print with the editor, with an overlap, a changed crop and both orders.

## BETA-002 Export for print

The header has one **Export** menu: **Export for Print** (Mac app only) and **Export for Proof**, which is the watermarked proof as before. The CSV stays in Retouch.

- **Pages:** drawn from the originals (`src/print.ts`), without a watermark or guides, in the order of the frames, so free arrangements (W5) look as on the screen. A cover page is only its own page. A 12 × 12 inch page is 3600 × 3600 pixels at 300 PPI and a spread 7200 × 3600. The resolution is a whole number from 150 to 600; a page above 100 megapixels is refused, never made smaller.
- **No bleed**, by decision of the owner on 25 December: the print shop takes JPEGs of the page as it is. The option, its settings and the extended edges are gone from print and proof. `bleed` stays in the project file, unused, so that old and new versions read each other. The dashed safe-zone box is gone from the editor too; dragged photos still line up with it, and Guides shows the fold.
- **Color:** each original is converted from its own embedded profile to sRGB once, by WebKit, and the page contains an sRGB profile (`src/jpeg.ts`). Very saturated colors of wide profiles are clipped. No other output profile yet.
  - Handled: RGB and gray JPEG, PNG and WebP with a profile.
  - A warning: no profile; it counts as sRGB.
  - An error for print only: CMYK, a damaged profile, and Adobe RGB that the camera noted without embedding it.
- **Checks:** those of BETA-001, with resolution measured against what is printed. With warnings the button says **Export anyway**, and that agrees to exactly the warnings shown.
- **Files:** a whole album goes to a new folder, one page at a time, so memory does not grow with the album (`src-tauri/src/export.rs`). The folder is called “(unfinished)” until every page was written and read back; then it is renamed in one step. An earlier export is never replaced. Stop, an error or a full disk removes what was written. After a crash the “(unfinished)” folder stays and can be deleted. `export-report.json` lists the pages and the accepted warnings. One spread is saved as one JPEG.

Checked with WebKit on this Mac and read back with Apple's ImageIO, not with code of Foliq: dimensions, 300 DPI and the profile; lines of one pixel stay fully black and white; patches in Display P3 and Adobe RGB differ by at most 3 of 255 from Apple's own conversion; a photo with an EXIF rotation stands upright.

Checked in the Mac app itself with a temporary copy that pressed its own buttons and used a fixed folder in place of the folder window: Stop on the way left nothing behind; the next export wrote 11 spreads in about 3 seconds, each 7200 × 3600, 300 DPI and sRGB according to `sips`. Not checked by hand: the folder window of macOS itself, and opening the menu with a pointer.

**Not done:** a test print, any lab's requirements, PDF, output profiles other than sRGB, albums of real size (BETA-003).

## BETA-001 Checks for an export

The first part of DEV-008, used by the proof export. `src/exportcheck.ts` runs the same Preflight rules as the Preflight page; there is no second set.

- **Scope:** only the spreads that are exported count. A missing photo on another spread no longer stops the export of the open one, and a problem names the spread and the photo by their numbers in the album.
- **Fresh:** the linked files are looked at when the export window opens, right before the pages are made and once more after that, before anything is written. A photo that is missing, unreadable or changed at any of these moments stops the export and nothing is saved. An original whose dimensions are not those the crop was made for stops it too.
- **Agreement:** the button agrees to exactly what the window shows. `key` holds the revision, spreads, settings and findings; if it differs after the fresh look, the export stops. Proofs need no extra step for warnings. The print export (BETA-002) must use the same key, and ask there before it accepts low resolution.
- **New errors:** a photo on the page that a cover does not have, and a crop outside its photo. Resolution counts the cropped pixels at the printed size; exactly 300 no longer shows as 299.
- **Stop:** an export that runs can be stopped with **Stop** or Escape. A single page that is being drawn is finished first, then thrown away.
- The count on the Preflight tab now includes errors; it only counted warnings.

Not done from DEV-008: warnings for photos near the safe zone or used twice, and a lab preset that turns warnings into errors.

## BETA-000 Baseline before the closed beta

The beta brief V2.3 (24 December 2026) puts the release first: BETA-000 to BETA-006, one task at a time. V2.2 stays the full specification. Checked at `970ac9a` on an Apple M2 with 8 GB and macOS 26.6.2, with a clean checkout equal to its remote branch.

| Check                                   | Result                                  |
| --------------------------------------- | --------------------------------------- |
| Unit tests                              | 81 of 81                                |
| Rust tests, with 12 kills during a save | 46 of 46                                |
| Full disk, on a 20 MB disk image        | 1 of 1, run by hand                     |
| Browser tests (Chrome)                  | 119 of 119                              |
| Format check and web build              | Pass                                    |
| Native release build, Apple Silicon     | Pass                                    |
| W2 in the Mac app                       | Checked with the pointer on 24 December |
| W3, W4 and W5 in the Mac app            | Checked with the pointer on 25 December |

Behind a locked screen the Mac app shows an empty window. Unlocked, the same build draws normally, so the lock is the cause.

No failing test was found. What still stands between this and a beta:

1. **Check before export (BETA-001).** Done since, see above.
2. **Print export (BETA-002).** Done since, see above; no test print yet.
3. **Large albums (BETA-003).** Measured with 400 photographs and 40 spreads, see that section. Larger albums, larger files and an external drive are not measured.
4. **Offline and drive tests in the app (BETA-004).** An external drive, permissions and a whole offline session are not done.
5. **Installer (BETA-005).** Bundling is off, the version is 0.1.0, the signature is ad hoc and this Mac has no signing identity. Notarization needs an Apple Developer membership. The app states macOS 10.13 as its minimum, which nobody tested and Apple Silicon does not run.

Not blocking: Add spread goes after the closing page; saved templates live only in the browser storage of the app.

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

## V0.3.3 Autosave to the project file

- A linked project that has a file is written to it 2 seconds after the last edit, without a dialog or a message. The header shows Saving… until the file is current. The first save still asks where.
- Projects that contain their originals are never autosaved, because every save rewrites all photographs. `project_file` and `adopt_project` return `linked` for this; do not decide it from the design alone, since an older project without photographs looks linked.
- `save_project` mode `auto` never opens a dialog and is `cancelled` when there is no suitable file. It has the same protection as Save: an older revision, a file changed elsewhere and a missing file are refused.
- A failed autosave shows its message once and **Save failed** in the header, and is tried again with the next edit.
- Quit, New and Open write the last edit first and ask only if that fails.
- After a crash the recovery copy can be newer than the file; the file then catches up shortly after launch.
- `Destination.written` holds checksums of linked files. The new checksum is recorded before the write, so a crash between the write and the record does not look like a change made elsewhere. A new date with the same contents, for example after a cloud sync, is accepted for the same reason.
- `a_killed_app_leaves_a_whole_file_and_can_go_on_saving` kills a saving process 12 times. The full-disk test is ignored by default; its comment gives the command. A kill during a write can leave a hidden `.foliq-*.part` file beside the project.

## Photos from the library to a spread

- Dragging uses pointer events (`src/photodrag.tsx`), not the drag and drop of the system: the Mac web view kept every drop for files, so the earlier version worked only in a browser. Placed photos (DEV-014, DEV-015) can use the same way.
- A drop on a frame replaces its photo. A drop beside the frames or on a spread in the spread panel adds the photo. A selected photo takes the other selected ones along, and then they are added, also over a frame.
- **Add to spread** appears in the Photos panel while photos are selected. A spread takes up to eight; the ones that do not fit stay selected and a message says so.
- Files dropped on the window: see “Drop photos and folders from Finder”, which turned `dragDropEnabled` on.
- Synthetic events in the background report no pressed button (`buttons` is 0), so do not use that to detect a release.

## W5 Move and resize photos freely

From the owner's list of 24 December 2026; the spec has no task ID for it.

- **Resize (W5b):** the sides and corners of a photo are dragged. Corners show when the pointer is on the photo or it is selected; a side lights up under the pointer. Shift with a corner keeps the shape. The picture is never squeezed: zoom and focus stay as far as they fit (`placeFrame`).
- **Move (W5a):** the grip moves the photo to any place on the spread, and it follows the pointer. With the pointer on another photo they still swap (DEV-014), except while the pointer is still inside the photo's own old place. Holding Option puts it over the other photo instead; the later one lies on top, on the screen and in the export.
- A dragged photo or side lines up with the pages, the safe zone, other photos and its own old place, within 6 pixels, and shows a line while it does (`src/arrange.ts`).
- Option+Shift and an arrow key move the selected photo a twentieth of an inch. After using the spread panel the same keys move the spread (W1).
- Photos stay on the paper and on the active page of a cover. They cross the fold only when the album allows it, as Preflight demands. Locked spreads and Preview have no handles.
- One drag is one undo step and Escape cancels it. The arrangement shows as **Custom**; choosing a layout, adding, removing or sorting photos arranges the spread again.

## W4 The spreads beside the open one

From the owner's list of 24 December 2026; the spec has no task ID for it.

- In Essentials and Studio the previous and the next spread show a little at the sides of the open one. A click opens them. Preview and Focus show one spread, as before.
- Going to a spread beside the open one slides (`src/useSlide.ts`), also with the arrows; further away it changes at once. macOS **Reduce motion** turns the movement off, and so do the browser tests.
- They are for the pointer only: hidden from screen readers and Tab, because the arrows above the spread do the same. Photos cannot be dropped on them.
- They come after the open spread in the page, so the first photo found is still one of the open spread.

## W3 Panels with a size of their own

From the owner's list of 24 December 2026; the spec has no task ID for it.

- The edge of the left panel and the top edge of the bottom panel are dragged (`src/panels.tsx`). Nothing shows until the pointer is on an edge. A double click brings the usual size back; with the keyboard, Tab to an edge and use the arrow keys.
- Essentials and Studio each remember their own sizes, on this Mac (`foliq-panels` in local storage), not in the project. Without a size of its own a panel follows the window as before.
- The spread keeps its room: the style sheet limits the sizes again when the window becomes smaller.
- The pictures use the room: more photos beside each other at the left, larger spreads or photos at the bottom.

## W2 Add a spread between two others

From the owner's list of 24 December 2026; the spec has no task ID for it.

- A plus shows in the gap between two spreads of the panel, only while the pointer is there. It adds a spread in that place and opens it, as one undo step. Selected photos go into it, as with **Add spread**.
- `.spread-gap` takes no room, so the panel looks as before. It is absent in Preview and while something is dragged.
- The buttons are not in the Tab order, or every spread would need two Tabs. With the keyboard: **Add spread**, then Option+Shift and an arrow key.
- There is no plus before the first or after the last spread. **Add spread** still adds at the end.

## W1 Drag spreads in the spread panel

Confirmed by the owner in the Mac app on 24 December 2026 (build `939a445`).

From the owner's list of 24 December 2026; the spec has no task ID for it.

- A spread is dragged in the panel, in both workspaces. A line shows the gap it goes to, only while dragging. Chosen spreads go together and keep their order among themselves (`moveItems` in `src/order.ts`). One undo step; the open spread stays open.
- It uses the pointer drag of the photos (`src/photodrag.tsx`, `gapAt`), not the drag and drop of the system. Escape, or a release outside the panel, changes nothing. Pressing with ⌘, Ctrl or Shift still selects.
- Option+Shift and an arrow key (Alt+Shift) move the open or chosen spreads one place, after the panel was used. Option and an arrow alone stay with the photos (DEV-014).
- A locked spread can be moved: the lock protects its content, as in the Storyboard. Opening and closing pages are not held at the ends either.

## DEV-007 Keep manual choices

Confirmed by the owner in the Mac app on 24 December 2026 (build `514cd99`).

- `Frame.pinned` (optional, only `true`) marks a photo that was placed by hand: both photos of a swap, and a library photo dropped on a frame, with or without Control. It is part of the project file. The schema version stays 1: older builds accept and keep the field, and ignore it.
- With **Best fit**, a pinned photo keeps its place in the reading order in every layout; the others may still change places around it. The frames of the **Photo ratio** layouts take the shape of the photo in that place, so an upright photo that was put in a wide frame is no longer cropped in them. **Keep order** moves nothing anyway.
- Nothing shows which photos are pinned: the owner found a pin and a checkbox too much on the screen. Clicking **Best fit**, also when it is on already, lets the photos of the open spread move again. This moves nothing by itself, only the next layout does.
- A sort that changes the spread, moving the photo to another spread, and a change of the page type that redistributes photos let them go. Removing other photos does not.

## Layouts in the shape of the photos, and a warning for photos that do not suit a frame

Asked for by the owner on 24 December 2026, who then confirmed it in the Mac app (build `ce4ac0e`), together with DEV-015 and the new layout after removing a photo.

- `src/ratiolayout.ts` makes layouts from the shapes of the photos on a spread: rows or columns on each page, sized so that nothing is cropped. `rankLayouts` offers up to eight of them (named **Photo ratio**) next to the fixed ones. Their cost is only for empty paper and very small photos, so they normally come first. Auto design, removing and moving photos use the same ranking.
- Their layout numbers start at 18 (`firstRatioLayout`) and count through the list for the photos in their order; `relayout` makes the same places again. The file format is unchanged. An older build opens such a spread as it is and only uses a fixed layout when it lays it out again.
- With **Best fit** and up to five photos every mix of upright, square and wide photos is tried, otherwise only the given order and sorted by shape. Photos of one kind keep their order.
- **Layout ›** first goes to the best layout when the spread was not gone through yet, and then onwards.
- `suitsFrame`: a photo does not suit a frame of the other orientation, or one that hides more than 35 % of it, unless the photo there now fits no better. Dropping a library photo on such a frame, or swapping two photos when either would not suit, is shown in red and refused. With **Control** held the drop goes through; it can be pressed before or during the drag, and the menu that Control-click asks for is suppressed.
- Not checked: adding a photo to a spread or moving it to another one, because these lay the spread out again, and swapping with Option and an arrow key.

## DEV-015 Move a photo to another spread

- The same grip, dropped on a spread in the spread panel, moves the photo there. **Move to spread** in Photo settings does the same without dragging. Dropping on a photo of the open spread still swaps (DEV-014).
- `src/move.ts`: the photo keeps its frame ID, zoom and focus and comes last on the other spread; with **Best fit** photos may then change places. Both spreads get their best layout, and `layoutBases` is set for both, like Auto design. All other spreads stay the same objects.
- A spread that loses its last photo stays, empty. A photo that is on the other spread already is there twice, because placements are moved, not photos of the library.
- Full (8) and locked spreads are not highlighted, and a drop there says why. The spread itself is no target.
- The open spread stays open after a move, unlike after adding from the library, so several photos can be moved one after the other.
- While dragging, the spread panel scrolls when the pointer is near its end. The message at the bottom and the contextual inspector fade and let the drop through; the message covered the spreads.
- Focus has no spread panel, so photos can only be swapped there. The Storyboard is no target either. There is no copy instead of move.

## DEV-014 Swap photos within a spread

- A grip appears on a photo under the pointer and on the selected one. Dragged onto another photo of the spread, the two change places. Dragging the photo itself still moves its crop.
- `src/swap.ts`: the places stay, frame IDs travel with their photos, and the order in `frames` changes too, like Sort. The crop stays exactly the same in a frame of the same shape; otherwise zoom and focus are kept as far as they fit, and a message says to check the crops.
- Option (Alt) and an arrow key swap the selected photo with the one beside it. They work wherever the focus is, except in fields, menus and dialogs. When there is nothing to swap, a message says why: no photo selected on the spread, none on that side, or a locked spread.
- Pressing the grip takes the focus away from a field, for example the photo search. Before that the field kept the keys and the swap did not happen.
- Escape, the photo's own frame and an empty area change nothing. A locked spread and Preview show no grip.
- The Photo settings panel in Essentials lies over the right page, so during a drag it fades and lets the drop through.
- The grip prevents the default of `mousedown`. Without that WebKit selected text along the way and the swap did not happen in the Mac app, while every Chrome test passed.
- Choosing another layout with **Best fit** can move swapped photos again; keeping a manual choice is DEV-007.
- The owner confirmed the grip and the keys in the Mac app (build `2d3c2e6`).

## DEV-006 Smart Layout

- All layouts, the Studio panel and the ↑ ↓ steps list the layouts by how well they suit the photos, best first. **Best fit** may exchange photos; **Keep order** does not. The choice is kept on the device in `foliq-arrangement`, Best fit at first. Sorting switches to Keep order and says so.
- Changing the mode changes nothing on the spread until a layout is chosen. Each choice is one undo step.
- While the user goes through the layouts, all options are made from the spread as it was before the first step (`layoutBases` in `src/App.tsx`). So the list keeps its order and crops do not drift. Any other edit starts a new list.
- Saved templates use the same matching and now keep the zoom and focus of a crop.
- The engine `src/smartlayout.ts` is pure. `rankLayouts(spread, project, mode)` returns every possible layout, best first, each with the spread exactly as it would be applied. `arrange` does the same for given places, for example a favourite.
- Mode `fit` may exchange photos between places; `order` keeps the reading order. Both rank the layouts.
- The cost is the part of each photo that filling its frame hides, plus 0.5 for a portrait photo in a landscape frame or the reverse, 0.02 for each pair of photos that changes order, and up to 0.25 for giving a photo cropped by hand a frame of another shape. These numbers are at the top of the file and can be tuned.
- Because orientation comes first, a layout that hides slightly less but turns a photo's frame the wrong way does not win.
- Places across a protected fold, on an inactive page or outside the spread are refused. All existing layouts stay in the list. The safe zone stays a Preflight warning, since edge-to-edge layouts cross it on purpose.
- The matching is exact, checked against every permutation for 2 to 6 photos. Ranking 8 photos took about 3 ms (P95) in Node on this Mac; not measured in the app.
- Photo sizes are already corrected for EXIF rotation at import. Pins come with DEV-007.
- Auto design gives each spread it fills the first of these layouts and follows the same choice of Best fit or Keep order. Photos may change places within a spread, never between spreads. Its `bases` go into `layoutBases`, so the design is number 1 and Keep order brings the album order back.
- Adding or removing a photo by hand still uses the layout number of the spread without matching.

## DEV-005 Sort photos within a spread

- **Sort** in the layout toolbar orders the photos of the open spread by capture time or file name, each in both directions. One undo step; it never runs on its own.
- `sortSpreads` in `src/sort.ts` is pure. The frames keep their places and the photos move, in reading order: left page, right page, row by row. A photo in a frame of the same shape keeps its exact crop; otherwise it keeps zoom and focus, and the message asks to check it.
- Capture times are not stored in the project. `src/exif.ts` reads the EXIF original date from the original when sorting, so photos imported earlier work too, and keeps it in memory. JPEG only.
- Photos without a capture time come last in library order, also when reversed. Time zones count only if every dated photo of the spread has one; otherwise the camera clocks are compared.
- If an original cannot be read, nothing is changed and the message names it. The file's own date is never used instead.
- The owner confirmed sorting one spread in the Mac app at `e37a482`.
- Sort also works across several spreads, by the owner's choice as one story: photos move between the selected spreads, while each keeps its layout and number of photos. Locked spreads are left as they are, and the message says so.
- Select spreads in the Spreads panel with ⌘-click or ⇧-click, or click one and press ⌘A. ⌘A selects the photos of the library after a click anywhere else. A plain click or an arrow key ends the selection. Only Sort uses it so far.
- ⌘D, Escape or a click on an empty area deselects everything in the editor: photos of the library, spreads and the photo on the spread. The owner asked for one rule everywhere, so Escape no longer depends on the panel. Buttons, toolbars, the inspector, closing a menu and dragging keep the selection. In Preview, Escape only leaves Preview.
- The owner confirmed sorting across spreads in the Mac app at `1c7adde`. In the Mac app ⌘D and a click on an empty area were checked with library photos and a photo on the spread.

## DEV-004 Auto Design fills empty spreads first

- `planAutoDesign` in `src/autodesign.ts` is pure and tested on its own; `autoDesign` in `App.tsx` applies it as one undo step.
- Photos continue on the last spread if it has fewer than three (owner decision, so a second run does not leave a gap) and fill the empty spreads, in album order, then go to new spreads. Three per full spread, one on an opening or closing page (owner decision). Setting such a page to **Full spread**, in the inspector or with a right-click on its thumbnail, makes it take three.
- A full spread with several photos that is changed to an opening or closing page asks first (owner decision). **Take off** keeps the first photo (`changeSide` in `src/model.ts`); the others stay in the library. **Move to next spread** (`planPageChange` in `src/autodesign.ts`) keeps the first photo and fills the following spreads again in album order, three to a spread. From a closing page the photos go to the spread before it if that has room, or to a new one, and the last photo stays. Spreads that keep the same photos, locked spreads and other single pages are not touched. A spread that loses all its photos stays, empty. One undo restores everything. Photos added to such a page afterwards are kept.
- **Remove spread** in the heading of the spread panel removes the open spread or all selected ones, without a question, as one undo step. Locked spreads stay. Photos stay in the library.
- Continuing keeps the photos already there with their zoom and focus, but lays the spread out again. It is skipped when a chosen photo is on that spread already, and for a locked spread or a single page.
- Other spreads with photos and locked spreads are not touched. Locking a spread keeps it blank or unfinished; there is no separate marker.
- New spreads go in front of a closing page at the end. The photos follow the final album order, so a filled closing page gets the last ones.
- A filled spread keeps its title and background. Every designed spread gets the layout that suits its photos best; see DEV-006.
- An album over 1,000 spreads could not be opened again, so a design that would exceed it is refused without a change.
- Not changed: **Add spread** still appends after the closing page.
- A closing page that is not last, for example in albums where the earlier Auto design appended after it, stays where it is and new spreads go to the end.

## DEV-003 Shortcuts and Focus return

- Focus returns to the workspace it was entered from, with Tab or the button, also after a restart (`foliq-before-focus` in localStorage).
- Escape, ⌘A and Delete work right after switching workspace. The header, which keeps the focus then, counts as no particular place, like the body.
- Arrows and Tab act only as plain keys, so ⌘, Ctrl and Option combinations stay with the system, except Option and an arrow with a photo selected (DEV-014). Shift+Tab leaves the canvas normally.
- Help lists the shortcuts; keep `shortcuts` in `App.tsx` equal to the keyboard handler.
- Kept: arrows also change layout and spread while the library has focus, so a photo can be added and the layout changed without another click.
- Checked in the Mac app: Delete, undo, Tab to Focus and back to Essentials, and Help. The owner confirmed the return to Studio and Escape right after a switch (build `283289e`).
- Not added: ⌘D, because it could mean the photo or the spread; ⌘C/⌘V, because there is no placement clipboard; a Fit shortcut, because the canvas always fits.

## DEV-002 Delete a placed photo (first slice)

- Delete or Backspace takes the selected photo off the open spread, like **Remove from spread** in the inspector. Both use `removeFrame`. The other photos then get the layout that suits them best (`removePhoto` in `src/move.ts`), at the owner's request; before, they kept their places and left a gap.
- The photo stays in the library, its file is not touched, and other uses of it stay. One undo step restores the exact frame and crop.
- It works with focus on the canvas or on nothing in particular. It does nothing in the library, fields, dialogs, Preview or locked spreads, with ⌘, Ctrl or Option held, or when keyboard focus is on another photo than the selected one.
- Not in this slice: removing photos from the library and deleting spreads in Storyboard with the keyboard.
- The owner confirmed the keys in the Mac app (build `1772de7`).

## DEV-001 Select All in the photo library

- ⌘A or Ctrl+A in the editor selects exactly the photos the library shows, after search and the Unused filter. It works with focus in the library or on nothing in particular, not on the canvas, in text fields, dialogs or other views, or while a workspace hides the library.
- Escape clears the photo selection there, and keeps the selected frame. The selection is not part of the project: no revision, no undo step. Opening another project clears it.
- Studio now shows the number of selected photos beside the library title; its footer is hidden.
- The library panel has `tabIndex={-1}` because Safari and the Mac app do not focus a clicked button.
- Unchanged: Auto design uses every selected photo, also placed ones, and **Add to spread** stops at 8 photos. Shift-click ranges are not implemented.

## V0.3.4 Recent projects and start screen

- On desktop Foliq opens with a start screen (`src/Projects.tsx`): continue with the open project, New project, Open project, and up to 12 recent files. Project menu > **Recent projects…** shows it again. A checkbox turns it off at launch (`foliq-projects-at-launch` in localStorage).
- The recovered project is loaded behind the screen as before, and autosave keeps working there.
- `src-tauri/src/recent.rs` keeps the paths in `recent-projects.json` in the app data folder. A file is added when it is saved or adopted, not when it is only read. Backup copies are not listed. The open project is listed too, marked **Open now**; the owner found an empty list confusing.
- The webview gets a file name, folder name, date and ID, never a path. `open_recent` opens only files in the list and then takes the same steps as `open_project`, including the question about unsaved work.
- A file that is not there stays listed but disabled, because its drive may come back. The list is read again when the window gets focus. Removing an entry never touches the file.
- Browser tests turn the screen off by default; `launch()` in `project.spec.ts` turns it on.

## V0.3.2 Linked originals (complete)

Approved plan: a JSON project file with a new format version that holds the design and links to the photographs, not their bytes. Old portable files stay readable and are never overwritten with the new format.

- **a. Show and export from disk: done.** `src-tauri/src/photos.rs` serves a linked photograph as `foliq-photo://localhost/<id>`. It only reads, refuses files that changed or are not JPEG, PNG or WebP, and never tells the webview a path.
- **b. Format and fixtures: done.** `src-tauri/src/linked.rs` writes and reads the format in [PROJECT_FORMAT.md](PROJECT_FORMAT.md). Frozen samples are in `tests/fixtures`: `portable-v1.foliq` and the folder `linked-v1`. Never regenerate them; add a new sample when a format changes.
- **c. Import, Save, Open and photo states: done.** See below.
- **d. Convert an old project: done.** Its photographs are copied beside the new project. See below.

Decisions by the owner: photographs from old projects are copied, a photograph overwritten by Lightroom is marked Changed until Refresh, and the extension stays `.foliq`.

How c works:

- A desktop project is linked unless it already contains originals (`isLinked` in `src/photos.ts`). A project never mixes both. Projects opened from a portable file keep storing copies until the owner converts them.
- The webview knows a photograph by its asset version. It chooses files with `choose_photos` and `link_photo`, which use positions and IDs, never paths. Paths are kept in `photo-links.json` in the app data folder, so recovered work still finds its photographs.
- For a linked project the webview sends only the design to `save_project`; Rust adds the links for the chosen place. `open_project` returns the design and photo states, and `adopt_project` takes over the links.
- `check_format` refuses to save one format over a file in the other, even if the user agreed in the save dialog.
- Photographs are checked on launch, on open, when the window gets focus, before import or refresh, and before export. Missing and Changed photographs in the album are preflight errors, so export is blocked.
- Refresh on a Changed photograph links the file in its place as a new version and keeps the crop. Otherwise it asks for a file. Undo returns to the old version, which then shows as Changed.
- **Save a backup copy** still writes a portable file with the originals.
- WebKit refuses to export a canvas with a linked photograph unless it was loaded with `crossOrigin = "anonymous"`; `readImage` does that. Playwright cannot catch a mistake here; use `photo_check` or the app.

How d works:

- **Convert to linked photos…** is in the Project menu only while the project contains its originals. `src/convert.ts` runs the steps and `src-tauri/src/convert.rs` does all file work.
- `begin_conversion` asks for the new file and creates `<name> Photos` beside it, or `<name> Photos 2` if that exists. `convert_photo` writes one original at a time, reads it back and compares checksums. `save_project` with mode `convert` writes the linked file last.
- An existing portable file is refused as the destination, so the old project always stays as it is.
- Cancel, Stop or any failure removes exactly the copies that were made, and the folder only if it is then empty. Force Quit during copying leaves the unfinished folder behind; the old project is not affected.
- Asset versions stay the same, so Undo still works. Undo steps that use a photograph outside the current project are cleared, because a project never mixes both kinds.
- Sample photographs in older projects have a label such as `bundled-celebration` instead of a checksum. Conversion fills in the real one.

## Run and check

- Rust is outside `~/.cargo`: on the owner's Mac, source `foliq-mac-toolchain/env.sh` beside this checkout first.
- `npm test`, `npx playwright test`, `cargo test --lib` in `src-tauri`, `npm run tauri -- build --no-bundle`.
- `src-tauri/examples/photo_check.rs` checks linked photographs in the real macOS WebKit. The command is at the top of the file.

## Known limits

- Portable projects are saved only with ⌘S. Portable projects and backups have a 500 MB limit.
- The open spread and the ones beside it show the originals; all smaller pictures are small copies since BETA-003. Opening an album whose photographs have new dates reads every one of them once.
- Force Quit, a crash or a power cut cannot ask; the recovery copy is at most about 600 ms behind.
- Not tested in the app: external drive removal, large albums. Disk full is tested in Rust on a small disk image.
