import { test } from "node:test";
import assert from "node:assert/strict";
import {
  blankProject,
  fitCrop,
  layoutRects,
  makeSpread,
  validateProject,
  zoomCrop,
} from "../src/model.ts";
import type { Asset, Spread } from "../src/model.ts";
import { photoBeside, swapPhotos } from "../src/swap.ts";

const asset = (id: string, width: number, height: number): Asset => ({
  id,
  version: `v-${id}`,
  filename: `${id}.jpg`,
  path: `${id}.jpg`,
  width,
  height,
  bytes: 1,
  fingerprint: id,
  review: false,
});
const album = () => {
  const assets = [
    asset("wide", 6000, 4000),
    asset("tall", 4000, 6000),
    asset("other", 6000, 4000),
  ];
  const p = { ...blankProject(), assets };
  const spread = makeSpread(assets, p, "Spread");
  // Two different crops: zoomed in, and away from the centre.
  spread.frames = spread.frames.map((f, i) => {
    const crop = zoomCrop(assets[i], f, p, 1.5 + i);
    return { ...f, crop: { ...crop, x: 0.02 * (i + 1), y: 0.03 } };
  });
  return { p: { ...p, spreads: [spread] }, spread };
};

test("swapped photos keep their IDs, and the places stay", () => {
  const { p, spread } = album();
  const before = structuredClone(spread);
  const [a, b, c] = spread.frames;
  const done = swapPhotos(spread, p, a.id, b.id)!;
  assert.deepEqual(spread, before);
  assert.deepEqual(
    done.spread.frames.map((f) => [f.id, f.assetId]),
    [b, a, c].map((f) => [f.id, f.assetId]),
  );
  done.spread.frames.forEach((f, i) => {
    const { x, y, width, height } = before.frames[i];
    assert.deepEqual([f.x, f.y, f.width, f.height], [x, y, width, height]);
  });
  assert.equal(done.spread.frames[2], c);
  validateProject({ ...p, spreads: [done.spread] });
});

test("a place of the same shape keeps the crop exactly, another one the zoom", () => {
  const { p, spread } = album();
  const [a, b, c] = spread.frames;
  const same = spread.frames.find(
    (f) =>
      f !== a &&
      Math.abs(f.width - a.width) < 1e-9 &&
      Math.abs(f.height - a.height) < 1e-9,
  );
  const equal: Spread = same
    ? spread
    : {
        ...spread,
        frames: [a, b, { ...c, width: a.width, height: a.height }],
      };
  const other = same ?? equal.frames[2];
  const exact = swapPhotos(equal, p, a.id, other.id)!;
  assert.equal(exact.reshaped, 0);
  const crop = (s: Spread, id: string) => s.frames.find((f) => f.id === id)!;
  assert.deepEqual(crop(exact.spread, a.id).crop, a.crop);
  assert.deepEqual(crop(exact.spread, other.id).crop, other.crop);

  const odd: Spread = {
    ...spread,
    frames: [a, { ...b, height: b.height / 2 }],
  };
  const moved = swapPhotos(odd, p, a.id, b.id)!;
  assert.equal(moved.reshaped, 2);
  const now = crop(moved.spread, a.id);
  const zoom = (f: typeof a) => fitCrop(p.assets[0], f, p).width / f.crop.width;
  assert.ok(Math.abs(zoom(now) - zoom(a)) < 1e-9);
  assert.ok(now.crop.x >= 0 && now.crop.x + now.crop.width <= 1 + 1e-9);
  assert.ok(now.crop.y >= 0 && now.crop.y + now.crop.height <= 1 + 1e-9);
});

test("the same photo used twice swaps by frame, and nothing else is accepted", () => {
  const { p, spread } = album();
  const [a, b] = spread.frames;
  const twice = {
    ...spread,
    frames: [a, { ...b, assetId: a.assetId, crop: fitCrop(p.assets[0], b, p) }],
  };
  assert.deepEqual(
    swapPhotos(twice, p, a.id, b.id)!.spread.frames.map((f) => f.id),
    [b.id, a.id],
  );
  assert.equal(swapPhotos(spread, p, a.id, a.id), undefined);
  assert.equal(swapPhotos(spread, p, a.id, "gone"), undefined);
});

test("the photo beside is found in every direction, and in every layout", () => {
  const { p, spread } = album();
  const place = (id: string, x: number, y: number, w: number, h: number) => ({
    ...spread.frames[0],
    id,
    x,
    y,
    width: w,
    height: h,
  });
  const frames = [
    place("left", 0.05, 0.1, 0.4, 0.8),
    place("top", 0.55, 0.1, 0.4, 0.35),
    place("bottom", 0.55, 0.55, 0.4, 0.35),
  ];
  const beside = (id: string, d: Parameters<typeof photoBeside>[2]) =>
    photoBeside(frames, id, d, p);
  assert.equal(beside("top", "down"), "bottom");
  assert.equal(beside("bottom", "up"), "top");
  assert.equal(beside("bottom", "left"), "left");
  assert.equal(beside("left", "right"), "top");
  assert.equal(beside("left", "up"), undefined);
  assert.equal(beside("top", "right"), undefined);
  // From any photo the keys reach every other one.
  for (let count = 2; count <= 8; count++)
    for (const fold of ["avoid", "across"] as const)
      for (let layout = 0; layout < 6; layout++) {
        const all = layoutRects(count, layout, fold).map((r, i) => ({
          ...spread.frames[0],
          ...r,
          id: `${i}`,
        }));
        const seen = new Set(["0"]);
        for (const id of seen)
          for (const d of ["left", "right", "up", "down"] as const) {
            const next = photoBeside(all, id, d, p);
            if (next) seen.add(next);
          }
        assert.equal(seen.size, count, `${count} ${fold} ${layout}`);
      }
});
