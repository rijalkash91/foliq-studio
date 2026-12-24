import { pinFrame, placeFrame } from "./model.ts";
import type { Frame, Project, Spread } from "./model.ts";

export type Direction = "left" | "right" | "up" | "down";

/**
 * Two photos of a spread change places. The places stay as they are; each photo
 * keeps its frame ID and takes its zoom and focus along, and is pinned there. Returns nothing when
 * there is nothing to swap.
 */
export function swapPhotos(
  spread: Spread,
  project: Project,
  a: string,
  b: string,
): { spread: Spread; reshaped: number } | undefined {
  const i = spread.frames.findIndex((f) => f.id === a),
    j = spread.frames.findIndex((f) => f.id === b);
  if (i < 0 || j < 0 || i === j) return;
  let reshaped = 0;
  const move = (frame: Frame, to: Frame): Frame => {
    const asset = project.assets.find((item) => item.id === frame.assetId);
    const { x, y, width, height } = to;
    if (!asset) return pinFrame({ ...frame, x, y, width, height }, true);
    const placed = placeFrame(frame, to, asset, project);
    if (placed.reshaped) reshaped++;
    return pinFrame(placed.frame, true);
  };
  const frames = [...spread.frames];
  frames[i] = move(spread.frames[j], spread.frames[i]);
  frames[j] = move(spread.frames[i], spread.frames[j]);
  return { spread: { ...spread, frames }, reshaped };
}

/** The nearest photo on that side, as seen on the paper. */
export function photoBeside(
  frames: Frame[],
  id: string,
  direction: Direction,
  project: Pick<Project, "pageWidth" | "pageHeight">,
): string | undefined {
  const from = frames.find((f) => f.id === id);
  if (!from) return;
  const sideways = direction === "left" || direction === "right";
  const sign = direction === "right" || direction === "down" ? 1 : -1;
  const near = 0.01;
  let best: { id: string; score: number } | undefined;
  for (const f of frames) {
    if (f.id === id) continue;
    const dx =
      (f.x + f.width / 2 - from.x - from.width / 2) * project.pageWidth * 2;
    const dy =
      (f.y + f.height / 2 - from.y - from.height / 2) * project.pageHeight;
    const along = sign * (sideways ? dx : dy),
      across = Math.abs(sideways ? dy : dx);
    const facing = sideways
      ? f.y < from.y + from.height - near && f.y + f.height > from.y + near
      : f.x < from.x + from.width - near && f.x + f.width > from.x + near;
    if (along <= project.pageHeight * near || (!facing && across > along))
      continue;
    const score = along + 2 * across;
    if (!best || score < best.score) best = { id: f.id, score };
  }
  return best?.id;
}
