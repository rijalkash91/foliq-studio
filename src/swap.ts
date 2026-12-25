import { pinFrame, placeFrame } from "./model.ts";
import type { Frame, Project, Spread } from "./model.ts";

export type Direction = "left" | "right" | "up" | "down";

/** The photo in the place of another one, where it is pinned. */
function takePlace(
  frame: Frame,
  to: Frame,
  project: Project,
): { frame: Frame; reshaped: boolean } {
  const asset = project.assets.find((item) => item.id === frame.assetId);
  const { x, y, width, height } = to;
  const placed = asset
    ? placeFrame(frame, to, asset, project)
    : { frame: { ...frame, x, y, width, height }, reshaped: false };
  return { ...placed, frame: pinFrame(placed.frame, true) };
}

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
  const one = takePlace(spread.frames[j], spread.frames[i], project),
    two = takePlace(spread.frames[i], spread.frames[j], project);
  const frames = [...spread.frames];
  frames[i] = one.frame;
  frames[j] = two.frame;
  return {
    spread: { ...spread, frames },
    reshaped: +one.reshaped + +two.reshaped,
  };
}

/** The same for photos of two spreads, unless one of them is locked. */
export function swapAcross(
  project: Project,
  a: string,
  b: string,
): { spreads: Spread[]; reshaped: number } | undefined {
  const holds = (id: string) =>
    project.spreads.find((s) => s.frames.some((f) => f.id === id));
  const from = holds(a),
    to = holds(b);
  if (!from || !to || from === to || from.locked || to.locked) return;
  const one = from.frames.find((f) => f.id === a)!,
    two = to.frames.find((f) => f.id === b)!;
  const there = takePlace(one, two, project),
    here = takePlace(two, one, project);
  const put = (s: Spread, old: Frame, next: Frame) => ({
    ...s,
    frames: s.frames.map((f) => (f === old ? next : f)),
  });
  return {
    spreads: project.spreads.map((s) =>
      s === from
        ? put(s, one, here.frame)
        : s === to
          ? put(s, two, there.frame)
          : s,
    ),
    reshaped: +there.reshaped + +here.reshaped,
  };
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
