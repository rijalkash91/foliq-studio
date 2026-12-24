import { test } from "node:test";
import assert from "node:assert/strict";
import { layoutPresets } from "../src/layouts.ts";
import {
  blankProject,
  fitCrop,
  layoutRects,
  makeSpread,
  relayout,
  validateProject,
  zoomCrop,
} from "../src/model.ts";
import type { Project, Rect, Spread } from "../src/model.ts";
import {
  allowsRects,
  arrange,
  rankLayouts,
  suitsFrame,
} from "../src/smartlayout.ts";
import type { LayoutOption } from "../src/smartlayout.ts";
import { readingOrder } from "../src/sort.ts";

const portrait = 2 / 3,
  landscape = 3 / 2;
/** One spread with photos of these shapes, width divided by height. */
function album(ratios: number[], change: Partial<Project> = {}) {
  const p = { ...blankProject(), ...change };
  p.assets = ratios.map((ratio, i) => ({
    id: `p${i}`,
    version: `v${i}`,
    filename: `${i}.jpg`,
    path: `${i}.jpg`,
    width: Math.round(4000 * ratio),
    height: 4000,
    bytes: 1,
    fingerprint: `f${i}`,
    review: false,
  }));
  p.spreads = [makeSpread(p.assets, p, "Spread")];
  return p;
}
const geometry = (rects: Rect[]) =>
  JSON.stringify(
    readingOrder(rects).map((i) => {
      const { x, y, width, height } = rects[i];
      return { x, y, width, height };
    }),
  );
const story = (s: Spread) =>
  readingOrder(s.frames).map((i) => Number(s.frames[i].assetId.slice(1)));
const shape = (r: Rect, p: Project) =>
  (r.width * p.pageWidth * 2) / (r.height * p.pageHeight);
const loss = (a: number, b: number) => 1 - Math.min(a / b, b / a);
/** What filling the frames of a spread hides, measured without the engine. */
const cropLoss = (s: Spread, p: Project) =>
  s.frames.reduce((sum, f) => {
    const a = p.assets.find((a) => a.id === f.assetId)!;
    return sum + loss(a.width / a.height, shape(f, p));
  }, 0);

/** Portrait photos in landscape frames, and the reverse. */
const mismatches = (s: Spread, p: Project) =>
  s.frames.filter((f) => {
    const a = p.assets.find((a) => a.id === f.assetId)!;
    const [photo, frame] = [a.width / a.height, shape(f, p)];
    return (photo < 0.9 && frame > 1.1) || (photo > 1.1 && frame < 0.9);
  }).length;

/** What must hold for every option, whatever the photos. */
function check(p: Project, options: LayoutOption[]) {
  const [before] = p.spreads;
  for (const { spread, cropLoss: reported } of options) {
    validateProject({ ...p, spreads: [spread] });
    assert.ok(allowsRects(spread.frames, spread.side, p.fold));
    const ids = (s: Spread) => s.frames.map((f) => f.id + f.assetId).sort();
    assert.deepEqual(ids(spread), ids(before), "no photo is lost or doubled");
    assert.ok(Math.abs(reported - cropLoss(spread, p)) < 1e-3);
    // What is shown is what a later relayout keeps.
    const same = relayout(spread, p, spread.layout);
    assert.deepEqual(
      same.frames.map((f) => [f.id, f.x, f.y, f.width, f.height]),
      spread.frames.map((f) => [f.id, f.x, f.y, f.width, f.height]),
    );
    for (const f of spread.frames) {
      const a = p.assets.find((a) => a.id === f.assetId)!;
      const visible = (f.crop.width * a.width) / (f.crop.height * a.height);
      assert.ok(Math.abs(visible / shape(f, p) - 1) < 1e-6, "not stretched");
    }
  }
}

test("portrait photos get vertical frames and landscape photos horizontal ones", () => {
  for (const ratios of [
    [landscape, portrait, portrait],
    [portrait, landscape, portrait],
    [portrait, portrait, landscape],
    [portrait, landscape, landscape],
    [landscape, portrait],
    [landscape, portrait, landscape, portrait],
  ]) {
    const p = album(ratios);
    const options = rankLayouts(p.spreads[0], p, "fit");
    check(p, options);
    // Without the engine, the photos stay in the frames by number. A photo in
    // a frame of the other orientation counts as half a photo lost, so a layout
    // that hides a little less that way does not win.
    const naive = layoutPresets.map((_, i) => {
      const spread = relayout(p.spreads[0], p, i);
      return { loss: cropLoss(spread, p), wrong: mismatches(spread, p) };
    });
    const [best] = options;
    assert.ok(
      naive.every(
        (n) =>
          best.cropLoss + best.mismatched / 2 <= n.loss + n.wrong / 2 + 1e-9,
      ),
      `${ratios}`,
    );
    if (ratios.length === 3)
      assert.ok(naive.every((n) => best.cropLoss <= n.loss + 1e-9));
    for (const o of options.filter((o) => naive[o.spread.layout])) {
      const { loss, wrong } = naive[o.spread.layout];
      assert.ok(o.cropLoss + o.mismatched / 2 <= loss + wrong / 2 + 1e-9);
    }
  }
  // One tall place on the left page and two wide ones on the right page.
  const p = album([landscape, portrait, landscape]);
  const rects = [
    { x: 0.1, y: 0.1, width: 0.25, height: 0.8 },
    { x: 0.55, y: 0.1, width: 0.4, height: 0.38 },
    { x: 0.55, y: 0.52, width: 0.4, height: 0.38 },
  ];
  const fit = arrange(p.spreads[0], p, rects, 0, "fit")!;
  assert.deepEqual(story(fit.spread), [1, 0, 2]);
  assert.equal(fit.mismatched, 0);
  assert.equal(fit.reordered, true);
  const order = arrange(p.spreads[0], p, rects, 0, "order")!;
  assert.deepEqual(story(order.spread), [0, 1, 2]);
  assert.equal(order.mismatched, 2);
  assert.equal(order.reordered, false);
});

test("the matching is the best of all possible ones", () => {
  // The same numbers on every run.
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const permutations = (items: number[]): number[][] =>
    items.length
      ? items.flatMap((x) =>
          permutations(items.filter((y) => y !== x)).map((rest) => [
            x,
            ...rest,
          ]),
        )
      : [[]];
  const facing = (r: number) => (r < 0.9 ? -1 : r > 1.1 ? 1 : 0);
  for (let round = 0; round < 24; round++) {
    const n = 2 + (round % 5);
    const p = album(Array.from({ length: n }, () => 0.4 + random() * 2.2));
    for (const layout of [0, 6, 8, 15]) {
      const rects = layoutRects(n, layout, p.fold);
      const slots = readingOrder(rects).map((i) => shape(rects[i], p));
      const costs = permutations(p.assets.map((_, i) => i)).map((order) =>
        order.reduce((sum, photo, slot) => {
          const ratio = p.assets[photo].width / p.assets[photo].height;
          const later = order.slice(0, slot).filter((o) => o > photo).length;
          return (
            sum +
            loss(ratio, slots[slot]) +
            (facing(ratio) * facing(slots[slot]) < 0 ? 0.5 : 0) +
            later * 0.02
          );
        }, 0),
      );
      const option = arrange(p.spreads[0], p, rects, layout, "fit")!;
      assert.ok(Math.abs(option.cost - Math.min(...costs)) < 1e-9);
    }
  }
});

test("every layout that was possible before is still listed, once", () => {
  for (const fold of ["avoid", "across"] as const)
    for (const side of ["spread", "opening", "closing"] as const)
      for (const [pageWidth, pageHeight] of [
        [12, 12],
        [11, 8.5],
        [8, 12],
      ])
        for (let n = 1; n <= 8; n++) {
          const p = album(
            [portrait, landscape, 1, 3, 0.5, landscape, portrait, 1].slice(
              0,
              n,
            ),
            { fold, pageWidth, pageHeight },
          );
          p.spreads[0] = relayout({ ...p.spreads[0], side }, p, 0);
          const before = structuredClone(p);
          const expected = new Set(
            layoutPresets.map((_, i) =>
              geometry(layoutRects(n, i, fold, side)),
            ),
          );
          for (const mode of ["fit", "order"] as const) {
            const options = rankLayouts(p.spreads[0], p, mode);
            check(p, options);
            const listed = options.map((o) => geometry(o.spread.frames));
            assert.equal(listed.length, new Set(listed).size);
            for (const key of expected) assert.ok(listed.includes(key));
            const made = options.filter((o) => !layoutPresets[o.spread.layout]);
            assert.equal(made.length, listed.length - expected.size);
            assert.ok(made.length > 0 && made.length <= 8);
            // Nothing is cropped in the layouts made for these photos.
            assert.ok(made.every((o) => o.cropLoss < 1e-9));
            assert.ok(
              options.every(
                (o, i) => !i || o.cost >= options[i - 1].cost - 1e-8,
              ),
            );
            assert.deepEqual(rankLayouts(p.spreads[0], p, mode), options);
            if (mode === "order")
              for (const o of options)
                assert.deepEqual(story(o.spread), story(p.spreads[0]));
          }
          assert.deepEqual(p, before, "nothing changes before applying");
        }
});

test("equal photos keep their order, and applying the best option again changes nothing", () => {
  const same = album([landscape, landscape, landscape, landscape, landscape]);
  for (const option of rankLayouts(same.spreads[0], same, "fit"))
    assert.deepEqual(story(option.spread), [0, 1, 2, 3, 4]);

  const p = album([landscape, portrait, 1, portrait, landscape, 2.4]);
  const [best] = rankLayouts(p.spreads[0], p, "fit");
  const [again] = rankLayouts(best.spread, p, "fit");
  assert.equal(again.spread.layout, best.spread.layout);
  assert.deepEqual(story(again.spread), story(best.spread));
  assert.equal(again.reshaped, 0);
  assert.deepEqual(again.spread, best.spread);
});

test("places across a protected fold, on an inactive page or outside are refused", () => {
  const p = album([3]);
  const wide = [{ x: 0.1, y: 0.3, width: 0.8, height: 0.27 }];
  assert.equal(arrange(p.spreads[0], p, wide, 0, "fit"), null);
  const across = { ...p, fold: "across" as const };
  assert.ok(arrange(p.spreads[0], across, wide, 0, "fit"));
  const left = [{ x: 0.05, y: 0.1, width: 0.4, height: 0.8 }];
  const right = [{ x: 0.55, y: 0.1, width: 0.4, height: 0.8 }];
  const on = (side: Spread["side"], rects: Rect[]) =>
    !!arrange({ ...p.spreads[0], side }, across, rects, 0, "fit");
  assert.deepEqual(
    [
      on("opening", left),
      on("opening", right),
      on("closing", left),
      on("closing", right),
    ],
    [false, true, true, false],
  );
  assert.equal(on("spread", [{ x: 0.7, y: 0, width: 0.4, height: 1 }]), false);
  assert.equal(on("spread", [...left, ...right]), false);
});

test("a crop made by hand keeps its zoom and focus, and prefers a frame of its shape", () => {
  const p = album([portrait, portrait]);
  const rects = [
    { x: 0.1, y: 0.1, width: 0.25, height: 0.75 },
    { x: 0.6, y: 0.1, width: 0.3, height: 0.8 },
  ];
  p.spreads[0] = arrange(p.spreads[0], p, rects, 0, "order")!.spread;
  const [first] = p.spreads[0].frames;
  first.crop = { ...zoomCrop(p.assets[0], first, p, 2), x: 0.05, y: 0.1 };
  // The same places: exactly the same crop.
  const same = arrange(p.spreads[0], p, rects, 0, "fit")!;
  assert.deepEqual(same.spread, p.spreads[0]);
  assert.equal(same.reshaped, 0);
  // The places changed sides: the photo follows the frame of its shape.
  const swapped = [
    { ...rects[1], x: 0.1 },
    { ...rects[0], x: 0.6 },
  ];
  const moved = arrange(p.spreads[0], p, swapped, 0, "fit")!;
  assert.deepEqual(story(moved.spread), [1, 0]);
  assert.deepEqual(moved.spread.frames[1].crop, first.crop);
  // Another shape: the zoom stays.
  const other = arrange(p.spreads[0], p, swapped, 0, "order")!;
  const frame = other.spread.frames[0];
  const zoom = fitCrop(p.assets[0], frame, p).width / frame.crop.width;
  assert.ok(Math.abs(zoom - 2) < 1e-6);
  assert.equal(other.reshaped, 2);
});

test("locked and empty spreads have no options", () => {
  const p = album([1, 2]);
  assert.deepEqual(
    rankLayouts({ ...p.spreads[0], locked: true }, p, "fit"),
    [],
  );
  assert.deepEqual(rankLayouts({ ...p.spreads[0], frames: [] }, p, "fit"), []);
});

test("layouts in the shape of the photos come first, and stay on the paper apart from each other", () => {
  for (const mode of ["fit", "order"] as const)
    for (const [pageWidth, pageHeight] of [
      [12, 12],
      [11, 8.5],
      [8, 12],
    ])
      for (const ratios of [
        [landscape, landscape, landscape, portrait],
        [landscape, portrait, landscape],
        [portrait, portrait, landscape, landscape],
        [landscape, landscape, landscape, landscape, landscape, landscape],
        [1, portrait, landscape, 16 / 9, 3 / 4, 1, landscape, portrait],
      ]) {
        const p = album(ratios, { pageWidth, pageHeight });
        const options = rankLayouts(p.spreads[0], p, mode);
        assert.ok(options[0].cropLoss < 1e-9, `${ratios} ${pageWidth}`);
        for (const o of options.filter((o) => !layoutPresets[o.spread.layout]))
          o.spread.frames.forEach((f, i) => {
            assert.ok(f.crop.width > 1 - 1e-9 && f.crop.height > 1 - 1e-9);
            for (const g of o.spread.frames.slice(i + 1))
              assert.ok(
                f.x + f.width < g.x ||
                  g.x + g.width < f.x ||
                  f.y + f.height < g.y ||
                  g.y + g.height < f.y,
              );
          });
      }
});

test("a frame takes photos of about its shape, or as unsuitable as the one it has", () => {
  const p = album([portrait, landscape, 1, 4 / 3, 3]);
  const [tall, wide, square, four, strip] = p.assets;
  const frame = (ratio: number) => ({
    x: 0,
    y: 0,
    width: ratio / 4,
    height: 0.5,
  });
  const suits = (a: typeof tall, ratio: number, now?: typeof tall) =>
    suitsFrame(a, frame(ratio), now, p);
  assert.ok(suits(tall, portrait) && suits(wide, landscape));
  assert.ok(suits(four, landscape) && suits(square, landscape));
  assert.ok(!suits(tall, landscape) && !suits(wide, portrait));
  assert.ok(!suits(tall, landscape, wide) && !suits(strip, landscape, wide));
  // A very wide frame that already crops a landscape photo takes another one.
  assert.ok(!suits(wide, 2.6) && suits(wide, 2.6, wide));
  assert.ok(!suits(tall, 2.6, wide) && suits(wide, 2.6, tall));
});
