import { test } from "node:test";
import assert from "node:assert/strict";
import { Incomplete, readColor } from "../src/color.ts";
import { finishJpeg, srgbProfile } from "../src/jpeg.ts";
import { pieces, printFindings, printSize } from "../src/print.ts";
import { blankProject, makeSpread } from "../src/model.ts";
import type { Asset } from "../src/model.ts";

const text = (value: string) => [...value].map((c) => c.charCodeAt(0));
const u16 = (n: number) => [n >> 8, n & 255];
const segment = (marker: number, data: ArrayLike<number>) => [
  0xff,
  marker,
  ...u16(data.length + 2),
  ...Array.from(data),
];
const frameHeader = (components: number, width = 40, height = 30) =>
  segment(0xc0, [
    8,
    ...u16(height),
    ...u16(width),
    components,
    ...Array(components * 3).fill(1),
  ]);
const jpeg = (...segments: number[][]) =>
  new Uint8Array([
    ...[0xff, 0xd8],
    ...segments.flat(),
    ...segment(0xda, [1, 1, 0, 0, 63, 0]),
    ...[1, 2, 3, 0xff, 0xd9],
  ]);
const icc = (data: Uint8Array, part = 1, of = 1) =>
  segment(0xe2, [...text("ICC_PROFILE\0"), part, of, ...data]);
const srgb = srgbProfile();

test("the color model and the profile are read without decoding", () => {
  const read = (...s: number[][]) => readColor(jpeg(...s).buffer);
  assert.deepEqual(read(frameHeader(3)), { model: "rgb", profile: "" });
  assert.deepEqual(read(icc(srgb), frameHeader(3)), {
    model: "rgb",
    profile: "sRGB IEC61966-2.1",
  });
  // Long profiles come in parts, and not always in order.
  assert.equal(
    read(
      icc(srgb.slice(900), 2, 2),
      icc(srgb.slice(0, 900), 1, 2),
      frameHeader(3),
    ).profile,
    "sRGB IEC61966-2.1",
  );
  assert.equal(
    read(icc(srgb.slice(0, 900), 1, 2), frameHeader(3)).problem,
    "damaged",
  );
  assert.equal(read(frameHeader(4)).model, "cmyk");
  assert.equal(read(frameHeader(1)).model, "gray");
  assert.equal(read(icc(srgb), frameHeader(4)).problem, "damaged");
  assert.equal(readColor(new Uint8Array(40).buffer).problem, "damaged");
});

test("Adobe RGB that only the camera data tells is found", () => {
  const entry = (tag: number, type: number, value: number[]) => [
    ...u16(tag),
    ...u16(type),
    ...[0, 0, 0, value.length > 3 ? 4 : 1],
    ...value,
  ];
  const directory = (...entries: number[][]) => [
    ...u16(entries.length),
    ...entries.flat(),
    ...[0, 0, 0, 0],
  ];
  const tiff = (index: string) => [
    ...text("MM\0*"),
    ...[0, 0, 0, 8],
    ...directory(entry(0x8769, 4, [0, 0, 0, 26])),
    ...directory(entry(0xa005, 4, [0, 0, 0, 44])),
    ...directory(entry(1, 2, [...text(index), 0])),
  ];
  const read = (index: string, ...more: number[][]) =>
    readColor(
      jpeg(
        segment(0xe1, [...text("Exif\0\0"), ...tiff(index)]),
        ...more,
        frameHeader(3),
      ).buffer,
    );
  assert.equal(read("R03").problem, "untagged-wide");
  assert.equal(read("R98").problem, undefined);
  // With its profile there is nothing to guess.
  assert.equal(read("R03", icc(srgb)).problem, undefined);
});

test("the start of a file is only an answer when it holds the answer", () => {
  const file = jpeg(icc(srgb), frameHeader(3));
  assert.throws(() => readColor(file.slice(0, 500).buffer, false), Incomplete);
  assert.equal(readColor(file.slice(0, 500).buffer).problem, "damaged");
});

test("PNG and WebP say it in their own ways", () => {
  const chunk = (name: string, data: number[]) => [
    ...[0, 0, ...u16(data.length)],
    ...text(name),
    ...data,
    ...[0, 0, 0, 0],
  ];
  const png = (type: number, ...chunks: number[][]) =>
    readColor(
      new Uint8Array([
        ...[0x89, ...text("PNG\r\n\x1a\n")],
        ...chunk("IHDR", [...Array(8).fill(1), 8, type, 0, 0, 0]),
        ...chunks.flat(),
        ...chunk("IDAT", [1]),
      ]).buffer,
    );
  assert.deepEqual(png(2), { model: "rgb", profile: "" });
  assert.equal(
    png(6, chunk("iCCP", [...text("Display P3\0"), 0, 1])).profile,
    "Display P3",
  );
  assert.equal(png(0, chunk("sRGB", [0])).model, "gray");
  const le = (n: number) => [n & 255, n >> 8, 0, 0];
  const webp = (flags: number, ...rest: number[]) =>
    readColor(
      new Uint8Array([
        ...text("RIFF"),
        ...le(0),
        ...text("WEBPVP8X"),
        ...le(10),
        flags,
        ...Array(9).fill(0),
        ...rest,
        ...Array(20).fill(0),
      ]).buffer,
    );
  assert.equal(webp(0).profile, "");
  assert.equal(
    webp(0x20, ...text("ICCP"), ...le(srgb.length), ...srgb).profile,
    "sRGB IEC61966-2.1",
  );
});

test("a page gets its resolution and profile, and the picture stays as it is", () => {
  const made = jpeg(
    segment(0xe0, [...text("JFIF\0"), 1, 1, 0, 0, 1, 0, 1, 0, 0]),
    segment(0xe1, text("Exif\0\0old")),
    icc(srgb.slice(0, 200)),
    segment(0xee, text("Adobe1")),
    segment(0xdb, [1, 2, 3]),
    frameHeader(3),
  );
  const page = finishJpeg(made, 40, 30, 300, srgb);
  assert.deepEqual([...page.slice(13, 18)], [1, ...u16(300), ...u16(300)]);
  assert.deepEqual(readColor(page.buffer), {
    model: "rgb",
    profile: "sRGB IEC61966-2.1",
  });
  const rest = [
    ...segment(0xee, text("Adobe1")),
    ...segment(0xdb, [1, 2, 3]),
    ...frameHeader(3),
    ...segment(0xda, [1, 1, 0, 0, 63, 0]),
    ...[1, 2, 3, 0xff, 0xd9],
  ];
  assert.deepEqual([...page.slice(-rest.length)], rest);
  assert.ok(!String.fromCharCode(...page).includes("old"));
  // Another size, or a file that was cut off, is never passed on.
  assert.throws(() => finishJpeg(made, 41, 30, 300, srgb));
  assert.throws(() => finishJpeg(made.slice(0, -1), 40, 30, 300, srgb));
});

test("pages have their printed size in pixels", () => {
  const p = { pageWidth: 12, pageHeight: 12, bleed: 0.125 };
  const size = (side: "spread" | "opening", bleed: boolean, ppi = 300) => {
    const { width, height } = printSize(p, side, ppi, bleed);
    return [width, height];
  };
  assert.deepEqual(size("spread", false), [7200, 3600]);
  assert.deepEqual(size("opening", false), [3600, 3600]);
  assert.deepEqual(size("spread", true), [7276, 3676]);
  // The fold is between two pixels, also when a page is not whole.
  assert.equal(
    printSize({ ...p, pageWidth: 8.27 }, "spread", 301, false).width % 2,
    0,
  );
});

test("bleed shows more of the photo, or says that its edge is stretched", () => {
  const draw = (from: number, length: number) =>
    pieces(0, 1000, 1000, 40, { from, length }, 4000);
  // Two pixels of the photo for each on paper, and enough left on both sides.
  assert.deepEqual(draw(1000, 2000), [
    { at: -40, size: 1080, from: 920, length: 2160 },
  ]);
  assert.deepEqual(draw(0, 4000), [
    { at: -40, size: 40, from: 0, length: 1, stretched: true },
    { at: 0, size: 1000, from: 0, length: 4000 },
    { at: 1000, size: 40, from: 3999, length: 1, stretched: true },
  ]);
  // Inside the paper, or without bleed, nothing is added.
  const crop = { from: 0, length: 4000 };
  assert.equal(pieces(10, 990, 1000, 40, crop, 4000).length, 1);
  assert.deepEqual(pieces(0, 1000, 1000, 0, crop, 4000), [
    { at: 0, size: 1000, ...crop },
  ]);
});

test("print finds colors, bleed and sizes it cannot do right", () => {
  const p = blankProject("Album", "", 12, 12);
  const asset: Asset = {
    id: "a",
    version: "v",
    filename: "a.jpg",
    path: "a.jpg",
    width: 6000,
    height: 6000,
    bytes: 1,
    fingerprint: "a",
    review: false,
  };
  p.assets = [asset];
  p.spreads = [makeSpread([asset], p, "One")];
  Object.assign(p.spreads[0].frames[0], {
    ...{ x: 0, y: 0, width: 0.5, height: 1 },
    crop: { x: 0, y: 0, width: 1, height: 1 },
  });
  const find = (color: any, ppi = 300, bleed = false) =>
    printFindings(p, p.spreads, color ? { v: color } : {}, ppi, bleed).map(
      (f) => `${f.level} ${f.id.split("-")[0]}`,
    );
  const good = { model: "rgb", profile: "Display P3" };
  assert.deepEqual(find(good), []);
  assert.deepEqual(find({ model: "rgb", profile: "" }), ["warning color"]);
  assert.deepEqual(find({ model: "cmyk", profile: "FOGRA39" }), [
    "error color",
  ]);
  assert.deepEqual(find({ ...good, problem: "damaged" }), ["error color"]);
  assert.deepEqual(find(good, 300, true), ["warning bleed"]);
  p.spreads[0].frames[0].crop = { x: 0.1, y: 0.1, width: 0.8, height: 0.8 };
  assert.deepEqual(find(good, 300, true), []);
  for (const ppi of [149, 601, 300.5, 0, NaN])
    assert.deepEqual(find(good, ppi), ["error resolution"]);
  // Said, instead of making it smaller.
  assert.deepEqual(find(good, 600), ["error too"]);
});
