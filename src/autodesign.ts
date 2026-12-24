import { makeSpread, pinFrame, relayout, uid } from "./model.ts";
import type { Asset, Project, Spread } from "./model.ts";
import { rankLayouts } from "./smartlayout.ts";
import type { Arrangement } from "./smartlayout.ts";
import { readingOrder } from "./sort.ts";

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
  /**
   * Each designed spread with its photos still in album order. Going through
   * the layouts afterwards starts from these, so the design is the first one.
   */
  bases: Map<Spread, Spread>;
};

/**
 * Adds the photos after the ones already there, which keep zoom and focus. All
 * are in reading order, in the first layout.
 */
function fill(spread: Spread, assets: Asset[], project: Project): Spread {
  const whole = { x: 0, y: 0, width: 1, height: 1 };
  return relayout(
    {
      ...spread,
      frames: [
        ...readingOrder(spread.frames).map((i) => spread.frames[i]),
        ...assets.map((asset) => ({
          ...whole,
          id: uid(),
          assetId: asset.id,
          crop: whole,
        })),
      ],
    },
    project,
    0,
  );
}

/**
 * The spread the album stopped at, when it has room left. Not when one of the
 * photos is on it already: it would then be there twice. Nor when it was
 * arranged by hand.
 */
function unfinished(spreads: Spread[], assets: Asset[]) {
  const last = spreads.findLast((s) => s.frames.length);
  if (!last || last.locked || last.custom || last.side !== "spread") return;
  if (last.frames.length >= perSpread) return;
  const placed = new Set(last.frames.map((f) => f.assetId));
  if (assets.some((a) => placed.has(a.id))) return;
  return last.id;
}

/**
 * Places every photo once: first on the last spread if it is not full and on the
 * empty spreads, then on new spreads in front of the closing page. All other
 * spreads are kept as they are. Locking a spread keeps it blank or unfinished.
 * The photos follow the album order of the spreads they land on. Each of these
 * gets the layout that suits its photos best; with "fit" they may change places
 * within their spread. Null when the album would be too long.
 */
export function planAutoDesign(
  project: Project,
  assets: Asset[],
  mode: Arrangement,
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
  const bases = new Map<Spread, Spread>();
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
      const base = fill(spread, photos, project);
      const best = rankLayouts(base, project, mode)[0]?.spread ?? base;
      bases.set(best, base);
      return best;
    }),
    ...(continued && counts.has(continued) ? { continued } : {}),
    filled,
    added: fresh.map((spread) => spread.id),
    bases,
  };
}

export type PageChange = {
  spreads: Spread[];
  /** Spreads whose photos changed, without the page itself and new ones. */
  redesigned: string[];
  added: string[];
  /** Spreads that had photos and have none left. */
  emptied: string[];
  bases: Map<Spread, Spread>;
};

/**
 * Makes a full spread an opening or closing page with one photo and moves its
 * other photos on. From an opening page they go to the next spreads, which are
 * filled again in album order, three to a spread. A closing page keeps the last
 * photo; the others go to the spread in front of it if that has room, or to new
 * ones. Spreads that keep the same photos, locked or arranged by hand and other single pages
 * are not touched. Null when the album would be too long.
 */
export function planPageChange(
  project: Project,
  id: string,
  side: "opening" | "closing",
  mode: Arrangement,
): PageChange | null {
  const index = project.spreads.findIndex((s) => s.id === id);
  const opening = side === "opening";
  const open = (s: Spread) => !s.locked && !s.custom && s.side === "spread";
  const slots = opening
    ? project.spreads.slice(index + 1).filter(open)
    : project.spreads
        .slice(Math.max(index - 1, 0), index)
        .filter((s) => open(s) && s.frames.length < perSpread);
  const photos = (s: Spread) => readingOrder(s.frames).map((i) => s.frames[i]);
  const page = photos(project.spreads[index]);
  const kept = opening ? page.slice(0, perSinglePage) : page.slice(-1);
  const rest = page.filter((f) => !kept.includes(f));
  const moving = opening
    ? [...rest, ...slots.flatMap(photos)]
    : [...slots.flatMap(photos), ...rest];

  const fresh: Spread[] = [];
  while ((slots.length + fresh.length) * perSpread < moving.length)
    fresh.push(
      makeSpread(
        [],
        project,
        `A moment to keep ${project.spreads.length + fresh.length + 1}`,
      ),
    );
  if (fresh.length && project.spreads.length + fresh.length > maxSpreads)
    return null;

  const bases = new Map<Spread, Spread>();
  const design = (spread: Spread, frames: Spread["frames"]) => {
    const free = frames.map((f) => pinFrame(f, false));
    const base = relayout({ ...spread, frames: free }, project, 0);
    const best = rankLayouts(base, project, mode)[0]?.spread ?? base;
    bases.set(best, base);
    return best;
  };
  const changed = new Map<string, Spread>([
    [id, design({ ...project.spreads[index], side }, kept)],
  ]);
  const redesigned: string[] = [],
    emptied: string[] = [];
  [...slots, ...fresh].forEach((spread, i) => {
    const frames = moving.slice(i * perSpread, (i + 1) * perSpread);
    const before = photos(spread);
    if (
      frames.length === before.length &&
      frames.every((f, n) => f === before[n])
    )
      return;
    changed.set(spread.id, design(spread, frames));
    if (!frames.length) emptied.push(spread.id);
    else if (!fresh.includes(spread)) redesigned.push(spread.id);
  });

  // New spreads go in front of the closing page.
  let end = project.spreads.length;
  while (
    end > 0 &&
    (project.spreads[end - 1].side === "closing" ||
      (!opening && end - 1 === index))
  )
    end--;
  return {
    spreads: [
      ...project.spreads.slice(0, end),
      ...fresh,
      ...project.spreads.slice(end),
    ].map((spread) => changed.get(spread.id) ?? spread),
    redesigned,
    added: fresh.map((s) => s.id),
    emptied,
    bases,
  };
}
