import { test } from "node:test";
import assert from "node:assert/strict";
import {
  maxSpreads,
  planAutoDesign,
  planPageChange,
} from "../src/autodesign.ts";
import {
  blankProject,
  fitCrop,
  makeSpread,
  redo,
  revise,
  undo,
  validateProject,
  zoomCrop,
} from "../src/model.ts";
import type { Asset, Project, Spread } from "../src/model.ts";
import { rankLayouts } from "../src/smartlayout.ts";
import type { Arrangement } from "../src/smartlayout.ts";
import { readingOrder } from "../src/sort.ts";

const photo = (i: number): Asset => ({
  id: `p${i}`,
  version: `v${i}`,
  // Duplicate filenames are allowed; only the id counts.
  filename: "same.jpg",
  path: `card-${i}/same.jpg`,
  width: i % 2 ? 4000 : 6000,
  height: i % 2 ? 6000 : 4000,
  bytes: 1,
  fingerprint: `f${i}`,
  review: false,
});
/** e: empty, E: locked empty, f: full, 1/2: that many photos, L: locked with one, o/c: empty opening/closing, C: closing with a photo */
function album(spec: string, photos = 20): Project {
  const p = blankProject();
  p.assets = Array.from({ length: photos }, (_, i) => photo(i));
  p.spreads = [...spec].map((kind, i): Spread => {
    const spread = makeSpread(
      p.assets.slice(16, 16 + ({ f: 3, 1: 1, 2: 2, L: 1, C: 1 }[kind] ?? 0)),
      p,
      `Spread ${i}`,
    );
    return {
      ...spread,
      locked: "EL".includes(kind),
      side:
        kind === "o" ? "opening" : "cC".includes(kind) ? "closing" : "spread",
      background: "#123456",
    };
  });
  return p;
}
const inOrder = (s: Spread) => readingOrder(s.frames).map((i) => s.frames[i]);
const design = (p: Project, count: number, mode: Arrangement = "order") => {
  const before = structuredClone(p);
  const plan = planAutoDesign(p, p.assets.slice(0, count), mode)!;
  assert.deepEqual(p, before, "the input is not changed");
  validateProject({ ...p, spreads: plan.spreads });
  // Each photo is placed exactly once, in album order. With "fit" they may
  // change places, but never to another spread.
  const changed = plan.spreads.filter((s) => ![...p.spreads].includes(s));
  assert.deepEqual(
    changed.flatMap((s) => {
      const before = p.spreads.find((old) => old.id === s.id)?.frames ?? [];
      const base = plan.bases.get(s)!;
      assert.deepEqual(
        s.frames.map((f) => f.id).sort(),
        base.frames.map((f) => f.id).sort(),
      );
      if (mode === "order")
        assert.deepEqual(
          inOrder(s).map((f) => f.id),
          inOrder(base).map((f) => f.id),
        );
      return inOrder(base)
        .slice(before.length)
        .map((f) => f.assetId);
    }),
    p.assets.slice(0, count).map((a) => a.id),
  );
  // Everything else, and the order of the album, is the same.
  const kept = plan.spreads.filter((s) => !plan.added.includes(s.id));
  assert.deepEqual(
    kept.map((s) => s.id),
    p.spreads.map((s) => s.id),
  );
  kept.forEach((s, i) => {
    if (plan.continued === s.id) {
      const { layout } = s;
      assert.deepEqual(
        { ...s, frames: [] },
        { ...p.spreads[i], layout, frames: [] },
      );
      for (const f of p.spreads[i].frames)
        assert.equal(
          s.frames.find((other) => other.id === f.id)?.assetId,
          f.assetId,
        );
    } else if (plan.filled.includes(s.id))
      assert.deepEqual({ ...s, layout: 0, frames: [] }, p.spreads[i]);
    else assert.equal(s, p.spreads[i]);
  });
  for (const s of changed)
    for (const f of s.frames) {
      if (s.side === "opening") assert.ok(f.x >= 0.5);
      if (s.side === "closing") assert.ok(f.x + f.width <= 0.5);
      assert.ok(f.x + f.width <= 0.5 || f.x >= 0.5, "clear of the fold");
    }
  return {
    plan,
    counts: plan.spreads.map((s) => s.frames.length),
  };
};

test("two empty spreads and eight photos become 3 + 3 and one new spread of 2", () => {
  const { plan, counts } = design(album("fefe"), 8);
  assert.deepEqual(counts, [3, 3, 3, 3, 2]);
  assert.equal(plan.continued, undefined);
  assert.equal(plan.filled.length, 2);
  assert.equal(plan.added.length, 1);
});

test("empty spreads are used first and new ones are added only for the rest", () => {
  for (const [spec, count, expected] of [
    ["eee", 1, [1, 0, 0]],
    ["eee", 2, [2, 0, 0]],
    ["eee", 8, [3, 3, 2]],
    ["eee", 9, [3, 3, 3]],
    ["eee", 10, [3, 3, 3, 1]],
    ["", 4, [3, 1]],
    ["ff", 4, [3, 3, 3, 1]],
    ["EeE", 5, [0, 3, 0, 2]],
    ["o", 3, [1, 2]],
    ["ofeC", 7, [1, 3, 3, 3, 1]],
    ["fC", 4, [3, 3, 1, 1]],
    ["fc", 4, [3, 3, 1]],
    ["fec", 3, [3, 3, 0]],
    ["c", 1, [1]],
    ["c", 3, [2, 1]],
  ] as [string, number, number[]][])
    assert.deepEqual(design(album(spec), count).counts, expected, spec);
});

test("the last spread is continued before a new one is started", () => {
  for (const [spec, count, expected] of [
    // The owner's album: opening page, a full spread and one leftover photo.
    ["of1", 8, [0, 3, 3, 3, 3]],
    ["f1", 1, [3, 2]],
    ["f2", 1, [3, 3]],
    ["f2", 5, [3, 3, 3, 1]],
    ["f1C", 4, [3, 3, 2, 1]],
    ["1ee", 4, [3, 2, 0]],
    ["e1", 4, [3, 2]],
    // Only the last one, and never a locked one or a single page.
    ["1f", 2, [1, 3, 2]],
    ["fL", 2, [3, 1, 2]],
    ["C", 2, [2, 1]],
  ] as [string, number, number[]][]) {
    const p = album(spec);
    if (spec[0] === "o") p.spreads[0].locked = true;
    assert.deepEqual(design(p, count).counts, expected, spec);
  }
  const p = album("f1");
  assert.equal(design(p, 1).plan.continued, p.spreads[1].id);
});

test("a photo is not put twice on the last spread", () => {
  const p = album("f1");
  const plan = planAutoDesign(p, p.assets.slice(16, 18), "fit")!;
  assert.equal(plan.continued, undefined);
  assert.deepEqual(
    plan.spreads.map((s) => s.frames.length),
    [3, 1, 2],
  );
});

test("continuing keeps the zoom and focus of the photo already there", () => {
  const p = album("1");
  const frame = p.spreads[0].frames[0];
  frame.crop = zoomCrop(p.assets[16], frame, p, 2);
  const zoom = (f: typeof frame) =>
    fitCrop(p.assets[16], f, p).width / f.crop.width;
  for (const mode of ["order", "fit"] as const) {
    const after = design(p, 2, mode).plan.spreads[0].frames.find(
      (f) => f.id === frame.id,
    )!;
    assert.ok(Math.abs(zoom(after) - 2) < 1e-9);
  }
});

test("no photos change nothing", () => {
  const p = album("ec");
  assert.deepEqual(planAutoDesign(p, [], "fit"), {
    spreads: p.spreads,
    filled: [],
    added: [],
    bases: new Map(),
  });
});

test("a photo that is already placed keeps its other place", () => {
  const p = album("fe");
  const plan = planAutoDesign(p, [p.assets[16]], "fit")!;
  assert.equal(plan.spreads[0], p.spreads[0]);
  assert.equal(plan.spreads[1].frames[0].assetId, "p16");
});

test("one undo and redo cover the whole design", () => {
  const p = album("fec");
  const { plan } = design(p, 12);
  const done = revise(
    { project: p, past: [], future: [] },
    { ...p, spreads: plan.spreads },
  );
  const back = undo(done);
  assert.deepEqual(back.project.spreads, p.spreads);
  assert.deepEqual(redo(back).project.spreads, plan.spreads);
});

test("an album that would be too long to open again is refused", () => {
  const p = album("e".padEnd(maxSpreads, "f"));
  assert.ok(planAutoDesign(p, p.assets.slice(0, 3), "fit"));
  assert.equal(planAutoDesign(p, p.assets.slice(0, 4), "fit"), null);
});

test("every designed spread gets the layout that suits its photos best", () => {
  let exchanged = 0;
  for (const mode of ["fit", "order"] as const) {
    const p = album("o1fec");
    p.spreads[0].locked = true;
    const { plan } = design(p, 14, mode);
    assert.ok(plan.bases.size > 4);
    for (const [s, base] of plan.bases) {
      const best = rankLayouts(base, p, mode)[0];
      assert.deepEqual(s, best.spread);
      exchanged += Number(best.reordered);
      const plain = rankLayouts(base, p, "order").find(
        (option) => option.spread.layout === 0,
      );
      assert.ok(best.cost <= (plain?.cost ?? Infinity));
    }
  }
  assert.ok(exchanged > 0);
});

test("a design for a large album is quick", () => {
  const p = blankProject();
  p.assets = Array.from({ length: 1000 }, (_, i) => photo(i));
  const start = performance.now();
  assert.ok(planAutoDesign(p, p.assets, "fit"));
  const time = performance.now() - start;
  console.log(`1000 photos: ${Math.round(time)} ms`);
  assert.ok(time < 5000, `${time} ms`);
});

/** Like `album`, but with different photos on every spread. */
function story(spec: string): Project {
  const p = album(spec, 200);
  let next = 0;
  p.spreads = p.spreads.map((s) => ({
    ...s,
    frames: s.frames.map((f) => ({ ...f, assetId: `p${next++}` })),
  }));
  return p;
}
const ids = (spreads: Spread[]) =>
  spreads.flatMap((s) => inOrder(s).map((f) => f.id));

test("an opening page passes its other photos on and the album stays in order", () => {
  for (const [spec, expected] of [
    // The owner's album: 23 full spreads and the rest.
    ["f".repeat(23) + "1", [1, ...Array(23).fill(3)]],
    ["fff", [1, 3, 3, 2]],
    ["f2f", [1, 3, 3, 1]],
    ["f", [1, 2]],
    ["fc", [1, 2, 0]],
    ["fC", [1, 2, 1]],
    ["f1C", [1, 3, 1]],
    ["2e", [1, 1]],
    ["211", [1, 3, 0]],
  ] as [string, number[]][]) {
    const p = story(spec);
    const before = structuredClone(p);
    const plan = planPageChange(p, p.spreads[0].id, "opening", "order")!;
    assert.deepEqual(p, before, "the input is not changed");
    validateProject({ ...p, spreads: plan.spreads });
    assert.deepEqual(
      plan.spreads.map((s) => s.frames.length),
      expected,
      spec,
    );
    assert.deepEqual(ids(plan.spreads), ids(p.spreads), spec);
    assert.equal(plan.spreads[0].side, "opening");
    assert.ok(plan.spreads[0].frames.every((f) => f.x >= 0.5));
    const fit = planPageChange(p, p.spreads[0].id, "opening", "fit")!;
    assert.deepEqual(ids(fit.spreads).sort(), ids(p.spreads).sort());
  }
});

test("passing photos on leaves locked spreads and unaffected spreads alone", () => {
  // One photo on spread 2 makes room, so spread 4 keeps its photos.
  const p = story("f1Lf");
  const plan = planPageChange(p, p.spreads[0].id, "opening", "fit")!;
  assert.deepEqual(plan.redesigned, [p.spreads[1].id]);
  assert.equal(plan.spreads[2], p.spreads[2]);
  assert.equal(plan.spreads[3], p.spreads[3]);
  assert.deepEqual(plan.added, []);
});

test("a closing page keeps the last photo and the others go in front of it", () => {
  for (const [spec, expected] of [
    ["ff", [3, 2, 1]],
    ["f1f", [3, 3, 1]],
    ["f2f", [3, 3, 1, 1]],
    ["fLf", [3, 1, 2, 1]],
    ["f", [2, 1]],
  ] as [string, number[]][]) {
    const p = story(spec);
    const last = p.spreads.at(-1)!;
    const plan = planPageChange(p, last.id, "closing", "order")!;
    validateProject({ ...p, spreads: plan.spreads });
    assert.deepEqual(
      plan.spreads.map((s) => s.frames.length),
      expected,
      spec,
    );
    assert.deepEqual(ids(plan.spreads), ids(p.spreads), spec);
    assert.equal(plan.spreads.at(-1)!.id, last.id);
    assert.equal(plan.spreads.at(-1)!.side, "closing");
  }
});

test("photos that move on keep their zoom, and a full album is refused", () => {
  const p = story("ff");
  const frame = p.spreads[0].frames.at(-1)!;
  const asset = p.assets.find((a) => a.id === frame.assetId)!;
  frame.crop = zoomCrop(asset, frame, p, 2);
  const plan = planPageChange(p, p.spreads[0].id, "opening", "fit")!;
  const after = plan.spreads
    .flatMap((s) => s.frames)
    .find((f) => f.id === frame.id)!;
  assert.ok(
    Math.abs(fitCrop(asset, after, p).width / after.crop.width - 2) < 1e-9,
  );
  const long = album("f".repeat(maxSpreads));
  assert.equal(
    planPageChange(long, long.spreads[0].id, "opening", "fit"),
    null,
  );
});

test("a last spread that was arranged by hand is not continued", () => {
  const p = album("f1");
  p.spreads[1].custom = true;
  const free = p.assets.filter(
    (a) => !p.spreads.some((s) => s.frames.some((f) => f.assetId === a.id)),
  );
  const plan = planAutoDesign(p, free.slice(0, 1), "fit")!;
  assert.equal(plan.continued, undefined);
  assert.equal(plan.spreads[1], p.spreads[1]);
});
