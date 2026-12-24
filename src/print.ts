import type { Asset, Finding, Frame, Project, Spread } from "./model.ts";
import type { PhotoColor } from "./color.ts";
import { finishJpeg, srgbProfile } from "./jpeg.ts";
import { readImage } from "./storage.ts";

export const printPpi = { least: 150, usual: 300, most: 600 };
/** Four bytes each: a page above this needs more than 400 MB on its own. */
const mostPixels = 100_000_000;
const longestSide = 16_000;

/** The size of a page or spread in whole pixels. */
export function printSize(
  project: Pick<Project, "pageWidth" | "pageHeight" | "bleed">,
  side: Spread["side"],
  ppi: number,
  withBleed: boolean,
) {
  // From one page, so that the fold always lies between two pixels.
  const page = Math.round(project.pageWidth * ppi),
    trimHeight = Math.round(project.pageHeight * ppi),
    bleed = withBleed ? Math.round(project.bleed * ppi) : 0,
    trimWidth = side === "spread" ? page * 2 : page;
  return {
    page,
    trimWidth,
    trimHeight,
    bleed,
    width: trimWidth + 2 * bleed,
    height: trimHeight + 2 * bleed,
  };
}

/** One piece of a frame along one direction, on the paper and in the photo. */
export type Piece = {
  at: number;
  size: number;
  from: number;
  length: number;
  stretched?: true;
};

/**
 * Where a frame is drawn along one direction. At the edge of the paper it goes
 * on into the bleed: with more of the photo where the crop left some over, and
 * otherwise with its outermost pixels pulled out.
 */
export function pieces(
  start: number,
  end: number,
  paper: number,
  bleed: number,
  crop: { from: number; length: number },
  photo: number,
): Piece[] {
  const main: Piece = { at: start, size: end - start, ...crop };
  if (!bleed) return [main];
  const need = (bleed * crop.length) / (end - start);
  const before: Piece[] = [],
    after: Piece[] = [];
  // Half a pixel of the photo is never seen, but rounding may leave it over.
  if (start <= 0) {
    if (crop.from >= need - 0.5) {
      const more = Math.min(need, crop.from);
      main.at -= bleed;
      main.size += bleed;
      main.from -= more;
      main.length += more;
    } else
      before.push({
        at: start - bleed,
        size: bleed,
        from: crop.from,
        length: 1,
        stretched: true,
      });
  }
  if (end >= paper) {
    const left = photo - crop.from - crop.length;
    if (left >= need - 0.5) {
      main.size += bleed;
      main.length += Math.max(0, Math.min(need, left));
    } else
      after.push({
        at: end,
        size: bleed,
        from: crop.from + crop.length - 1,
        length: 1,
        stretched: true,
      });
  }
  return [...before, main, ...after];
}

function framePieces(
  project: Project,
  spread: Spread,
  frame: Frame,
  photo: { width: number; height: number },
  ppi: number,
  withBleed: boolean,
) {
  const { page, trimWidth, trimHeight, bleed } = printSize(
    project,
    spread.side,
    ppi,
    withBleed,
  );
  const offset = spread.side === "opening" ? page : 0;
  // Whole pixels, so that edges are sharp and nothing shines through.
  const edge = (share: number, size: number) => Math.round(share * size);
  const c = frame.crop;
  return {
    across: pieces(
      edge(frame.x, page * 2) - offset,
      edge(frame.x + frame.width, page * 2) - offset,
      trimWidth,
      bleed,
      { from: c.x * photo.width, length: c.width * photo.width },
      photo.width,
    ),
    down: pieces(
      edge(frame.y, trimHeight),
      edge(frame.y + frame.height, trimHeight),
      trimHeight,
      bleed,
      { from: c.y * photo.height, length: c.height * photo.height },
      photo.height,
    ),
  };
}

/** What only matters for print; the rest is in Preflight. */
export function printFindings(
  project: Project,
  spreads: Spread[],
  colors: Record<string, PhotoColor>,
  ppi: number,
  withBleed: boolean,
): Finding[] {
  const findings: Finding[] = [];
  const { least, most } = printPpi;
  if (!Number.isInteger(ppi) || ppi < least || ppi > most)
    return [
      {
        id: "resolution",
        level: "error",
        title: "Resolution not supported",
        detail: `Use a whole number from ${least} to ${most} PPI.`,
      },
    ];
  for (const spread of spreads) {
    const { width, height } = printSize(project, spread.side, ppi, withBleed);
    if (width * height > mostPixels || Math.max(width, height) > longestSide) {
      findings.push({
        id: "too-large",
        level: "error",
        title: "Page too large",
        detail: `${width} × ${height} pixels is more than Foliq can make. Choose a lower resolution.`,
      });
      break;
    }
  }
  for (const spread of spreads)
    for (const frame of spread.frames) {
      const asset = project.assets.find((a) => a.id === frame.assetId);
      if (!asset) continue;
      const place = { spreadId: spread.id, frameId: frame.id };
      findings.push(...colorFindings(asset, colors[asset.version], place));
      const { across, down } = framePieces(
        project,
        spread,
        frame,
        asset,
        ppi,
        withBleed,
      );
      if ([...across, ...down].some((piece) => piece.stretched))
        findings.push({
          id: `bleed-${frame.id}`,
          level: "warning",
          title: "Bleed without photo",
          detail: `${asset.filename} has nothing left beyond the trim, so its edge is stretched into the bleed. Zoom in a little to give it some.`,
          ...place,
        });
    }
  return findings;
}

/** Nothing is said about a photo whose colors were not read yet. */
export function colorFindings(
  asset: Asset,
  color: PhotoColor | undefined,
  place: { spreadId: string; frameId: string },
): Finding[] {
  const found = (
    level: Finding["level"],
    title: string,
    detail: string,
  ): Finding[] => [
    { id: `color-${place.frameId}`, level, title, detail, ...place },
  ];
  if (!color) return [];
  const name = asset.filename;
  if (color.model === "cmyk")
    return found(
      "error",
      "CMYK photo",
      `${name} is CMYK, which Foliq cannot convert safely. Export it again as RGB.`,
    );
  if (color.problem === "untagged-wide")
    return found(
      "error",
      "Adobe RGB without its profile",
      `${name} was made in Adobe RGB but does not contain the profile. Export it again with the profile embedded.`,
    );
  if (color.problem || color.model === "unknown")
    return found(
      "error",
      "Color profile cannot be read",
      `The colors of ${name} are not described correctly. Export it again with a profile embedded.`,
    );
  if (!color.profile)
    return found(
      "warning",
      "No color profile",
      `${name} does not say which colors it uses. Foliq treats it as sRGB.`,
    );
  return [];
}

/**
 * Draws one page or spread from the originals, without a watermark, as an sRGB
 * JPEG. The browser converts each photo from its own profile, once.
 */
export async function renderPrint(
  project: Project,
  spread: Spread,
  urls: Record<string, string>,
  ppi: number,
  withBleed: boolean,
): Promise<{ data: Uint8Array<ArrayBuffer>; width: number; height: number }> {
  const { width, height, bleed } = printSize(
    project,
    spread.side,
    ppi,
    withBleed,
  );
  const number = project.spreads.indexOf(spread) + 1;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  try {
    const ctx = canvas.getContext("2d", { alpha: false, colorSpace: "srgb" });
    if (!ctx) throw new Error("There is not enough memory for this page.");
    ctx.fillStyle = spread.background;
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.translate(bleed, bleed);
    for (const frame of spread.frames) {
      const asset = project.assets.find((a) => a.id === frame.assetId);
      const url = asset && urls[asset.version];
      if (!url) throw new Error(`An original on spread ${number} is missing.`);
      const image = await readImage(url).catch(() => {
        throw new Error(
          `Nothing was exported. ${asset.filename} on spread ${number} could not be read.`,
        );
      });
      if (
        image.naturalWidth !== asset.width ||
        image.naturalHeight !== asset.height
      )
        throw new Error(
          `Nothing was exported. ${asset.filename} on spread ${number} no longer has the same dimensions. Refresh it in Retouch.`,
        );
      const { across, down } = framePieces(
        project,
        spread,
        frame,
        asset,
        ppi,
        withBleed,
      );
      for (const x of across)
        for (const y of down)
          ctx.drawImage(
            image,
            ...[x.from, y.from, x.length, y.length],
            ...[x.at, y.at, x.size, y.size],
          );
    }
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.95),
    );
    // Too little memory shows as no file at all, or as one of another size.
    if (blob?.type !== "image/jpeg")
      throw new Error(`Spread ${number} could not be made. Nothing was saved.`);
    return {
      data: finishJpeg(
        new Uint8Array(await blob.arrayBuffer()),
        width,
        height,
        ppi,
        srgbProfile(),
      ),
      width,
      height,
    };
  } finally {
    // Gives the memory back at once.
    canvas.width = canvas.height = 1;
  }
}
