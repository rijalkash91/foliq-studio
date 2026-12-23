# Alpha 0.1 development status

The first milestone is a functional editor and testable document/storage/export boundaries. The PRD is a requirements reference; statements about the planned product are not treated as claims that this alpha already implements them.

| PRD area           | Alpha status                                                                                                                                                                         |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| P0-01 Project      | New v1 portable format with originals; V4–V6 migration pending real fixtures                                                                                                         |
| P0-02 Recovery     | Atomic IndexedDB document/original writes and persisted history; reload and failed-write rollback tested; forced OS/process termination, full disk and unplugged drive tests pending |
| P0-03 Assets       | Managed local copies, unique IDs, content fingerprints, no filename-based relinking; linked folders and proxies pending                                                              |
| P0-04 Editor       | Three workspaces, two themes, crop/zoom, layouts, undo/redo, storyboard reorder, spread locks, saved templates                                                                       |
| P0-05 Geometry     | 1–8 photo layouts, fold avoidance, single opening/closing proof pages tested; custom template editor, physical bleed and measured print safe zones pending                           |
| P0-06 Retouch      | All-usage CSV, unique filename list, refresh with crop preservation and changed-proportion review; native watcher/Lightroom integration pending                                      |
| P0-07 Color        | Explicit unverified-profile warning; ICC input/conversion/output work not started                                                                                                    |
| P0-08 Preflight    | Missing stored assets, geometry bounds, fold crossing, PPI, empty spreads, retouch flags; lab-preset rules and recorded exceptions pending                                           |
| P0-09 Output       | JPEG proof and whole-album ZIP/report with optional edge-extended bleed; final print JPEG/PDF pending                                                                                |
| P1 Proofing/Studio | Local preview only; no links, comments, approvals, access control or cloud                                                                                                           |
| P2 AI/Ecosystem    | Out of scope for this build                                                                                                                                                          |

## Validation

- Production TypeScript/build: passed.
- Model/storage suite: 13 checks passed, covering 1–8 photos across 18 layout presets, opening/closing geometry, fold boundaries, crop aspect/zoom, PPI, stable IDs/reorder undo, portable input validation, CSV escaping, atomic persistence and failed-write rollback.
- Chrome end-to-end suite: **22 passed**. Total: **35 automated checks passed**.
- Native environment inspection: macOS Command Line Tools present; Rust/Cargo absent, so native compile and WKWebView behavior remain unverified.

Browser tests exercise real photo import, portable backup/open with original bytes, durable crop undo/redo, spread lock behavior, preflight navigation, same/changed-proportion retouch refresh, storyboard reordering, theme/workspace changes without document mutation, JPEG/ZIP export dimensions and report content, dialog focus, preview shortcuts and canvas aspect at multiple viewport sizes. A simulated storage-full failure also verifies that unsaved imported originals remain downloadable in a portable backup.

## Next milestones

1. Obtain the V6 application source and an authorized portable regression album with opening/closing pages, repeated crops, a low-resolution image and a safe-zone spread. Implement migration against the observed format and compare geometry numerically.
2. Install/validate Rust and build the Tauri shell. Add native file dialogs, transactionally persisted SQLite metadata, managed-original directories, recovery checkpoints and native portable open/save. Test actual process interruption and full-disk failures.
3. Introduce bounded background work and proxy caches, then benchmark 300–1,000 real photos on a recorded Mac configuration.
4. Implement version-specific retouch review per usage and a usable native file watcher/relink workflow.
5. Implement ICC detection and controlled conversion, one written lab preset, bleed-aware print rasterization/PDF and independent output inspection. Run physical print comparisons before any pilot.

No claim is made that the PRD's speed target or print acceptance criteria have been met.
