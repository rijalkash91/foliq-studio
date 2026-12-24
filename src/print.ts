import type { Asset, Finding, Project, Spread } from "./model.ts";
import type { PhotoColor } from "./color.ts";
import { finishJpeg, srgbProfile } from "./jpeg.ts";
import { readImage } from "./storage.ts";

export const printPpi = { least: 150, usual: 300, most: 600 };
/** Four bytes each: a page above this needs more than 400 MB on its own. */
const mostPixels = 100_000_000;
const longestSide = 16_000;

/** The size of a page or spread in whole pixels. */
export function printSize(
  project: Pick<Project, "pageWidth" | "pageHeight">,
  side: Spread["side"],
  ppi: number,
) {
  // From one page, so that the fold always lies between two pixels.
  const page = Math.round(project.pageWidth * ppi);
  return {
    page,
    width: side === "spread" ? page * 2 : page,
    height: Math.round(project.pageHeight * ppi),
  };
}

/** What only matters for print; the rest is in Preflight. */
export function printFindings(
  project: Project,
  spreads: Spread[],
  colors: Record<string, PhotoColor>,
  ppi: number,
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
    const { width, height } = printSize(project, spread.side, ppi);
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
      findings.push(
        ...colorFindings(asset, colors[asset.version], {
          spreadId: spread.id,
          frameId: frame.id,
        }),
      );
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
): Promise<{ data: Uint8Array<ArrayBuffer>; width: number; height: number }> {
  const { page, width, height } = printSize(project, spread.side, ppi);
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
    const offset = spread.side === "opening" ? page : 0;
    // Whole pixels, so that edges are sharp and nothing shines through.
    const across = (x: number) => Math.round(x * page * 2) - offset,
      down = (y: number) => Math.round(y * height);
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
      const { crop } = frame,
        left = across(frame.x),
        top = down(frame.y);
      ctx.drawImage(
        image,
        crop.x * asset.width,
        crop.y * asset.height,
        crop.width * asset.width,
        crop.height * asset.height,
        left,
        top,
        across(frame.x + frame.width) - left,
        down(frame.y + frame.height) - top,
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
