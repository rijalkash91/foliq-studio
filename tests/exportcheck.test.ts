import { test } from "node:test";
import assert from "node:assert/strict";
import { blankProject, effectivePpi, makeSpread } from "../src/model.ts";
import type { Asset } from "../src/model.ts";
import { checkExport, placeOf, sumUp, whyBlocked } from "../src/exportcheck.ts";

const asset = (id: string, width = 6000, height = 4000): Asset => ({
  id,
  version: `${id}-v1`,
  filename: `${id}.jpg`,
  path: `${id}.jpg`,
  width,
  height,
  bytes: 1,
  fingerprint: id,
  review: false,
});
function album() {
  const p = blankProject("Album", "", 12, 12);
  p.assets = ["a", "b", "c"].map((id) => asset(id));
  p.spreads = [
    makeSpread([p.assets[0]], p, "One"),
    makeSpread([p.assets[1], p.assets[2]], p, "Two"),
  ];
  return p;
}
const all = new Set(["a-v1", "b-v1", "c-v1"]);
const settings = (p: ReturnType<typeof album>, ...spreads: number[]) => ({
  spreadIds: (spreads.length ? spreads : p.spreads.map((_, i) => i)).map(
    (i) => p.spreads[i].id,
  ),
  ppi: 100,
  bleed: false,
  kind: "proof" as const,
});
const ids = (list: { id: string }[]) => list.map((f) => f.id.split("-")[0]);

test("only the spreads that are exported can block an export", () => {
  const p = album();
  const without = new Set(["a-v1", "b-v1"]);
  const photos = { "c-v1": "changed" as const };
  assert.deepEqual(checkExport(p, settings(p, 0), without, photos).errors, []);
  for (const scope of [settings(p, 1), settings(p)]) {
    const { errors } = checkExport(p, scope, without, photos);
    assert.deepEqual(ids(errors), ["changed"]);
    // The number is that in the album, not in the export.
    assert.equal(placeOf(p, errors[0]), "Spread 2, photo 2");
    assert.match(whyBlocked(p, errors), /exported\. Spread 2, photo 2: c\.jpg/);
  }
  // A photo that is in no spread never blocks.
  p.assets.push(asset("unused"));
  assert.deepEqual(checkExport(p, settings(p, 0), all, {}).errors, []);
});

test("missing, unreadable and changed originals are errors", () => {
  const p = album();
  for (const status of ["missing", "unreadable", "changed"] as const)
    assert.equal(
      checkExport(p, settings(p), new Set(["b-v1", "c-v1"]), {
        "a-v1": status,
      }).errors.length,
      1,
    );
});

test("nothing in scope is an error, not an empty success", () => {
  const p = album();
  const none = { ...settings(p), spreadIds: ["gone"] };
  assert.deepEqual(ids(checkExport(p, none, all, {}).errors), ["no"]);
});

test("resolution counts the cropped pixels at the printed size", () => {
  const p = album();
  const f = p.spreads[0].frames[0];
  // Half a page, 6 × 12 inches, from exactly 300 pixels for every inch.
  Object.assign(f, { x: 0, y: 0, width: 0.25, height: 1 });
  f.crop = { x: 0, y: 0, width: 0.5, height: 1 };
  p.assets[0] = asset("a", 3600, 3600);
  assert.equal(effectivePpi(p.assets[0], f, p), 300);
  assert.ok(
    !ids(checkExport(p, settings(p, 0), all, {}).warnings).includes("ppi"),
  );
  // The same photo, zoomed in twice as far.
  f.crop = { x: 0.25, y: 0.25, width: 0.25, height: 0.5 };
  assert.equal(effectivePpi(p.assets[0], f, p), 150);
  const check = checkExport(p, settings(p, 0), all, {});
  assert.ok(ids(check.warnings).includes("ppi"));
  assert.deepEqual(check.errors, []);
});

test("a photo over the protected fold is an error, unless the album allows it", () => {
  const p = album();
  Object.assign(p.spreads[0].frames[0], { x: 0.3, width: 0.4 });
  assert.deepEqual(ids(checkExport(p, settings(p, 0), all, {}).errors), [
    "fold",
  ]);
  p.fold = "across";
  assert.deepEqual(checkExport(p, settings(p, 0), all, {}).errors, []);
});

test("a photo must lie on the one page of a cover, with a crop inside it", () => {
  const p = album();
  const [s] = p.spreads,
    [f] = s.frames;
  Object.assign(f, { x: 0.1, y: 0.1, width: 0.3, height: 0.5 });
  s.side = "closing";
  assert.deepEqual(checkExport(p, settings(p, 0), all, {}).errors, []);
  s.side = "opening";
  assert.deepEqual(ids(checkExport(p, settings(p, 0), all, {}).errors), [
    "side",
  ]);
  s.side = "closing";
  f.crop = { x: 0.6, y: 0, width: 0.5, height: 1 };
  assert.deepEqual(ids(checkExport(p, settings(p, 0), all, {}).errors), [
    "crop",
  ]);
});

test("what was agreed to ends with an edit, other settings or a new finding", () => {
  const p = album(),
    { key } = checkExport(p, settings(p), all, {});
  assert.equal(checkExport(structuredClone(p), settings(p), all, {}).key, key);
  const others = [
    checkExport({ ...p, revision: p.revision + 1 }, settings(p), all, {}),
    checkExport(p, settings(p, 0), all, {}),
    checkExport(p, { ...settings(p), ppi: 150 }, all, {}),
    checkExport(p, { ...settings(p), bleed: true }, all, {}),
    checkExport(p, settings(p), new Set(["a-v1"]), {}),
    checkExport(p, { ...settings(p), kind: "print" }, all, {}),
  ];
  for (const other of others) assert.notEqual(other.key, key);
});

test("for print, low resolution is measured against what is printed", () => {
  const p = album();
  // 6000 pixels over half a spread: 500 for every inch.
  Object.assign(p.spreads[0].frames[0], {
    x: 0,
    y: 0,
    width: 0.5,
    height: 1 / 3,
  });
  p.spreads[0].frames[0].crop = { x: 0, y: 0, width: 1, height: 0.5 };
  const low = (ppi: number) =>
    checkExport(p, { ...settings(p, 0), kind: "print", ppi }, all, {}).warnings;
  assert.deepEqual(low(500), []);
  assert.equal(sumUp(p, low(501)), "1 low resolution (spread 1)");
});
