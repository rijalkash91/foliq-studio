import { test } from "node:test";
import assert from "node:assert/strict";
import {
  blankProject,
  changeSide,
  effectivePpi,
  fitCrop,
  layoutRects,
  makeSpread,
  preflight,
  redo,
  relayout,
  retouchCsv,
  revise,
  undo,
  validateProject,
  zoomCrop,
} from "../src/model.ts";
import type { Asset, Snapshot } from "../src/model.ts";
import { fullBleedLayout, layoutPresets } from "../src/layouts.ts";
const asset: Asset = {
  id: "photo1",
  version: "version1",
  filename: 'same,"name.jpg',
  path: "camera-a/same.jpg",
  width: 6000,
  height: 4000,
  bytes: 1024,
  fingerprint: "abc",
  review: false,
};
function fixture() {
  const p = blankProject("Test album", "Client", 12, 12);
  p.assets = [asset];
  p.spreads = [makeSpread([asset, asset, asset], p, "Ceremony")];
  return p;
}
test("all 1–8 photo layouts stay in bounds and clear the fold", () => {
  for (const n of [1, 2, 3, 4, 5, 6, 7, 8])
    for (let v = 0; v < layoutPresets.length; v++)
      for (const side of ["spread", "opening", "closing"] as const) {
        const rects = layoutRects(n, v, "avoid", side);
        assert.equal(rects.length, n);
        for (const r of rects) {
          assert.ok(r.width > 0 && r.height > 0);
          assert.ok(
            r.x >= 0 &&
              r.y >= 0 &&
              r.x + r.width <= 1.000001 &&
              r.y + r.height <= 1.000001,
          );
          assert.ok(r.x + r.width <= 0.5 || r.x >= 0.5);
          if (side === "opening") assert.ok(r.x >= 0.5);
          if (side === "closing") assert.ok(r.x + r.width <= 0.5);
        }
      }
});
test("across-fold layouts support all photo counts without invalid rectangles", () => {
  for (let n = 1; n <= 8; n++)
    for (let v = 0; v < layoutPresets.length; v++) {
      const rects = layoutRects(n, v, "across");
      assert.equal(rects.length, n);
      rects.forEach((r) =>
        assert.ok(
          r.width > 0 &&
            r.height > 0 &&
            r.x + r.width <= 1.000001 &&
            r.y + r.height <= 1.000001,
        ),
      );
    }
});
test("six presets produce distinct two-photo layouts", () => {
  assert.equal(
    new Set(
      Array.from({ length: 6 }, (_, v) =>
        JSON.stringify(layoutRects(2, v, "avoid")),
      ),
    ).size,
    6,
  );
});
test("crop retains the correct source and print aspect ratio", () => {
  const p = fixture(),
    f = p.spreads[0].frames[0],
    crop = fitCrop(asset, f, p);
  assert.ok(
    Math.abs(
      (asset.width * crop.width) / (asset.height * crop.height) -
        (f.width * p.pageWidth * 2) / (f.height * p.pageHeight),
    ) < 1e-9,
  );
});
test("effective PPI uses the lower axis after crop", () => {
  const p = fixture(),
    f = {
      ...p.spreads[0].frames[0],
      width: 0.5,
      height: 1,
      crop: { x: 0, y: 0, width: 0.5, height: 0.75 },
    };
  assert.equal(effectivePpi(asset, f, p), 250);
});
test("undo/redo restores crops and reorder with stable identities and increasing revision", () => {
  const p = fixture();
  const s: Snapshot = { project: p, past: [], future: [] };
  const first = p.spreads[0];
  const next = revise(s, {
    ...p,
    spreads: [{ ...first, frames: [...first.frames].reverse() }],
  });
  assert.deepEqual(undo(next).project.spreads, p.spreads);
  assert.deepEqual(redo(undo(next)).project.spreads, next.project.spreads);
  assert.ok(redo(undo(next)).project.revision > next.project.revision);
});
test("relayout preserves zoom and crop center wherever bounds permit", () => {
  const p = fixture(),
    s = p.spreads[0],
    f = s.frames[0];
  s.frames[0] = { ...f, crop: zoomCrop(asset, f, p, 2) };
  const changed = relayout(s, p, 3);
  const updated = changed.frames[0];
  assert.ok(
    Math.abs(fitCrop(asset, updated, p).width / updated.crop.width - 2) < 1e-9,
  );
  assert.equal(updated.id, f.id);
  assert.equal(updated.assetId, f.assetId);
});
test("preflight catches missing originals, low PPI and fold violations", () => {
  const p = fixture();
  p.assets[0] = { ...asset, width: 300, height: 200 };
  p.spreads[0].frames[0] = { ...p.spreads[0].frames[0], x: 0.4, width: 0.2 };
  const findings = preflight(p);
  assert.ok(findings.some((f) => f.id.startsWith("fold-")));
  assert.ok(findings.some((f) => f.id.startsWith("ppi-")));
  p.assets = [];
  assert.ok(preflight(p).some((f) => f.id.startsWith("missing-")));
});
test("CSV includes every usage and escapes quoted filenames", () => {
  const p = fixture(),
    csv = retouchCsv(p);
  assert.equal(csv.split("\r\n").length, 4);
  assert.ok(csv.includes('"same,""name.jpg"'));
  assert.ok(csv.includes("camera-a/same.jpg"));
});
test("portable validation rejects legacy documents, duplicate IDs, path injection, and invalid crops", () => {
  const p = fixture();
  assert.deepEqual(validateProject(p), p);
  assert.throws(() => validateProject({ ...p, schemaVersion: 6 }));
  const dup = structuredClone(p);
  dup.spreads.push(dup.spreads[0]);
  assert.throws(() => validateProject(dup));
  const bad = structuredClone(p);
  bad.spreads[0].frames[0].crop.x = 1.4;
  assert.throws(() => validateProject(bad));
  assert.throws(() =>
    validateProject({
      ...p,
      assets: [{ ...asset, source: "https://example.com/photo.jpg" }],
    }),
  );
});

test("edge-to-edge candidates fill the active page and respect the protected gutter", () => {
  assert.deepEqual(layoutRects(1, fullBleedLayout, "across"), [
    { x: 0, y: 0, width: 1, height: 1 },
  ]);
  assert.deepEqual(layoutRects(1, fullBleedLayout, "avoid", "opening"), [
    { x: 0.5, y: 0, width: 0.5, height: 1 },
  ]);
  assert.deepEqual(layoutRects(1, fullBleedLayout, "avoid", "closing"), [
    { x: 0, y: 0, width: 0.5, height: 1 },
  ]);
  const protectedRects = layoutRects(3, fullBleedLayout, "avoid");
  assert.equal(protectedRects[0].x, 0);
  assert.equal(protectedRects.at(-1)!.x + protectedRects.at(-1)!.width, 1);
  assert.ok(protectedRects.every((r) => r.y === 0 && r.height === 1));
  assert.ok(protectedRects.every((r) => r.x + r.width <= 0.5 || r.x >= 0.5));
  const p = fixture();
  p.spreads = [relayout(p.spreads[0], p, fullBleedLayout)];
  assert.deepEqual(validateProject(p), p);
  assert.ok(!preflight(p).some((f) => f.level === "error"));
});
test("a full spread keeps only its first photo as an opening or closing page", () => {
  const p = fixture();
  const spread = p.spreads[0];
  const before = structuredClone(spread);
  for (const side of ["opening", "closing"] as const) {
    const page = changeSide(spread, side, p);
    assert.equal(page.side, side);
    assert.deepEqual(
      page.frames.map((f) => f.id),
      [spread.frames[0].id],
    );
    const [f] = page.frames;
    assert.ok(side === "opening" ? f.x >= 0.5 : f.x + f.width <= 0.5);
    // Photos added to the page later survive another change.
    const several = { ...spread, side };
    const other = side === "opening" ? "closing" : "opening";
    assert.equal(changeSide(several, other, p).frames.length, 3);
    assert.equal(changeSide(several, "spread", p).frames.length, 3);
  }
  assert.equal(
    changeSide({ ...spread, frames: [] }, "opening", p).frames.length,
    0,
  );
  assert.deepEqual(spread, before);
});

test("changes that join are one undo step, and a new one clears Redo", () => {
  const p = blankProject("One");
  let s = revise({ project: p, past: [], future: [] }, { ...p, name: "Two" });
  s = revise(s, { ...s.project, name: "Three" }, true);
  s = revise(s, { ...s.project, name: "Four" }, true);
  assert.equal(s.past.length, 1);
  assert.equal(s.project.revision, p.revision + 3);
  const back = undo(s);
  assert.equal(back.project.name, "One");
  assert.equal(redo(back).project.name, "Four");
  assert.deepEqual(revise(back, back.project).future, []);
});
