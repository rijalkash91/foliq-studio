import { test } from "node:test";
import assert from "node:assert/strict";
import {
  blankProject,
  fitCrop,
  layoutRects,
  makeSpread,
  pinFrame,
  validateProject,
  zoomCrop,
} from "../src/model.ts";
import type { Asset, Spread } from "../src/model.ts";
import { movePhoto } from "../src/move.ts";
import { rankLayouts } from "../src/smartlayout.ts";
import { readingOrder, sortSpreads } from "../src/sort.ts";
import { photoBeside, swapAcross, swapPhotos } from "../src/swap.ts";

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

test("swapped photos stay where they were put in every layout, until they are let go", () => {
  const make = (n: number) => {
    const shapes = [
      [6000, 4000],
      [4000, 6000],
      [6000, 4000],
      [4000, 6000],
      [5000, 5000],
      [6000, 4000],
      [4000, 6000],
    ];
    const assets = shapes.slice(0, n).map(([w, h], i) => asset(`p${i}`, w, h));
    const p = { ...blankProject(), assets };
    return { p, spread: makeSpread(assets, p, "Spread") };
  };
  const read = (s: Spread) => readingOrder(s.frames).map((i) => s.frames[i]);
  for (const n of [2, 3, 4, 5, 7]) {
    const { p, spread } = make(n);
    const [first, second] = read(spread);
    const done = swapPhotos(spread, p, first.id, second.id)!.spread;
    const chosen = read(done);
    assert.deepEqual(
      chosen.map((f) => !!f.pinned),
      chosen.map((_, i) => i < 2),
    );
    validateProject({ ...p, spreads: [done] });
    const options = rankLayouts(done, p, "fit");
    assert.ok(options.length > 5);
    for (const { spread: s } of options) {
      const now = read(s);
      assert.deepEqual([now[0].id, now[1].id], [second.id, first.id]);
      assert.ok(now[0].pinned && now[1].pinned);
    }
    assert.ok(options[0].cropLoss < 1e-9);
    const free = {
      ...done,
      frames: done.frames.map((f) => pinFrame(f, false)),
    };
    assert.ok(free.frames.every((f) => !("pinned" in f)));
    const orders = rankLayouts(free, p, "fit").map((o) =>
      read(o.spread)
        .map((f) => f.id)
        .join(),
    );
    assert.ok(new Set(orders).size > 1, `${n} photos may move again`);
  }
});

test("a sort and a move to another spread let photos go, and only true is a valid pin", () => {
  const { p, spread } = album();
  const [a, b] = spread.frames;
  const done = swapPhotos(spread, p, a.id, b.id)!.spread;
  const other = { ...makeSpread([p.assets[2]], p, "Other") };
  const both = { ...p, spreads: [done, other] };
  const moved = movePhoto(both, a.id, other.id, "fit")!.spreads;
  assert.ok(!moved[1].frames.find((f) => f.id === a.id)!.pinned);
  assert.ok(moved[0].frames.find((f) => f.id === b.id)!.pinned);
  const sorted = sortSpreads([done], p, "filename", false);
  assert.ok(sorted.changed);
  assert.ok(sorted.spreads[0].frames.every((f) => !f.pinned));
  const wrong = structuredClone(both) as any;
  wrong.spreads[0].frames[0].pinned = "yes";
  assert.throws(() => validateProject(wrong));
});

test("photos of two spreads change places, and nothing else changes", () => {
  const { p, spread } = album();
  const other = makeSpread([p.assets[1], p.assets[0]], p, "Other");
  const third = makeSpread([p.assets[2]], p, "Third");
  const project = { ...p, spreads: [spread, third, other] };
  const before = structuredClone(project);
  const a = spread.frames[0],
    b = other.frames[0];
  const { spreads } = swapAcross(project, a.id, b.id)!;
  assert.deepEqual(project, before);
  validateProject({ ...project, spreads });
  assert.equal(spreads[1], third);
  const place = ({ x, y, width, height }: typeof a) => [x, y, width, height];
  assert.deepEqual(
    spreads.map((s) => s.frames.map(place)),
    project.spreads.map((s) => s.frames.map(place)),
  );
  assert.equal(spreads[0].frames[0].id, b.id);
  assert.equal(spreads[2].frames[0].id, a.id);
  assert.deepEqual(spreads[0].frames.slice(1), spread.frames.slice(1));
  assert.deepEqual(spreads[2].frames.slice(1), other.frames.slice(1));

  assert.equal(swapAcross(project, a.id, spread.frames[1].id), undefined);
  assert.equal(swapAcross(project, a.id, "unknown"), undefined);
  for (const i of [0, 2]) {
    const locked = project.spreads.map((s, n) =>
      n === i ? { ...s, locked: true } : s,
    );
    assert.equal(
      swapAcross({ ...project, spreads: locked }, a.id, b.id),
      undefined,
    );
  }
});
