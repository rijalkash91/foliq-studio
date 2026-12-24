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
import { movePhoto, refusal } from "../src/move.ts";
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
