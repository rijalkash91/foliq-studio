import { maxSpreads } from "./autodesign.ts";
import { uid } from "./model.ts";
import type { Project, Spread } from "./model.ts";

/** Changes some spreads; nothing when none of them becomes another one. */
function mapSpreads(
  project: Project,
  ids: string[],
  to: (spread: Spread) => Spread,
): Spread[] | undefined {
  const spreads = project.spreads.map((s) => (ids.includes(s.id) ? to(s) : s));
  return spreads.some((s, i) => s !== project.spreads[i]) ? spreads : undefined;
}

export const lockSpreads = (project: Project, ids: string[], locked: boolean) =>
  mapSpreads(project, ids, (s) => (s.locked === locked ? s : { ...s, locked }));

/** Takes all photos off; locked spreads keep theirs. */
export const clearSpreads = (project: Project, ids: string[]) =>
  mapSpreads(project, ids, (s) =>
    s.locked || !s.frames.length ? s : { ...s, frames: [] },
  );

/**
 * Puts a copy right behind each spread, with the same crops and places. The
 * photos are the same ones of the album. Nothing when the album would be full.
 */
export function duplicateSpreads(
  project: Project,
  ids: string[],
): Spread[] | undefined {
  const spreads = project.spreads.flatMap((s) =>
    ids.includes(s.id)
      ? [
          s,
          {
            ...s,
            id: uid(),
            title: `${s.title} (copy)`,
            frames: s.frames.map((f) => ({ ...f, id: uid() })),
          },
        ]
      : [s],
  );
  if (spreads.length > maxSpreads || spreads.length === project.spreads.length)
    return;
  return spreads;
}
