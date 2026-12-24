import { relayout } from "./model.ts";
import type { Frame, Project, Spread } from "./model.ts";
import { rankLayouts } from "./smartlayout.ts";
import type { Arrangement } from "./smartlayout.ts";

/** Why a spread cannot take a photo of another one. */
export type Refusal = "locked" | "full";

export function refusal(spread: Spread): Refusal | undefined {
  if (spread.locked) return "locked";
  if (spread.frames.length >= 8) return "full";
}

/**
 * Moves one placed photo to another spread, where it comes last. It keeps its
 * frame ID, zoom and focus. Both spreads get the layout that suits their photos
 * best; a spread that has none left stays, empty. Returns nothing when the photo
 * is not there or one of the spreads does not allow it.
 */
export function movePhoto(
  project: Project,
  frameId: string,
  targetId: string,
  mode: Arrangement,
): { spreads: Spread[]; bases: Map<Spread, Spread> } | undefined {
  const source = project.spreads.find((s) =>
    s.frames.some((f) => f.id === frameId),
  );
  const target = project.spreads.find((s) => s.id === targetId);
  if (!source || !target || source === target) return;
  if (source.locked || refusal(target)) return;
  const frame = source.frames.find((f) => f.id === frameId)!;
  // Below the others on the right page, so it is last in the reading order. This
  // place is only for ranking the layouts; no spread ever shows it.
  const last: Frame = { ...frame, x: 0.5, y: 2 };

  const bases = new Map<Spread, Spread>();
  const design = (spread: Spread, frames: Frame[]) => {
    const base = { ...spread, frames };
    if (!frames.length) return base;
    const best = rankLayouts(base, project, mode)[0]?.spread;
    // Without the photo's data nothing can be ranked.
    if (!best) return relayout(base, project, spread.layout);
    bases.set(best, base);
    return best;
  };
  const changed = new Map([
    [
      source,
      design(
        source,
        source.frames.filter((f) => f !== frame),
      ),
    ],
    [target, design(target, [...target.frames, last])],
  ]);
  return {
    spreads: project.spreads.map((s) => changed.get(s) ?? s),
    bases,
  };
}
