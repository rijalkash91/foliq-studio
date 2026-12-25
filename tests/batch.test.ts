import assert from "node:assert/strict";
import test from "node:test";
import { clearSpreads, duplicateSpreads, lockSpreads } from "../src/batch.ts";
import { blankProject, makeSpread, validateProject } from "../src/model.ts";
import type { Asset } from "../src/model.ts";

function album() {
  const p = blankProject();
  p.assets = [0, 1, 2, 3].map((i): Asset => ({
    id: `a${i}`,
    version: `v${i}`,
    filename: `${i}.jpg`,
    width: 3000,
    height: 2000,
    path: `${i}.jpg`,
    bytes: 1,
    fingerprint: `${i}`,
    review: false,
  }));
  p.spreads = [0, 1, 2, 3].map((i) =>
    makeSpread(p.assets.slice(0, i), p, `Spread ${i}`),
  );
  p.spreads[3].locked = true;
  return p;
}

test("copies go behind their spreads, with new IDs and the same crops", () => {
  const p = album(),
    before = structuredClone(p),
    ids = p.spreads.map((s) => s.id);
  const spreads = duplicateSpreads(p, [ids[1], ids[3]])!;
  assert.deepEqual(p, before);
  validateProject({ ...p, spreads });
  assert.deepEqual(
    spreads.map((s) => s.title),
    [
      "Spread 0",
      "Spread 1",
      "Spread 1 (copy)",
      "Spread 2",
      "Spread 3",
      "Spread 3 (copy)",
    ],
  );
  const all = spreads.flatMap((s) => [s.id, ...s.frames.map((f) => f.id)]);
  assert.equal(new Set(all).size, all.length);
  const bare = (s: (typeof spreads)[0]) => ({
    ...s,
    id: "",
    title: "",
    frames: s.frames.map((f) => ({ ...f, id: "" })),
  });
  assert.deepEqual(bare(spreads[5]), bare(spreads[4]));
  assert.equal(duplicateSpreads(p, ["gone"]), undefined);
});

test("clearing and locking say when there is nothing to do", () => {
  const p = album(),
    ids = p.spreads.map((s) => s.id);
  const cleared = clearSpreads(p, ids)!;
  assert.deepEqual(
    cleared.map((s) => s.frames.length),
    [0, 0, 0, 3],
  );
  assert.equal(cleared[0], p.spreads[0]);
  assert.equal(clearSpreads(p, [ids[0], ids[3]]), undefined);
  assert.ok(lockSpreads(p, ids, true)!.every((s) => s.locked));
  assert.equal(lockSpreads(p, ids, true)![3], p.spreads[3]);
  assert.equal(lockSpreads(p, [ids[3]], true), undefined);
});
