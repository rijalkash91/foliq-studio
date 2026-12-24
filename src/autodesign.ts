import { fitCrop, layoutRects, makeSpread, uid } from "./model.ts";
import type { Asset, Project, Spread } from "./model.ts";

/** The most spreads a project file may contain; see `validateProject`. */
export const maxSpreads = 1000;
const perSpread = 3;
/** As many as one page of a full spread holds, on opening and closing pages. */
const perSinglePage = 2;

export type AutoDesign = {
  spreads: Spread[];
  /** The changed spreads, in album order. */
  filled: string[];
  added: string[];
};

function fill(spread: Spread, assets: Asset[], project: Project): Spread {
  const rects = layoutRects(
    assets.length,
    spread.layout,
    project.fold,
    spread.side,
  );
  return {
    ...spread,
    frames: assets.map((asset, i) => ({
      ...rects[i],
      id: uid(),
      assetId: asset.id,
      crop: fitCrop(asset, rects[i], project),
    })),
  };
}

/**
 * Places every photo once: first on the empty spreads, then on new spreads in
 * front of the closing page. Locked spreads and spreads with photos are kept as
 * they are, so locking an empty spread keeps it blank. The photos follow the
 * album order of the spreads they land on. Null when the album would be too long.
 */
export function planAutoDesign(
  project: Project,
  assets: Asset[],
): AutoDesign | null {
  let left = assets.length;
  const counts = new Map<string, number>();
  for (const spread of project.spreads) {
    if (!left) break;
    if (spread.locked || spread.frames.length) continue;
    const count = Math.min(
      left,
      spread.side === "spread" ? perSpread : perSinglePage,
    );
    counts.set(spread.id, count);
    left -= count;
  }
  const filled = [...counts.keys()];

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

  let end = project.spreads.length;
  while (end > 0 && project.spreads[end - 1].side === "closing") end--;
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
    filled,
    added: fresh.map((spread) => spread.id),
  };
}
