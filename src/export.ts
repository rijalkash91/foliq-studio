import { zipSync, strToU8 } from "fflate";
import type { Finding, Project, Spread } from "./model.ts";
import { readImage } from "./storage.ts";
function extendTrimEdges(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  bleed: number,
) {
  const { canvas } = ctx;
  const right = width + bleed;
  const bottom = height + bleed;
  ctx.imageSmoothingEnabled = false;
  // Copy only from the finished trim area so no existing crop can shift.
  ctx.drawImage(canvas, bleed, bleed, width, 1, bleed, 0, width, bleed);
  ctx.drawImage(
    canvas,
    bleed,
    bottom - 1,
    width,
    1,
    bleed,
    bottom,
    width,
    bleed,
  );
  ctx.drawImage(canvas, bleed, bleed, 1, height, 0, bleed, bleed, height);
  ctx.drawImage(
    canvas,
    right - 1,
    bleed,
    1,
    height,
    right,
    bleed,
    bleed,
    height,
  );
  for (const [fromX, toX] of [
    [bleed, 0],
    [right - 1, right],
  ]) {
    for (const [fromY, toY] of [
      [bleed, 0],
      [bottom - 1, bottom],
    ]) {
      ctx.drawImage(canvas, fromX, fromY, 1, 1, toX, toY, bleed, bleed);
    }
  }
}

export async function renderSpread(
  project: Project,
  spread: Spread,
  urls: Record<string, string>,
  ppi = 100,
  includeBleed = false,
): Promise<Blob> {
  const fullWidth = Math.round(project.pageWidth * 2 * ppi),
    height = Math.round(project.pageHeight * ppi);
  const width =
    spread.side === "spread" ? fullWidth : Math.round(fullWidth / 2);
  const bleed = includeBleed ? Math.round(project.bleed * ppi) : 0;
  const outputWidth = width + 2 * bleed;
  const outputHeight = height + 2 * bleed;
  if (outputWidth * outputHeight > 40_000_000)
    throw new Error(
      "This proof is too large. Choose a lower proof resolution.",
    );
  const canvas = document.createElement("canvas");
  canvas.width = outputWidth;
  canvas.height = outputHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("The image renderer is not available.");
  ctx.save();
  ctx.translate(bleed, bleed);
  ctx.beginPath();
  ctx.rect(0, 0, width, height);
  ctx.clip();
  ctx.fillStyle = spread.background;
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  const offset = spread.side === "opening" ? fullWidth / 2 : 0;
  for (const f of spread.frames) {
    const a = project.assets.find((a) => a.id === f.assetId);
    if (!a || !urls[a.version])
      throw new Error("An original is missing. Reimport it before export.");
    const image = await readImage(urls[a.version]).catch(() => {
      throw new Error(
        `Nothing was exported. ${a.filename} on spread ${project.spreads.indexOf(spread) + 1} could not be read.`,
      );
    });
    const c = f.crop;
    // The crop and the resolution were worked out for these dimensions.
    if (image.naturalWidth !== a.width || image.naturalHeight !== a.height)
      throw new Error(
        `Nothing was exported. ${a.filename} on spread ${project.spreads.indexOf(spread) + 1} no longer has the same dimensions. Refresh it in Retouch.`,
      );
    ctx.drawImage(
      image,
      c.x * image.naturalWidth,
      c.y * image.naturalHeight,
      c.width * image.naturalWidth,
      c.height * image.naturalHeight,
      f.x * fullWidth - offset,
      f.y * height,
      f.width * fullWidth,
      f.height * height,
    );
  }
  ctx.restore();
  if (bleed > 0) extendTrimEdges(ctx, width, height, bleed);
  ctx.translate(bleed, bleed);
  ctx.beginPath();
  ctx.rect(0, 0, width, height);
  ctx.clip();
  ctx.font = `${Math.max(10, Math.round(height * 0.012))}px sans-serif`;
  ctx.textAlign = "right";
  ctx.fillStyle = "rgba(255,255,255,.82)";
  ctx.fillRect(width - 210, height - 27, 210, 27);
  ctx.fillStyle = "#345144";
  ctx.fillText(
    `FOLIQ · SCREEN PROOF · R${project.revision}`,
    width - 12,
    height - 10,
  );
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", 0.92),
  );
  canvas.width = 1;
  canvas.height = 1;
  if (!blob) throw new Error("The proof could not be rendered.");
  return blob;
}
export async function albumZip(
  project: Project,
  urls: Record<string, string>,
  ppi: number,
  onProgress: (message: string) => void,
  includeBleed: boolean,
  /** What was found right before the export; without errors. */
  findings: Finding[],
  signal: AbortSignal,
): Promise<Blob> {
  const files: Record<string, Uint8Array> = {};
  const bleedPixelsPerEdge = includeBleed ? Math.round(project.bleed * ppi) : 0;
  for (let i = 0; i < project.spreads.length; i++) {
    signal.throwIfAborted();
    onProgress(`Rendering spread ${i + 1} of ${project.spreads.length}…`);
    files[`${String(i + 1).padStart(3, "0")}-${project.spreads[i].side}.jpg`] =
      new Uint8Array(
        await (
          await renderSpread(
            project,
            project.spreads[i],
            urls,
            ppi,
            includeBleed,
          )
        ).arrayBuffer(),
      );
  }
  files["proof-report.json"] = strToU8(
    JSON.stringify(
      {
        project: project.name,
        revision: project.revision,
        exportedAt: new Date().toISOString(),
        type: "screen-proof",
        ppi,
        bleedIncluded: bleedPixelsPerEdge > 0,
        ...(bleedPixelsPerEdge > 0
          ? {
              bleedInchesPerEdge: project.bleed,
              bleedPixelsPerEdge,
              bleedMethod: "edge-extension",
            }
          : {}),
        iccVerified: false,
        findings,
      },
      null,
      2,
    ),
  );
  return new Blob([zipSync(files, { level: 0 }) as Uint8Array<ArrayBuffer>], {
    type: "application/zip",
  });
}
