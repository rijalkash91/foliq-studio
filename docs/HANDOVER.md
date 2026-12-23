# Development handover

Updated: 23 December 2026

## State

- Active branch: `codex/v0.3.1-project-save`. `main` is still the web demo baseline `fc81acc`; nothing here is merged or deployed.
- Done: V0.2.3 native save dialog and replace confirmation, V0.3.1a–c project file (Save, Save as, ⌘S, status), and the desktop navigation refinement below.
- Next: V0.3.1d, one Open Project entry and safe switching (Save, Discard or Cancel). Needs owner approval.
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

## Run and check

- Rust is outside `~/.cargo`: on the owner's Mac, source `foliq-mac-toolchain/env.sh` beside this checkout first.
- `npm test`, `npx playwright test`, `cargo test --lib` in `src-tauri`, `npm run tauri -- build --no-bundle`.

## Known limits

- Project files embed originals (portable v1): 500 MB limit, manual save only.
- Closing the app with unsaved changes gives no warning yet (V0.3.3).
- Not tested natively: disk full, external drive removal, large albums.
