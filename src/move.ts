import { freePlace } from "./arrange.ts";
import { laidOut, pinFrame, placeFrame, relayout } from "./model.ts";
import type { Frame, Project, Spread } from "./model.ts";
import { rankLayouts } from "./smartlayout.ts";
import type { Arrangement } from "./smartlayout.ts";
import { readingOrder } from "./sort.ts";

/** Why a spread cannot take a photo of another one. */
export type Refusal = "locked" | "full";

export function refusal(spread: Spread, count = 1): Refusal | undefined {
  if (spread.locked) return "locked";
  if (spread.frames.length + count > 8) return "full";
}

/**
 * The spread with these photos in the layout that suits them best, and what
 * going through the layouts starts from afterwards.
 */
function design(
  spread: Spread,
  frames: Frame[],
  project: Project,
  mode: Arrangement,
): { spread: Spread; base: Spread } {
  const base = { ...laidOut(spread), frames };
  if (!frames.length) return { spread: base, base };
  const best = rankLayouts(base, project, mode)[0]?.spread;
  // Without the photo's data nothing can be ranked.
  return { spread: best ?? relayout(base, project, spread.layout), base };
}

/**
 * Takes one placed photo off; the others fill its place with a new layout. On a
 * spread that was arranged by hand they stay where they are, without a base.
 */
export function removePhoto(
  spread: Spread,
  project: Project,
  frameId: string,
  mode: Arrangement,
): { spread: Spread; base?: Spread } | undefined {
  return keepPhotos(spread, project, (f) => f.id !== frameId, mode);
}

/** The same for all photos of the spread that do not stay. */
export function keepPhotos(
  spread: Spread,
  project: Project,
  stays: (frame: Frame) => boolean,
  mode: Arrangement,
): { spread: Spread; base?: Spread } | undefined {
  const frames = spread.frames.filter(stays);
  if (spread.locked || frames.length === spread.frames.length) return;
  if (spread.custom && frames.length) return { spread: { ...spread, frames } };
  return design(spread, frames, project, mode);
}

/**
 * Takes photos out of the album, and off the spreads they are on. Those on a
 * locked spread stay. The files themselves are never touched.
 */
export function removeAssets(
  project: Project,
  ids: string[],
  mode: Arrangement,
): {
  project: Project;
  bases: Map<Spread, Spread>;
  removed: number;
  /** On a locked spread. */
  kept: number;
  /** Spreads that lost a photo. */
  changed: number;
} {
  const locked = new Set(
    project.spreads.flatMap((s) =>
      s.locked ? s.frames.map((f) => f.assetId) : [],
    ),
  );
  const asked = project.assets.filter((a) => ids.includes(a.id));
  const gone = new Set(asked.flatMap((a) => (locked.has(a.id) ? [] : [a.id])));
  const bases = new Map<Spread, Spread>();
  let changed = 0;
  const spreads = project.spreads.map((s) => {
    const left = keepPhotos(s, project, (f) => !gone.has(f.assetId), mode);
    if (!left) return s;
    changed++;
    if (left.base) bases.set(left.spread, left.base);
    return left.spread;
  });
  return {
    project: {
      ...project,
      assets: project.assets.filter((a) => !gone.has(a.id)),
      spreads,
    },
    bases,
    removed: gone.size,
    kept: asked.length - gone.size,
    changed,
  };
}

/**
 * Moves placed photos of one spread to another, where they come last in the same
 * order. They keep their frame IDs, zoom and focus. Both spreads get the layout
 * that suits their photos best, unless they were arranged by hand; an empty
 * spread stays. Returns nothing when a photo is not there, a spread is locked, or
 * they do not all fit.
 */
export function movePhotos(
  project: Project,
  frameIds: string[],
  targetId: string,
  mode: Arrangement,
): { spreads: Spread[]; bases: Map<Spread, Spread> } | undefined {
  const source = project.spreads.find((s) =>
    s.frames.some((f) => f.id === frameIds[0]),
  );
  const target = project.spreads.find((s) => s.id === targetId);
  if (!source || !target || source === target) return;
  const frames = readingOrder(source.frames)
    .map((i) => source.frames[i])
    .filter((f) => frameIds.includes(f.id));
  if (frames.length !== new Set(frameIds).size) return;
  if (source.locked || refusal(target, frames.length)) return;

  const left = keepPhotos(source, project, (f) => !frames.includes(f), mode)!;
  let filled: { spread: Spread; base?: Spread };
  if (
    target.custom &&
    frames.every((f) => project.assets.some((a) => a.id === f.assetId))
  ) {
    const placed = [...target.frames];
    for (const frame of frames) {
      const asset = project.assets.find((a) => a.id === frame.assetId)!;
      placed.push(
        placeFrame(
          pinFrame(frame, false),
          freePlace({ ...target, frames: placed }, asset, project),
          asset,
          project,
        ).frame,
      );
    }
    filled = { spread: { ...target, frames: placed } };
  } else
    filled = design(
      target,
      [
        ...target.frames,
        // Below the others on the right page, so they are last in the reading
        // order. These places are only for ranking; no spread ever shows them.
        ...frames.map((f, i) => ({ ...pinFrame(f, false), x: 0.5, y: 2 + i })),
      ],
      project,
      mode,
    );
  return {
    spreads: project.spreads.map((s) =>
      s === source ? left.spread : s === target ? filled.spread : s,
    ),
    bases: new Map(
      [left, filled].flatMap(({ spread, base }) =>
        base ? [[spread, base] as const] : [],
      ),
    ),
  };
}

export const movePhoto = (
  project: Project,
  frameId: string,
  targetId: string,
  mode: Arrangement,
) => movePhotos(project, [frameId], targetId, mode);
