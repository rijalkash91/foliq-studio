import { clamp } from "./model.ts";
import type { Asset, Frame, Project, Rect, Spread } from "./model.ts";

/** Which sides of a frame are dragged: -1 left or top, 1 right or bottom. */
export type Edges = { x: -1 | 0 | 1; y: -1 | 0 | 1 };
/** Where the frame lines up with something, as shares of the paper. */
export type Lines = { x?: number; y?: number };
/** How near a line pulls, as shares of the paper. */
export type Pull = { x: number; y: number };

type Paper = Pick<Project, "fold" | "safeZone" | "pageWidth" | "pageHeight">;

const least = { width: 0.05, height: 0.08 };
const near = 1e-6;

/** The part of the paper a frame can use: its page, or the whole spread. */
function room(rect: Rect, side: Spread["side"], paper: Paper) {
  if (side === "opening") return [0.5, 1];
  if (side === "closing") return [0, 0.5];
  const across = rect.x < 0.5 - near && rect.x + rect.width > 0.5 + near;
  if (paper.fold === "across" || rect.width > 0.5 + near) return [0, 1];
  // A photo may not cross the fold, so it stays on the page it is mostly on.
  return (across ? rect.x + rect.width / 2 : rect.x + near) < 0.5
    ? [0, 0.5]
    : [0.5, 1];
}

/** Edges and middles of the pages and of the other photos. */
function linesOf(others: Rect[], [from, to]: number[], paper: Paper) {
  const safeX = paper.safeZone / (paper.pageWidth * 2),
    safeY = paper.safeZone / paper.pageHeight;
  return {
    x: [
      ...[0, safeX, 0.25, 0.5, 0.75, 1 - safeX, 1],
      ...others.flatMap((r) => [r.x, r.x + r.width / 2, r.x + r.width]),
    ].filter((x) => x >= from - near && x <= to + near),
    y: [
      ...[0, safeY, 0.5, 1 - safeY, 1],
      ...others.flatMap((r) => [r.y, r.y + r.height / 2, r.y + r.height]),
    ],
  };
}

/** The shortest way from one of these places to a line within reach. */
function nearest(places: number[], lines: number[], reach: number) {
  let best: { by: number; line: number } | undefined;
  for (const place of places)
    for (const line of lines) {
      const by = line - place;
      if (Math.abs(by) <= reach && (!best || Math.abs(by) < Math.abs(best.by)))
        best = { by, line };
    }
  return best;
}

/** Moves a frame freely; it stays on the paper and lines up with others. */
export function moveRect(
  rect: Rect,
  by: { x: number; y: number },
  others: Rect[],
  side: Spread["side"],
  paper: Paper,
  pull: Pull = { x: 0, y: 0 },
): { rect: Rect; lines: Lines } {
  const { width, height } = rect;
  const free = { x: rect.x + by.x, y: rect.y + by.y, width, height };
  const [from, to] = room(free, side, paper);
  const keep = (x: number, y: number): Rect => ({
    x: clamp(x, from, Math.max(from, to - width)),
    y: clamp(y, 0, Math.max(0, 1 - height)),
    width,
    height,
  });
  const at = keep(free.x, free.y);
  if (!pull.x && !pull.y) return { rect: at, lines: {} };
  const lines = linesOf(others, [from, to], paper);
  const x = nearest([at.x, at.x + width / 2, at.x + width], lines.x, pull.x),
    y = nearest([at.y, at.y + height / 2, at.y + height], lines.y, pull.y);
  const next = keep(at.x + (x?.by ?? 0), at.y + (y?.by ?? 0));
  return {
    rect: next,
    // Not where the end of the paper held it back.
    lines: {
      ...(x && Math.abs(next.x - at.x - x.by) < near && { x: x.line }),
      ...(y && Math.abs(next.y - at.y - y.by) < near && { y: y.line }),
    },
  };
}

/** Moves one side or a corner of a frame; the other sides stay. */
export function resizeRect(
  rect: Rect,
  edges: Edges,
  by: { x: number; y: number },
  others: Rect[],
  side: Spread["side"],
  paper: Paper,
  pull: Pull = { x: 0, y: 0 },
  /** From a corner: keep the shape. */
  shape = false,
): { rect: Rect; lines: Lines } {
  const [from, to] = room(rect, side, paper);
  const all = linesOf(others, [from, to], paper);
  const found: Lines = {};
  /** The new place of the dragged side, or none when it stays. */
  const edge = (
    axis: "x" | "y",
    start: number,
    size: number,
    [min, max]: number[],
    smallest: number,
  ) => {
    const way = edges[axis];
    if (!way) return { start, size };
    const still = way < 0 ? start + size : start;
    // A photo that is smaller already may stay so.
    const small = Math.min(smallest, size);
    const reach = (at: number) =>
      way < 0
        ? clamp(at, min, still - small)
        : clamp(at, still + small, Math.max(max, still + small));
    const at = reach((way < 0 ? start : start + size) + by[axis]);
    const line = shape ? undefined : nearest([at], all[axis], pull[axis]);
    const next = line ? reach(line.line) : at;
    if (line && Math.abs(next - line.line) < near) found[axis] = line.line;
    return { start: Math.min(next, still), size: Math.abs(next - still) };
  };
  const x = edge("x", rect.x, rect.width, [from, to], least.width),
    y = edge("y", rect.y, rect.height, [0, 1], least.height);
  if (!shape || !edges.x || !edges.y)
    return {
      rect: { x: x.start, y: y.start, width: x.size, height: y.size },
      lines: found,
    };
  // The side that was dragged furthest decides, as far as the paper allows.
  const wide = x.size / rect.width,
    high = y.size / rect.height;
  const roomX = edges.x < 0 ? rect.x + rect.width - from : to - rect.x,
    roomY = edges.y < 0 ? rect.y + rect.height : 1 - rect.y;
  const scale = Math.min(
    Math.abs(wide - 1) > Math.abs(high - 1) ? wide : high,
    roomX / rect.width,
    roomY / rect.height,
  );
  const width = rect.width * scale,
    height = rect.height * scale;
  return {
    rect: {
      x: edges.x < 0 ? rect.x + rect.width - width : rect.x,
      y: edges.y < 0 ? rect.y + rect.height - height : rect.y,
      width,
      height,
    },
    lines: {},
  };
}

export const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.width - near &&
  b.x < a.x + a.width - near &&
  a.y < b.y + b.height - near &&
  b.y < a.y + a.height - near;

/**
 * Whether a photo that is dragged there comes to the front: when it goes over
 * one that it did not cover before. Otherwise the order stays as it was chosen.
 */
export const comesForward = (frames: Frame[], from: Frame, to: Rect) =>
  frames.some((f) => f.id !== from.id && overlaps(f, to) && !overlaps(f, from));

/**
 * One step forward or backward: past the next photo that it overlaps. Later
 * frames lie on top, on the screen and in the export. Nothing when there is none.
 */
export function restack(
  frames: Frame[],
  id: string,
  way: 1 | -1,
): Frame[] | undefined {
  const at = frames.findIndex((f) => f.id === id);
  if (at < 0) return;
  let to = at + way;
  while (frames[to] && !overlaps(frames[to], frames[at])) to += way;
  if (!frames[to]) return;
  const next = [...frames];
  next.splice(to, 0, ...next.splice(at, 1));
  return next;
}

/** A place with the photo's own shape where it covers the others least. */
export function freePlace(
  spread: Pick<Spread, "side" | "frames">,
  asset: Pick<Asset, "width" | "height">,
  paper: Pick<Project, "pageWidth" | "pageHeight">,
): Rect {
  const scale = Math.min(
    (0.45 * paper.pageWidth) / asset.width,
    (0.45 * paper.pageHeight) / asset.height,
  );
  const width = (asset.width * scale) / (paper.pageWidth * 2),
    height = (asset.height * scale) / paper.pageHeight;
  const pages = { spread: [0, 0.5], opening: [0.5], closing: [0] }[spread.side];
  const steps = 12,
    margin = 0.02;
  let best: { rect: Rect; covered: number } | undefined;
  for (const page of pages)
    for (let row = 0; row <= steps; row++)
      for (let column = 0; column <= steps; column++) {
        const rect = {
          x: page + margin + (column / steps) * (0.5 - 2 * margin - width),
          y: margin + (row / steps) * (1 - 2 * margin - height),
          width,
          height,
        };
        const covered = spread.frames.reduce((sum, f) => {
          const w =
              Math.min(f.x + f.width, rect.x + width) - Math.max(f.x, rect.x),
            h =
              Math.min(f.y + f.height, rect.y + height) - Math.max(f.y, rect.y);
          return sum + Math.max(0, w) * Math.max(0, h);
        }, 0);
        if (!best || covered < best.covered - near) best = { rect, covered };
      }
  return best!.rect;
}
