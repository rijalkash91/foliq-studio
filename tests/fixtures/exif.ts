/** A copy of `jpeg` with EXIF tags as a camera writes them, right after the start. */
export function withExif(
  jpeg: Uint8Array,
  {
    date,
    offset,
    fraction,
    little = false,
  }: {
    date?: string;
    offset?: string;
    fraction?: string;
    little?: boolean;
  },
): Buffer {
  const tags = (
    [
      [0x9003, date],
      [0x9011, offset],
      [0x9291, fraction],
    ] as [number, string | undefined][]
  ).filter((t): t is [number, string] => !!t[1]);
  const u16 = (n: number) => {
    const b = Buffer.alloc(2);
    if (little) b.writeUInt16LE(n);
    else b.writeUInt16BE(n);
    return b;
  };
  const u32 = (n: number) => {
    const b = Buffer.alloc(4);
    if (little) b.writeUInt32LE(n);
    else b.writeUInt32BE(n);
    return b;
  };
  // Header, the first directory with one entry, then the EXIF directory.
  const exifAt = 8 + 2 + 12 + 4;
  let end = exifAt + 2 + tags.length * 12 + 4;
  const texts: Buffer[] = [];
  const entries = tags.map(([tag, value]) => {
    const text = Buffer.from(`${value}\0`, "latin1");
    const head = [u16(tag), u16(2), u32(text.length)];
    if (text.length <= 4)
      return Buffer.concat([...head, text, Buffer.alloc(4 - text.length)]);
    texts.push(text);
    end += text.length;
    return Buffer.concat([...head, u32(end - text.length)]);
  });
  const tiff = Buffer.concat([
    Buffer.from(little ? "II" : "MM"),
    u16(42),
    u32(8),
    u16(1),
    u16(0x8769),
    u16(4),
    u32(1),
    u32(exifAt),
    u32(0),
    u16(tags.length),
    ...entries,
    u32(0),
    ...texts,
  ]);
  const size = Buffer.alloc(2);
  size.writeUInt16BE(tiff.length + 8);
  return Buffer.concat([
    jpeg.subarray(0, 2),
    Buffer.from([0xff, 0xe1]),
    size,
    Buffer.from("Exif\0\0"),
    tiff,
    jpeg.subarray(2),
  ]);
}
