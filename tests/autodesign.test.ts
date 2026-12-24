import { test } from "node:test";
import assert from "node:assert/strict";
import { maxSpreads, planAutoDesign } from "../src/autodesign.ts";
import {
  blankProject,
  makeSpread,
  redo,
  revise,
  undo,
  validateProject,
} from "../src/model.ts";
import type { Asset, Project, Spread } from "../src/model.ts";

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
/** e: empty, E: locked empty, f: with a photo, o/c: empty opening/closing, C: closing with a photo */
function album(spec: string, photos = 20): Project {
  const p = blankProject();
  p.assets = Array.from({ length: photos }, (_, i) => photo(i));
  p.spreads = [...spec].map((kind, i): Spread => {
    const full = "fC".includes(kind);
    const spread = makeSpread(full ? [p.assets[19]] : [], p, `Spread ${i}`);
    return {
      ...spread,
      locked: kind === "E",
      side:
        kind === "o" ? "opening" : "cC".includes(kind) ? "closing" : "spread",
      background: "#123456",
    };
  });
  return p;
}
const design = (p: Project, count: number) => {
  const before = structuredClone(p);
  const plan = planAutoDesign(p, p.assets.slice(0, count))!;
  assert.deepEqual(p, before, "the input is not changed");
  validateProject({ ...p, spreads: plan.spreads });
  // Each photo is placed exactly once, in album order.
  const changed = plan.spreads.filter(
    (s) => plan.filled.includes(s.id) || plan.added.includes(s.id),
  );
  assert.deepEqual(
    changed.flatMap((s) => s.frames.map((f) => f.assetId)),
    p.assets.slice(0, count).map((a) => a.id),
  );
  // Everything else, and the order of the album, is the same.
  const kept = plan.spreads.filter((s) => !plan.added.includes(s.id));
  assert.deepEqual(
    kept.map((s) => s.id),
    p.spreads.map((s) => s.id),
  );
  kept.forEach((s, i) => {
    if (plan.filled.includes(s.id))
      assert.deepEqual({ ...s, frames: [] }, p.spreads[i]);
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
  assert.deepEqual(counts, [1, 3, 1, 3, 2]);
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
    ["ff", 4, [1, 1, 3, 1]],
    ["EeE", 5, [0, 3, 0, 2]],
    ["o", 3, [1, 2]],
    ["ofeC", 7, [1, 1, 3, 3, 1]],
    ["fC", 4, [1, 3, 1, 1]],
    ["fc", 4, [1, 3, 1]],
    ["fec", 3, [1, 3, 0]],
    ["c", 1, [1]],
    ["c", 3, [2, 1]],
  ] as [string, number, number[]][])
    assert.deepEqual(design(album(spec), count).counts, expected, spec);
});

test("no photos change nothing", () => {
  const p = album("ec");
  assert.deepEqual(planAutoDesign(p, []), {
    spreads: p.spreads,
    filled: [],
    added: [],
  });
});

test("a photo that is already placed keeps its other place", () => {
  const p = album("fe");
  const plan = planAutoDesign(p, [p.assets[19]])!;
  assert.equal(plan.spreads[0], p.spreads[0]);
  assert.equal(plan.spreads[1].frames[0].assetId, "p19");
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
  assert.ok(planAutoDesign(p, p.assets.slice(0, 3)));
  assert.equal(planAutoDesign(p, p.assets.slice(0, 4)), null);
});
