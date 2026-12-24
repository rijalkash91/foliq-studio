import type { Captured } from "./exif.ts";
import { reframeCrop } from "./model.ts";
import type { Frame, Project, Rect, Spread } from "./model.ts";

export type SortBy = "captured" | "filename";

/**
 * The places of a spread in reading order: the left page before the right one,
 * then row by row. A photo across the fold makes the spread one wide page.
 */
export function readingOrder(rects: Rect[]): number[] {
  const near = 0.02;
  const wide = rects.some(
    (r) => r.x < 0.5 - near && r.x + r.width > 0.5 + near,
  );
  const page = (r: Rect) => (!wide && r.x + r.width / 2 >= 0.5 ? 1 : 0);
  const left = rects
    .map((_, i) => i)
    .sort(
      (a, b) =>
        page(rects[a]) - page(rects[b]) ||
        rects[a].y - rects[b].y ||
        rects[a].x - rects[b].x ||
        a - b,
    );
  const order: number[] = [];
  while (left.length) {
    const first = rects[left[0]];
    const row = left.filter(
      (i) => page(rects[i]) === page(first) && rects[i].y - first.y < near,
    );
    row.sort((a, b) => rects[a].x - rects[b].x || a - b);
    order.push(...row);
    for (const i of row) left.splice(left.indexOf(i), 1);
  }
  return order;
}

/**
 * Puts the photos of one spread in order. The places stay; each photo takes its
 * zoom and focus along. Photos without a capture time come last, and equal ones
 * keep the order of the library, also when reversed.
 */
export function sortSpread(
  spread: Spread,
  project: Project,
  by: SortBy,
  reverse: boolean,
  captured: Map<string, Captured | null> = new Map(),
): { spread: Spread; changed: boolean; reshaped: number } {
  const places = readingOrder(spread.frames);
  const items = places.map((place, i) => {
    const frame = spread.frames[place];
    const index = project.assets.findIndex((a) => a.id === frame.assetId);
    const asset = project.assets[index];
    return { frame, asset, index, i, time: captured.get(asset.version) };
  });
  const dated = items.flatMap((item) => (item.time ? [item.time] : []));
  // Clocks can be compared as moments only when every camera knew its zone.
  const zoned = dated.every((time) => time.offset !== undefined);
  const moment = (time: Captured) =>
    zoned ? time.clock - time.offset! * 60_000 : time.clock;
  const names = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
  const direction = reverse ? -1 : 1;
  const sorted = [...items].sort((a, b) => {
    const rest = a.index - b.index || a.i - b.i;
    if (by === "filename")
      return (
        direction * names.compare(a.asset.filename, b.asset.filename) || rest
      );
    if (!a.time || !b.time) return Number(!a.time) - Number(!b.time) || rest;
    return direction * (moment(a.time) - moment(b.time)) || rest;
  });

  let reshaped = 0;
  const frames = [...spread.frames];
  sorted.forEach(({ frame, asset }, i) => {
    const place = spread.frames[places[i]];
    if (place === frame) return;
    const { x, y, width, height } = place;
    const same =
      Math.abs((width / height) * (frame.height / frame.width) - 1) < 1e-6;
    if (!same) reshaped++;
    const moved: Frame = { ...frame, x, y, width, height };
    frames[places[i]] = same
      ? moved
      : { ...moved, crop: reframeCrop(asset, frame, place, project) };
  });
  const changed = sorted.some((item, i) => item !== items[i]);
  return {
    spread: changed ? { ...spread, frames } : spread,
    changed,
    reshaped,
  };
}
