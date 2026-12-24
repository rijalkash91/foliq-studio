import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readCaptured } from "../src/exif.ts";
import type { Captured } from "../src/exif.ts";
import {
  blankProject,
  changeSide,
  fitCrop,
  layoutRects,
  makeSpread,
  relayout,
  validateProject,
  zoomCrop,
} from "../src/model.ts";
import type { Asset } from "../src/model.ts";
import { layoutPresets } from "../src/layouts.ts";
import { readingOrder, sortSpread } from "../src/sort.ts";
import { withExif } from "./fixtures/exif.ts";

const jpeg = readFileSync("public/demo/celebration.jpg");
const read = (data: Uint8Array) => readCaptured(new Uint8Array(data).buffer);
const time = "2026:06:20 14:05:09";

test("the capture time is read in both byte orders, with fraction and zone", () => {
  const clock = Date.UTC(2026, 5, 20, 14, 5, 9);
  for (const little of [true, false]) {
    assert.deepEqual(read(withExif(jpeg, { date: time, little })), { clock });
    assert.deepEqual(
      read(
        withExif(jpeg, {
          date: time,
          offset: "-03:30",
          fraction: "25",
          little,
        }),
      ),
      { clock: clock + 250, offset: -210 },
    );
  }
});

test("missing, impossible and damaged capture times are none", () => {
  assert.equal(read(jpeg), null);
  assert.equal(read(new Uint8Array()), null);
  assert.equal(read(Buffer.from("\x89PNG\r\n\x1a\n", "latin1")), null);
  assert.equal(read(withExif(jpeg, { offset: "+08:00" })), null);
  for (const date of [
    "0000:00:00 00:00:00",
    "2026:02:30 10:00:00",
    "2026:06:20 25:00:00",
    "    :  :     :  :  ",
    "yesterday",
  ])
    assert.equal(read(withExif(jpeg, { date })), null, date);
  // Cut off or changed anywhere in the metadata: never an exception.
  const whole = withExif(jpeg, { date: time, offset: "+08:00" });
  for (let i = 0; i < 160; i++) {
    read(whole.subarray(0, i));
    const damaged = Buffer.from(whole);
    damaged[i] = 0xff;
    read(damaged);
  }
});

const photo = (i: number, filename: string, wide = true): Asset => ({
  id: `p${i}`,
  version: `v${i}`,
  filename,
  path: filename,
  width: wide ? 6000 : 4000,
  height: wide ? 4000 : 6000,
  bytes: 1,
  fingerprint: `f${i}`,
  review: false,
});
/** A spread with the photos of the library in the order given. */
function album(names: string[], order = names.map((_, i) => i)) {
  const p = blankProject();
  p.assets = names.map((name, i) => photo(i, name));
  p.spreads = [
    makeSpread(
      order.map((i) => p.assets[i]),
      p,
      "Spread",
    ),
  ];
  return p;
}
const result = (
  p: ReturnType<typeof album>,
  by: "captured" | "filename",
  reverse = false,
  times: (Captured | null)[] = [],
) => {
  const before = structuredClone(p);
  const sorted = sortSpread(
    p.spreads[0],
    p,
    by,
    reverse,
    new Map(times.map((t, i) => [`v${i}`, t])),
  );
  assert.deepEqual(p, before, "the input is not changed");
  validateProject({ ...p, spreads: [sorted.spread] });
  const place = ({
    x,
    y,
    width,
    height,
  }: (typeof p.spreads)[0]["frames"][0]) => ({
    x,
    y,
    width,
    height,
  });
  assert.deepEqual(
    sorted.spread.frames.map(place),
    p.spreads[0].frames.map(place),
    "the layout stays",
  );
  // Sorting again changes nothing.
  assert.equal(
    sortSpread(
      sorted.spread,
      p,
      by,
      reverse,
      new Map(times.map((t, i) => [`v${i}`, t])),
    ).changed,
    false,
  );
  return {
    ...sorted,
    ids: readingOrder(sorted.spread.frames).map((i) =>
      Number(sorted.spread.frames[i].assetId.slice(1)),
    ),
  };
};

test("file names sort naturally, with library order for equal names", () => {
  const p = album(["IMG_10.jpg", "img_2.jpg", "IMG_1.jpg", "IMG_2.jpg"]);
  assert.deepEqual(result(p, "filename").ids, [2, 1, 3, 0]);
  assert.deepEqual(result(p, "filename", true).ids, [0, 1, 3, 2]);
});

test("capture times sort with ties and undated photos in library order", () => {
  const p = album(["a", "b", "c", "d", "e"], [4, 3, 2, 1, 0]);
  const times = [{ clock: 5 }, null, { clock: 3 }, null, { clock: 3 }];
  assert.deepEqual(result(p, "captured", false, times).ids, [2, 4, 0, 1, 3]);
  assert.deepEqual(result(p, "captured", true, times).ids, [0, 2, 4, 1, 3]);
  assert.deepEqual(
    result(p, "captured", false, [null, null, null, null, null]).ids,
    [0, 1, 2, 3, 4],
  );
});

test("time zones count only when every dated photo has one", () => {
  const hour = 3_600_000;
  const p = album(["a", "b", "c"]);
  const a = { clock: 10 * hour, offset: 480 },
    b = { clock: 9 * hour, offset: 420 };
  // 02:00 and 02:00 UTC are the same moment; library order decides.
  assert.deepEqual(result(p, "captured", false, [a, b, null]).ids, [0, 1, 2]);
  // One camera without a zone: compare what the clocks showed.
  const c = { clock: 9.5 * hour };
  assert.deepEqual(result(p, "captured", false, [a, b, c]).ids, [1, 2, 0]);
});

test("a photo used twice on the spread keeps both places", () => {
  const p = album(["b", "a"], [0, 1, 0]);
  assert.deepEqual(result(p, "filename").ids, [1, 0, 0]);
});

test("a frame of the same shape keeps the exact crop, another shape keeps zoom and bounds", () => {
  const p = album(["b", "a"]);
  p.assets[1].width = 4000;
  p.assets[1].height = 6000;
  const [first, second] = p.spreads[0].frames;
  first.crop = { ...zoomCrop(p.assets[0], first, p, 2), x: 0.1 };
  const same = result(p, "filename");
  assert.equal(same.reshaped, 0);
  assert.deepEqual(same.spread.frames[1], {
    ...first,
    x: second.x,
    y: second.y,
    width: second.width,
    height: second.height,
  });

  p.spreads[0] = relayout(
    {
      ...p.spreads[0],
      frames: [...p.spreads[0].frames, { ...second, id: "x" }],
    },
    p,
    6,
  );
  const moved = result(p, "filename", false);
  assert.ok(moved.reshaped > 0);
  const frame = moved.spread.frames.find((f) => f.id === first.id)!;
  const zoom = fitCrop(p.assets[0], frame, p).width / frame.crop.width;
  assert.ok(Math.abs(zoom - 2) < 1e-6);
});

test("every layout has one reading order that ends on the right page", () => {
  for (const fold of ["avoid", "across"] as const)
    for (let n = 1; n <= 8; n++)
      for (let v = 0; v < layoutPresets.length; v++) {
        const rects = layoutRects(n, v, fold);
        const order = readingOrder(rects);
        assert.deepEqual(
          [...order].sort(),
          rects.map((_, i) => i),
        );
        if (fold === "avoid")
          for (let i = 1; i < n; i++)
            assert.ok(
              !(rects[order[i]].x < 0.5 && rects[order[i - 1]].x >= 0.5),
            );
      }
  // Two rows of three across the fold read row by row.
  const across = [0, 1, 2, 3, 4, 5].map((i) => ({
    x: (i % 3) / 3,
    y: i < 3 ? 0 : 0.5,
    width: 1 / 3,
    height: 0.5,
  }));
  assert.deepEqual(readingOrder(across), [0, 1, 2, 3, 4, 5]);
});

test("a single page sorts within its half", () => {
  const p = album(["b", "a"]);
  p.spreads[0] = relayout({ ...p.spreads[0], side: "opening" }, p, 0);
  assert.ok(result(p, "filename").spread.frames.every((f) => f.x >= 0.5));
  assert.equal(changeSide(p.spreads[0], "opening", p).frames.length, 2);
});
