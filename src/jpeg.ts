/**
 * An sRGB profile (IEC 61966-2-1) made from its published numbers. The pages
 * are drawn in sRGB, and this tells every other program so.
 */
export function srgbProfile(): Uint8Array {
  const text = (value: string) => [...value].map((c) => c.charCodeAt(0));
  const u16 = (n: number) => [(n >> 8) & 255, n & 255];
  const u32 = (n: number) => [...u16(n >>> 16), ...u16(n & 0xffff)];
  const fixed = (n: number) => u32(Math.round(n * 65536) >>> 0);
  const name = "sRGB IEC61966-2.1";
  const xyz = (...v: number[]) => [
    ...text("XYZ "),
    ...u32(0),
    ...v.flatMap(fixed),
  ];
  const curve = [...text("curv"), ...u32(0), ...u32(1024)];
  for (let i = 0; i < 1024; i++) {
    const v = i / 1023;
    curve.push(
      ...u16(
        Math.round(
          65535 * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4),
        ),
      ),
    );
  }
  const tags: [string, number[]][] = [
    [
      "desc",
      [
        ...text("desc"),
        ...u32(0),
        ...u32(name.length + 1),
        ...text(name),
        ...Array(1 + 8 + 3 + 67).fill(0),
      ],
    ],
    ["cprt", [...text("text"), ...u32(0), ...text("Public domain"), 0]],
    ["wtpt", xyz(0.9642, 1, 0.8249)],
    // The primaries adapted to D50, as profiles need them.
    ["rXYZ", xyz(0.43607, 0.22249, 0.01392)],
    ["gXYZ", xyz(0.38515, 0.71687, 0.09708)],
    ["bXYZ", xyz(0.14307, 0.06061, 0.7141)],
    ["rTRC", curve],
    ["gTRC", curve],
    ["bTRC", curve],
  ];
  const table: number[] = [],
    data: number[] = [],
    places = new Map<number[], number>(),
    start = 128 + 4 + tags.length * 12;
  for (const [tag, value] of tags) {
    if (!places.has(value)) {
      places.set(value, start + data.length);
      data.push(...value);
      while (data.length % 4) data.push(0);
    }
    table.push(...text(tag), ...u32(places.get(value)!), ...u32(value.length));
  }
  return new Uint8Array([
    ...u32(start + data.length),
    ...u32(0),
    ...u32(0x02100000),
    ...text("mntrRGB XYZ "),
    ...[2026, 1, 1, 0, 0, 0].flatMap(u16),
    ...text("acsp"),
    ...Array(28).fill(0),
    ...[0.9642, 1, 0.8249].flatMap(fixed),
    ...Array(48).fill(0),
    ...u32(tags.length),
    ...table,
    ...data,
  ]);
}

/**
 * Gives a JPEG its resolution and color profile, in place of whatever the
 * browser wrote there. The picture itself is not touched. Refuses a file that
 * does not have the expected dimensions or is not complete.
 */
export function finishJpeg(
  jpeg: Uint8Array,
  width: number,
  height: number,
  ppi: number,
  profile: Uint8Array,
): Uint8Array<ArrayBuffer> {
  const bad = () => new Error("A page was not made correctly. Try again.");
  const u16 = (at: number) => (jpeg[at] << 8) | jpeg[at + 1];
  if (u16(0) !== 0xffd8 || u16(jpeg.length - 2) !== 0xffd9) throw bad();
  const keep: Uint8Array[] = [];
  let at = 2,
    size: [number, number] | undefined;
  while (u16(at) !== 0xffda) {
    const marker = u16(at),
      length = u16(at + 2);
    if (
      marker < 0xffc0 ||
      marker >= 0xffff ||
      length < 2 ||
      at + length > jpeg.length
    )
      throw bad();
    if (
      marker >= 0xffc0 &&
      marker <= 0xffcf &&
      ![0xffc4, 0xffc8, 0xffcc].includes(marker)
    )
      size = [u16(at + 7), u16(at + 5)];
    // Adobe's own marker says how the colors are stored, so it has to stay.
    const metadata = marker >= 0xffe0 && marker <= 0xffef && marker !== 0xffee;
    if (!metadata && marker !== 0xfffe)
      keep.push(jpeg.subarray(at, at + 2 + length));
    at += 2 + length;
  }
  if (size?.[0] !== width || size[1] !== height) throw bad();
  if (profile.length > 65519) throw bad();
  const pair = (n: number) => [n >> 8, n & 255];
  const head = [
    ...[0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 2, 1],
    ...pair(ppi),
    ...pair(ppi),
    ...[0, 0, 0xff, 0xe2],
    ...pair(profile.length + 16),
    ...[..."ICC_PROFILE\0"].map((c) => c.charCodeAt(0)),
    ...[1, 1],
  ];
  const parts = [new Uint8Array(head), profile, ...keep, jpeg.subarray(at)];
  const result = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let end = 0;
  for (const part of parts) {
    result.set(part, end);
    end += part.length;
  }
  return result;
}
