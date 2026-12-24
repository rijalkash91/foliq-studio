/** When a photograph was taken, from its own metadata. */
export type Captured = {
  /** The time on the camera's clock, in milliseconds as if it were UTC. */
  clock: number;
  /** Minutes ahead of UTC, when the camera recorded it. */
  offset?: number;
};

/**
 * Reads the EXIF original date of a JPEG. Null for other files and for missing
 * or impossible dates. The date a file was last changed is never used instead.
 */
export function readCaptured(data: ArrayBuffer): Captured | null {
  try {
    const view = new DataView(data);
    if (view.getUint16(0) !== 0xffd8) return null;
    let at = 2;
    while (at + 4 <= view.byteLength) {
      const marker = view.getUint16(at);
      // Metadata comes before the picture itself.
      if (marker >> 8 !== 0xff || marker === 0xffda) return null;
      if (marker === 0xffff) {
        at++;
        continue;
      }
      const size = view.getUint16(at + 2);
      if (
        marker === 0xffe1 &&
        view.getUint32(at + 4) === 0x45786966 && // "Exif"
        view.getUint16(at + 8) === 0
      )
        return readTiff(new DataView(data, at + 10, size - 8));
      at += 2 + size;
    }
  } catch {
    // Damaged or cut off metadata: the same as none.
  }
  return null;
}

function readTiff(view: DataView): Captured | null {
  const little = view.getUint16(0) === 0x4949;
  const entries = (at: number) => {
    const found = new Map<number, number>();
    const count = view.getUint16(at, little);
    for (let i = 0; i < count; i++) {
      const entry = at + 2 + i * 12;
      found.set(view.getUint16(entry, little), entry);
    }
    return found;
  };
  const text = (entry: number | undefined) => {
    if (entry === undefined || view.getUint16(entry + 2, little) !== 2)
      return "";
    const size = view.getUint32(entry + 4, little);
    const start = size > 4 ? view.getUint32(entry + 8, little) : entry + 8;
    let value = "";
    for (let i = 0; i < Math.min(size, 64); i++)
      value += String.fromCharCode(view.getUint8(start + i));
    return value.split("\0")[0].trim();
  };
  const pointer = entries(view.getUint32(4, little)).get(0x8769);
  if (pointer === undefined) return null;
  const exif = entries(view.getUint32(pointer + 8, little));

  const date = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)$/.exec(
    text(exif.get(0x9003)),
  );
  if (!date) return null;
  const [year, month, day, hour, minute, second] = date.slice(1).map(Number);
  const clock = Date.UTC(year, month - 1, day, hour, minute, second);
  // Refuses dates such as 0000:00:00 that would roll over into another one.
  if (
    year < 1900 ||
    new Date(clock).toISOString().slice(0, 19) !==
      `${date[1]}-${date[2]}-${date[3]}T${date[4]}:${date[5]}:${date[6]}`
  )
    return null;
  const fraction = /^\d+/.exec(text(exif.get(0x9291)))?.[0];
  const zone = /^([+-])(\d\d):(\d\d)$/.exec(text(exif.get(0x9011)));
  return {
    clock: clock + (fraction ? Number(`0.${fraction}`) * 1000 : 0),
    ...(zone
      ? {
          offset:
            (zone[1] === "-" ? -1 : 1) *
            (Number(zone[2]) * 60 + Number(zone[3])),
        }
      : {}),
  };
}
