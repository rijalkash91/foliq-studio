import type { Project, Rect, Spread } from "./model.ts";
import { readingOrder } from "./sort.ts";

/**
 * Layouts made for the shapes of the photos, so that nothing is cropped. Their
 * numbers follow those of the fixed layouts: this one is the first.
 */
export const firstRatioLayout = 18;
/** How many of them each order of the photos gets. */
const perOrder = 6;

export type RatioLayout = {
  /** The place of each photo; they are read in the order of the photos. */
  rects: Rect[];
  /** For empty paper and for photos much smaller than the others. */
  cost: number;
};

const emptyCost = 0.25;
const smallCost = 0.1;

/** Every way to cut a row of photos into groups, without changing the order. */
function groupings(n: number): number[][][] {
  return Array.from({ length: 2 ** (n - 1) }, (_, cuts) => {
    const groups = [[0]];
    for (let i = 1; i < n; i++)
      if ((cuts >> (i - 1)) & 1) groups.push([i]);
      else groups.at(-1)!.push(i);
    return groups;
  });
}

/**
 * Rows under each other that are equally wide, or columns beside each other that
 * are equally high, as large as the area allows and in its middle.
 */
function block(
  ratios: number[],
  groups: number[][],
  columns: boolean,
  area: Rect,
  gap: number,
): Rect[] | null {
  const [length, depth] = columns
    ? [area.height, area.width]
    : [area.width, area.height];
  const shape = (i: number) => (columns ? 1 / ratios[i] : ratios[i]);
  const sums = groups.map((g) => g.reduce((sum, i) => sum + shape(i), 0));
  // The depth of all groups together grows evenly with their length.
  const growth = sums.reduce((sum, s) => sum + 1 / s, 0);
  const gaps = groups.reduce(
    (sum, g, i) => sum + (gap * (g.length - 1)) / sums[i],
    0,
  );
  const between = gap * (groups.length - 1);
  const long = Math.min(length, (depth - between + gaps) / growth);
  let across = (depth - (long * growth - gaps + between)) / 2;
  const rects: Rect[] = [];
  for (const [n, group] of groups.entries()) {
    const thick = (long - gap * (group.length - 1)) / sums[n];
    if (!(thick > 0)) return null;
    let along = (length - long) / 2;
    for (const i of group) {
      const size = thick * shape(i);
      rects[i] = columns
        ? {
            x: area.x + across,
            y: area.y + along,
            width: thick,
            height: size,
          }
        : {
            x: area.x + along,
            y: area.y + across,
            width: size,
            height: thick,
          };
      along += size + gap;
    }
    across += thick + gap;
  }
  return rects;
}

function costOf(rects: Rect[], paper: number): number {
  const sizes = rects.map((r) => r.width * r.height);
  const total = sizes.reduce((sum, s) => sum + s, 0);
  return (
    emptyCost * (1 - total / paper) +
    smallCost * (1 - (Math.min(...sizes) * sizes.length) / total)
  );
}

/**
 * The best layouts for photos of these shapes (width divided by height), in this
 * reading order. The same photos always give the same list.
 */
export function ratioLayouts(
  ratios: number[],
  project: Pick<Project, "pageWidth" | "pageHeight" | "fold">,
  side: Spread["side"],
): RatioLayout[] {
  const n = ratios.length;
  if (!n || n > 8) return [];
  const { pageWidth, pageHeight } = project;
  const margin = 0.04 * Math.min(pageWidth, pageHeight),
    gap = 0.015 * Math.min(pageWidth, pageHeight);
  const inside = (x: number, width: number): Rect => ({
    x: x + margin,
    y: margin,
    width: width - 2 * margin,
    height: pageHeight - 2 * margin,
  });
  const left = inside(0, pageWidth),
    right = inside(pageWidth, pageWidth);
  const paper = (r: Rect) => r.width * r.height;

  const blocks = (from: number, to: number, area: Rect): RatioLayout[] => {
    const part = ratios.slice(from, to);
    return groupings(part.length)
      .flatMap((groups) =>
        [false, true].flatMap((columns) => {
          const first = block(part, groups, columns, area, gap);
          if (!first) return [];
          // Beside each other, columns are not read one after the other. Give
          // the photos the places in which their order can be read.
          const order = readingOrder(first.map(toSpread));
          const slots: number[] = [];
          order.forEach((slot, photo) => (slots[slot] = photo));
          const placed = block(
            slots.map((photo) => part[photo]),
            groups,
            columns,
            area,
            gap,
          );
          if (!placed) return [];
          const rects = order.map((slot) => placed[slot]);
          return [{ rects, cost: costOf(rects, paper(area)) }];
        }),
      )
      .sort(byCost)
      .slice(0, perOrder);
  };
  const toSpread = (r: Rect): Rect => ({
    x: r.x / (2 * pageWidth),
    y: r.y / pageHeight,
    width: r.width / (2 * pageWidth),
    height: r.height / pageHeight,
  });

  const found: RatioLayout[] = [];
  if (side === "opening") found.push(...blocks(0, n, right));
  else if (side === "closing") found.push(...blocks(0, n, left));
  else {
    if (n === 1) found.push(...blocks(0, 1, right), ...blocks(0, 1, left));
    for (let k = 1; k < n; k++)
      for (const a of blocks(0, k, left).slice(0, 3))
        for (const b of blocks(k, n, right).slice(0, 3)) {
          const rects = [...a.rects, ...b.rects];
          found.push({ rects, cost: costOf(rects, paper(left) * 2) });
        }
    if (project.fold === "across")
      found.push(...blocks(0, n, inside(0, 2 * pageWidth)));
  }
  const seen = new Set<string>();
  return found
    .map(({ rects, cost }) => ({ rects: rects.map(toSpread), cost }))
    .filter(({ rects }) => {
      const key = JSON.stringify(
        rects.flatMap((r) =>
          [r.x, r.y, r.width, r.height].map((v) => Math.round(v * 1e6)),
        ),
      );
      if (seen.has(key)) return false;
      seen.add(key);
      return readingOrder(rects).every((place, i) => place === i);
    })
    .sort(byCost)
    .slice(0, perOrder);
}

// Differences this small are only rounding; the order they were made in decides.
const byCost = (a: RatioLayout, b: RatioLayout) =>
  Math.round(a.cost * 1e9) - Math.round(b.cost * 1e9);

/**
 * Other orders of the photos worth trying: every way to mix upright, square and
 * wide photos for up to five photos, otherwise only sorted by shape. Photos of
 * the same kind never change their order among themselves, and pinned ones keep
 * their place.
 */
export function photoOrders(
  ratios: number[],
  pinned: boolean[] = [],
): number[][] {
  const all = ratios.map((_, i) => i).filter((i) => !pinned[i]);
  return ordersOf(all, ratios).map((order) => {
    const free = [...order];
    return ratios.map((_, i) => (pinned[i] ? i : free.shift()!));
  });
}

function ordersOf(all: number[], ratios: number[]): number[][] {
  const kind = (i: number) => (ratios[i] < 0.9 ? 0 : ratios[i] > 1.1 ? 2 : 1);
  const kinds = [0, 1, 2].map((k) => all.filter((i) => kind(i) === k));
  if (kinds.filter((k) => k.length).length < 2) return [all];
  if (ratios.length > 5)
    return [all, kinds.flat(), [...kinds].reverse().flat()];
  const mix = (rest: number[][]): number[][] =>
    rest.some((k) => k.length)
      ? rest.flatMap((k, n) =>
          k.length
            ? mix(rest.map((other, m) => (m === n ? k.slice(1) : other))).map(
                (tail) => [k[0], ...tail],
              )
            : [],
        )
      : [[]];
  return mix(kinds);
}
