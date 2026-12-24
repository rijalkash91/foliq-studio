import { makeSpread, relayout, uid } from "./model.ts";
import type { Asset, Project, Spread } from "./model.ts";

/** The most spreads a project file may contain; see `validateProject`. */
export const maxSpreads = 1000;
const perSpread = 3;
/** On opening and closing pages, chosen by the owner. */
const perSinglePage = 1;

export type AutoDesign = {
  spreads: Spread[];
  /** The last spread, when it had room for more photos. */
  continued?: string;
  filled: string[];
  added: string[];
};

/** Adds the photos after the ones already there, which keep zoom and focus. */
function fill(spread: Spread, assets: Asset[], project: Project): Spread {
  const whole = { x: 0, y: 0, width: 1, height: 1 };
  return relayout(
    {
      ...spread,
      frames: [
        ...spread.frames,
        ...assets.map((asset) => ({
          ...whole,
          id: uid(),
          assetId: asset.id,
          crop: whole,
        })),
      ],
    },
    project,
    spread.layout,
  );
}

/**
 * The spread the album stopped at, when it has room left. Not when one of the
 * photos is on it already: it would then be there twice.
 */
function unfinished(spreads: Spread[], assets: Asset[]) {
  const last = spreads.findLast((s) => s.frames.length);
  if (!last || last.locked || last.side !== "spread") return;
  if (last.frames.length >= perSpread) return;
  const placed = new Set(last.frames.map((f) => f.assetId));
  if (assets.some((a) => placed.has(a.id))) return;
  return last.id;
}

/**
 * Places every photo once: first on the last spread if it is not full and on the
 * empty spreads, then on new spreads in front of the closing page. All other
 * spreads are kept as they are. Locking a spread keeps it blank or unfinished.
 * The photos follow the album order of the spreads they land on. Null when the
 * album would be too long.
 */
export function planAutoDesign(
  project: Project,
  assets: Asset[],
): AutoDesign | null {
  let end = project.spreads.length;
  while (end > 0 && project.spreads[end - 1].side === "closing") end--;
  const continued = unfinished(project.spreads.slice(0, end), assets);

  let left = assets.length;
  const counts = new Map<string, number>();
  for (const spread of project.spreads) {
    if (!left) break;
    if (spread.locked) continue;
    if (spread.frames.length && spread.id !== continued) continue;
    const room = spread.side === "spread" ? perSpread : perSinglePage;
    const count = Math.min(left, room - spread.frames.length);
    counts.set(spread.id, count);
    left -= count;
  }
  const filled = [...counts.keys()].filter((id) => id !== continued);

  const fresh: Spread[] = [];
  while (left > 0) {
    const spread = makeSpread(
      [],
      project,
      `A moment to keep ${project.spreads.length + fresh.length + 1}`,
    );
    const count = Math.min(left, perSpread);
    counts.set(spread.id, count);
    fresh.push(spread);
    left -= count;
  }
  if (fresh.length && project.spreads.length + fresh.length > maxSpreads)
    return null;

  let next = 0;
  return {
    spreads: [
      ...project.spreads.slice(0, end),
      ...fresh,
      ...project.spreads.slice(end),
    ].map((spread) => {
      const count = counts.get(spread.id);
      if (!count) return spread;
      const photos = assets.slice(next, next + count);
      next += count;
      return fill(spread, photos, project);
    }),
    ...(continued && counts.has(continued) ? { continued } : {}),
    filled,
    added: fresh.map((spread) => spread.id),
  };
}
