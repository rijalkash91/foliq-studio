/** What a photograph says about its own colors. */
export type PhotoColor = {
  model: "rgb" | "gray" | "cmyk" | "unknown";
  /** The name of the embedded profile; empty when it has none. */
  profile: string;
  /** Set when the colors cannot be trusted, whatever else was found. */
  problem?: "damaged" | "untagged-wide";
};

/** The file goes on after what was given, and the answer lies further on. */
export class Incomplete extends Error {}

const ascii = (view: DataView, at: number, size: number) => {
  let text = "";
  for (let i = 0; i < size; i++)
    text += String.fromCharCode(view.getUint8(at + i));
  return text;
};

/**
 * Reads the color model and the profile of a JPEG, PNG or WebP without
 * decoding it. `whole` tells that the data is not just the start of a file.
 */
export function readColor(data: ArrayBuffer, whole = true): PhotoColor {
  const view = new DataView(data);
  try {
    if (view.getUint16(0) === 0xffd8) return jpeg(view);
    if (view.getUint32(0) === 0x89504e47) return png(view);
    if (ascii(view, 0, 4) === "RIFF" && ascii(view, 8, 4) === "WEBP")
      return webp(view);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    if (!whole) throw new Incomplete();
    return { model: "unknown", profile: "", problem: "damaged" };
  }
  return { model: "unknown", profile: "", problem: "damaged" };
}

function jpeg(view: DataView): PhotoColor {
  const parts = new Map<number, Uint8Array>();
  let expected = 0,
    components = 0,
    wide = false,
    at = 2;
  while (true) {
    const marker = view.getUint16(at);
    if (marker >> 8 !== 0xff) throw new RangeError();
    if (marker === 0xffff) {
      at++;
      continue;
    }
    if (marker === 0xffda) break;
    const size = view.getUint16(at + 2);
    // The whole segment must be there, or a cut off profile looks like none.
    view.getUint8(at + 1 + size);
    if (
      marker === 0xffe2 &&
      size > 16 &&
      ascii(view, at + 4, 11) === "ICC_PROFILE"
    ) {
      expected = view.getUint8(at + 17);
      parts.set(
        view.getUint8(at + 16),
        new Uint8Array(view.buffer, at + 18, size - 16),
      );
    }
    if (marker === 0xffe1 && size > 14 && view.getUint32(at + 4) === 0x45786966)
      wide = isAdobeRgb(new DataView(view.buffer, at + 10, size - 8));
    // Every kind of frame header, but not the tables between their numbers.
    if (
      marker >= 0xffc0 &&
      marker <= 0xffcf &&
      ![0xffc4, 0xffc8, 0xffcc].includes(marker)
    )
      components = view.getUint8(at + 9);
    at += 2 + size;
  }
  const model =
    components === 4
      ? "cmyk"
      : components === 1
        ? "gray"
        : components === 3
          ? "rgb"
          : "unknown";
  if (!parts.size)
    return {
      model,
      profile: "",
      ...(wide && { problem: "untagged-wide" as const }),
    };
  const profile = new Uint8Array(
    [...parts.values()].reduce((n, part) => n + part.length, 0),
  );
  let end = 0;
  for (let i = 1; i <= expected; i++) {
    const part = parts.get(i);
    if (!part) return { model, profile: "", problem: "damaged" };
    profile.set(part, end);
    end += part.length;
  }
  return named(model, profile);
}

function named(model: PhotoColor["model"], data: Uint8Array): PhotoColor {
  try {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const space = ascii(view, 16, 4);
    if (ascii(view, 36, 4) !== "acsp" || view.getUint32(0) > data.length)
      throw new RangeError();
    const fits =
      space === "RGB "
        ? model === "rgb"
        : space === "GRAY"
          ? model === "gray"
          : model === "cmyk";
    return {
      model: space === "CMYK" ? "cmyk" : model,
      profile: describe(view) || "Unnamed profile",
      ...(!fits && { problem: "damaged" as const }),
    };
  } catch {
    return { model, profile: "", problem: "damaged" };
  }
}

/** The `desc` tag, in either of the two ways profiles store it. */
function describe(view: DataView): string {
  const count = view.getUint32(128);
  for (let i = 0; i < Math.min(count, 100); i++) {
    const entry = 132 + i * 12;
    if (ascii(view, entry, 4) !== "desc") continue;
    const at = view.getUint32(entry + 4);
    if (ascii(view, at, 4) === "desc")
      return ascii(view, at + 12, Math.min(view.getUint32(at + 8), 100))
        .split("\0")[0]
        .trim();
    if (ascii(view, at, 4) === "mluc") {
      const size = Math.min(view.getUint32(at + 20), 200),
        start = at + view.getUint32(at + 24);
      let text = "";
      for (let j = 0; j + 1 < size; j += 2)
        text += String.fromCharCode(view.getUint16(start + j));
      return text.split("\0")[0].trim();
    }
  }
  return "";
}

/** Cameras set to Adobe RGB say so with “R03” instead of a profile. */
function isAdobeRgb(tiff: DataView): boolean {
  try {
    const little = tiff.getUint16(0) === 0x4949;
    const find = (at: number, tag: number) => {
      const count = tiff.getUint16(at, little);
      for (let i = 0; i < count; i++) {
        const entry = at + 2 + i * 12;
        if (tiff.getUint16(entry, little) === tag) return entry;
      }
      return 0;
    };
    const exif = find(tiff.getUint32(4, little), 0x8769);
    if (!exif) return false;
    const interop = find(tiff.getUint32(exif + 8, little), 0xa005);
    if (!interop) return false;
    const index = find(tiff.getUint32(interop + 8, little), 1);
    return !!index && ascii(tiff, index + 8, 3) === "R03";
  } catch {
    return false;
  }
}

function png(view: DataView): PhotoColor {
  const type = view.getUint8(25);
  const model = type === 0 || type === 4 ? "gray" : "rgb";
  for (let at = 8; ;) {
    const size = view.getUint32(at),
      name = ascii(view, at + 4, 4);
    if (name === "sRGB") return { model, profile: "sRGB" };
    if (name === "iCCP") {
      view.getUint8(at + 8 + size - 1);
      return {
        model,
        profile:
          ascii(view, at + 8, Math.min(79, size)).split("\0")[0] ||
          "Unnamed profile",
      };
    }
    if (name === "IDAT" || name === "IEND") return { model, profile: "" };
    at += 12 + size;
  }
}

function webp(view: DataView): PhotoColor {
  // Only the extended form can hold a profile, and it says whether it does.
  if (ascii(view, 12, 4) !== "VP8X" || !(view.getUint8(20) & 0x20))
    return { model: "rgb", profile: "" };
  if (ascii(view, 30, 4) !== "ICCP")
    return { model: "rgb", profile: "", problem: "damaged" };
  const size = view.getUint32(34, true);
  view.getUint8(38 + size - 1);
  return named("rgb", new Uint8Array(view.buffer, 38, size));
}
