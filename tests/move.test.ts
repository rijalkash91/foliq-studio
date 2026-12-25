import { test } from "node:test";
import assert from "node:assert/strict";
import {
  blankProject,
  fitCrop,
  makeSpread,
  validateProject,
  zoomCrop,
} from "../src/model.ts";
import type { Asset, Project, Spread } from "../src/model.ts";
import {
  movePhoto,
  movePhotos,
  refusal,
  removeAssets,
  removePhoto,
} from "../src/move.ts";
import { rankLayouts } from "../src/smartlayout.ts";
import { readingOrder } from "../src/sort.ts";

const assets: Asset[] = Array.from({ length: 12 }, (_, i) => ({
  id: `a${i}`,
  version: `v${i}`,
  filename: `${i}.jpg`,
  path: `${i}.jpg`,
  width: i % 3 ? 6000 : 4000,
  height: i % 3 ? 4000 : 6000,
  bytes: 1,
  fingerprint: `${i}`,
  review: false,
}));
const album = (...counts: number[]): Project => {
  const p = { ...blankProject(), assets };
  let next = 0;
  return {
    ...p,
    spreads: counts.map((n, i) => {
      const s = makeSpread(assets.slice(next, next + n), p, `Spread ${i + 1}`);
      next += n;
      return s;
    }),
  };
};
const ids = (s: Spread) => readingOrder(s.frames).map((i) => s.frames[i].id);
const sameSet = (a: string[], b: string[]) =>
  assert.deepEqual([...a].sort(), [...b].sort());

test("a moved photo leaves its spread, comes last on the other and keeps its zoom", () => {
  const p = album(3, 2, 2);
  const [source, other, target] = p.spreads;
  const frame = source.frames[1];
  const asset = assets.find((a) => a.id === frame.assetId)!;
  frame.crop = { ...zoomCrop(asset, frame, p, 2), x: 0.05, y: 0.06 };
  const before = structuredClone(p);
  for (const mode of ["order", "fit"] as const) {
    const { spreads, bases } = movePhoto(p, frame.id, target.id, mode)!;
    assert.deepEqual(p, before);
    validateProject({ ...p, spreads });
    assert.equal(spreads[1], other);
    assert.deepEqual(
      spreads.map((s) => s.id),
      p.spreads.map((s) => s.id),
    );
    sameSet(
      ids(spreads[0]),
      ids(source).filter((id) => id !== frame.id),
    );
    sameSet(ids(spreads[2]), [...ids(target), frame.id]);
    if (mode === "order") {
      assert.deepEqual(ids(spreads[2]), [...ids(target), frame.id]);
      assert.deepEqual(
        ids(spreads[0]),
        ids(source).filter((id) => id !== frame.id),
      );
    }
    const moved = spreads[2].frames.find((f) => f.id === frame.id)!;
    assert.equal(moved.assetId, frame.assetId);
    const zoom = (f: typeof frame) => fitCrop(asset, f, p).width / f.crop.width;
    assert.ok(Math.abs(zoom(moved) - 2) < 1e-6);
    // Going through the layouts afterwards starts with the one it has now.
    for (const s of [spreads[0], spreads[2]])
      assert.deepEqual(rankLayouts(bases.get(s)!, p, mode)[0].spread, s);
  }
});

test("an emptied spread stays, and empty and single pages take a photo", () => {
  const p = album(1, 0, 2);
  p.spreads[2] = { ...p.spreads[2], side: "closing", frames: [] };
  const id = p.spreads[0].frames[0].id;
  for (const target of [1, 2]) {
    const { spreads } = movePhoto(p, id, p.spreads[target].id, "fit")!;
    assert.equal(spreads.length, 3);
    assert.deepEqual(spreads[0].frames, []);
    assert.deepEqual(ids(spreads[target]), [id]);
    validateProject({ ...p, spreads });
    const [f] = spreads[target].frames;
    if (target === 2) assert.ok(f.x + f.width <= 0.5 + 1e-9);
  }
});

test("a photo that is on the other spread already is there twice", () => {
  const p = album(2, 2);
  const [a, b] = p.spreads;
  b.frames[0] = { ...b.frames[0], assetId: a.frames[0].assetId };
  b.frames[0].crop = fitCrop(assets[0], b.frames[0], p);
  const { spreads } = movePhoto(p, a.frames[0].id, b.id, "fit")!;
  assert.equal(
    spreads[1].frames.filter((f) => f.assetId === a.frames[0].assetId).length,
    2,
  );
});

test("full and locked spreads, the same spread and unknown photos are refused", () => {
  const p = album(2, 8, 1);
  const [a, full, c] = p.spreads;
  const id = a.frames[0].id;
  const locked = (n: number): Project => ({
    ...p,
    spreads: p.spreads.map((s, i) => (i === n ? { ...s, locked: true } : s)),
  });
  assert.equal(refusal(full), "full");
  assert.equal(refusal({ ...c, locked: true }), "locked");
  assert.equal(refusal(c), undefined);
  assert.equal(movePhoto(p, id, full.id, "fit"), undefined);
  assert.equal(movePhoto(p, id, a.id, "fit"), undefined);
  assert.equal(movePhoto(p, "gone", c.id, "fit"), undefined);
  assert.equal(movePhoto(p, id, "gone", "fit"), undefined);
  assert.equal(movePhoto(locked(0), id, c.id, "fit"), undefined);
  assert.equal(movePhoto(locked(2), id, c.id, "fit"), undefined);
  assert.ok(movePhoto(p, id, c.id, "fit"));
});

test("the photos that stay fill the spread after one is removed", () => {
  for (const count of [8, 4, 3, 2])
    for (const mode of ["order", "fit"] as const) {
      const p = album(count);
      let [spread] = p.spreads;
      const zoomed = spread.frames.at(-1)!;
      const asset = assets.find((a) => a.id === zoomed.assetId)!;
      zoomed.crop = zoomCrop(asset, zoomed, p, 2);
      while (spread.frames.length > 1) {
        const before = structuredClone(spread);
        const [gone, ...rest] = spread.frames.filter((f) => f.id !== zoomed.id);
        const removed = removePhoto(spread, p, gone.id, mode)!;
        assert.deepEqual(spread, before);
        sameSet(
          ids(removed.spread),
          [...rest, zoomed].map((f) => f.id),
        );
        // Exactly the first of the layouts offered for them, so without a gap.
        const [best] = rankLayouts(removed.base, p, mode);
        assert.deepEqual(removed.spread, best.spread);
        validateProject({ ...p, spreads: [removed.spread] });
        const kept = removed.spread.frames.find((f) => f.id === zoomed.id)!;
        const zoom = fitCrop(asset, kept, p).width / kept.crop.width;
        assert.ok(Math.abs(zoom - 2) < 1e-6);
        spread = removed.spread;
      }
      assert.deepEqual(
        removePhoto(spread, p, zoomed.id, mode)!.spread.frames,
        [],
      );
    }
  const p = album(2);
  const [spread] = p.spreads;
  assert.equal(removePhoto(spread, p, "gone", "fit"), undefined);
  assert.equal(
    removePhoto({ ...spread, locked: true }, p, spread.frames[0].id, "fit"),
    undefined,
  );
});

test("spreads that were arranged by hand keep their places", () => {
  const p = album(3, 2);
  const by = (s: Spread): Spread => ({
    ...s,
    custom: true,
    frames: s.frames.map((f, i) => (i ? f : { ...f, x: 0.01, width: 0.2 })),
  });
  p.spreads = p.spreads.map(by);
  assert.ok(validateProject(structuredClone(p)));
  const [source, target] = p.spreads;
  const moved = source.frames[1];
  const { spreads, bases } = movePhoto(p, moved.id, target.id, "fit")!;
  assert.deepEqual(spreads[0].frames, [source.frames[0], source.frames[2]]);
  assert.deepEqual(spreads[1].frames.slice(0, 2), target.frames);
  assert.equal(spreads[1].frames[2].id, moved.id);
  assert.equal(bases.size, 0);
  assert.deepEqual(
    removePhoto(target, p, target.frames[0].id, "fit")!.spread.frames,
    [target.frames[1]],
  );
  // Choosing a layout ends it.
  assert.equal(rankLayouts(target, p, "fit")[0].spread.custom, undefined);
});

test("photos leave the album and their spreads, except locked ones", () => {
  const p = album(3, 2, 2, 1);
  p.spreads[2] = { ...p.spreads[2], locked: true };
  p.spreads[3] = { ...p.spreads[3], custom: true };
  const before = structuredClone(p);
  const used = (s: Spread) => s.frames.map((f) => f.assetId);
  const [a, , b] = used(p.spreads[0]),
    [c] = used(p.spreads[2]),
    [d] = used(p.spreads[3]);
  for (const mode of ["order", "fit"] as const) {
    const done = removeAssets(p, [a, b, c, d, "a11", "unknown"], mode);
    assert.deepEqual(p, before);
    validateProject(done.project);
    assert.deepEqual([done.removed, done.kept, done.changed], [4, 1, 2]);
    assert.deepEqual(
      done.project.assets,
      p.assets.filter((x) => ![a, b, d, "a11"].includes(x.id)),
    );
    const { spreads } = done.project;
    assert.equal(spreads.length, 4);
    assert.deepEqual(used(spreads[0]), [used(p.spreads[0])[1]]);
    assert.equal(spreads[1], p.spreads[1]);
    assert.equal(spreads[2], p.spreads[2]);
    assert.deepEqual(used(spreads[3]), []);
  }
});

test("several photos move together in their order, or not at all", () => {
  const p = album(3, 1, 7, 0, 1);
  const [source, room, full, empty, custom] = p.spreads;
  custom.custom = true;
  const [a, , c] = ids(source);
  const before = structuredClone(p);
  for (const mode of ["order", "fit"] as const) {
    // In the reading order, whatever was selected first.
    const { spreads } = movePhotos(p, [c, a], room.id, mode)!;
    assert.deepEqual(p, before);
    validateProject({ ...p, spreads });
    assert.equal(spreads[0].frames.length, 1);
    sameSet(ids(spreads[1]), [...ids(room), a, c]);
    if (mode === "order")
      assert.deepEqual(ids(spreads[1]), [...ids(room), a, c]);
    const all = movePhotos(p, ids(source), empty.id, mode)!.spreads;
    assert.equal(all[0].frames.length, 0);
    assert.equal(all[3].frames.length, 3);
    // Those that were arranged by hand stay where they are.
    const by = movePhotos(p, [a, c], custom.id, mode)!.spreads[4];
    assert.deepEqual(by.frames.slice(0, 1), custom.frames);
    assert.deepEqual(
      by.frames.slice(1).map((f) => f.id),
      [a, c],
    );
    validateProject({ ...p, spreads: [by] });
    // Seven and two are too many, seven and one are not.
    assert.equal(movePhotos(p, [a, c], full.id, mode), undefined);
    assert.ok(movePhotos(p, [a], full.id, mode));
    assert.equal(movePhotos(p, [a, "gone"], room.id, mode), undefined);
  }
  assert.equal(refusal(full, 2), "full");
  assert.equal(refusal(full), undefined);
});
