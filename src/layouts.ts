import type { Project, Rect, Spread } from "./model.ts";

export const layoutPresets = [
  { name: "Classic", edgeToEdge: false },
  { name: "Gallery", edgeToEdge: false },
  { name: "Tight Gallery", edgeToEdge: false },
  { name: "Wide Margin", edgeToEdge: false },
  { name: "Letterbox", edgeToEdge: false },
  { name: "Mirror", edgeToEdge: false },
  { name: "Hero Left", edgeToEdge: false },
  { name: "Hero Right", edgeToEdge: false },
  { name: "Top Feature", edgeToEdge: false },
  { name: "Bottom Feature", edgeToEdge: false },
  { name: "Photo Columns", edgeToEdge: false },
  { name: "Photo Rows", edgeToEdge: false },
  { name: "Editorial Grid", edgeToEdge: false },
  { name: "Portrait Inset", edgeToEdge: false },
  { name: "Full Bleed", edgeToEdge: true },
  { name: "Bleed Strips", edgeToEdge: true },
  { name: "Bleed Hero", edgeToEdge: true },
  { name: "Bleed Mosaic", edgeToEdge: true },
] as const;

export const fullBleedLayout = 14;

/** Layouts with a higher number are made for the shapes of the photos. */
export const layoutInfo = (
  layout: number,
): { name: string; edgeToEdge: boolean } =>
  layoutPresets[layout] ?? { name: "Photo ratio", edgeToEdge: false };

function split(
  area: Rect,
  weights: number[],
  axis: "x" | "y",
  gap: number,
): Rect[] {
  const dimension = axis === "x" ? "width" : "height";
  const available = area[dimension] - gap * (weights.length - 1);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const end = area[axis] + area[dimension];
  let start = area[axis];
  return weights.map((weight, i) => {
    const size =
      i === weights.length - 1 ? end - start : (available * weight) / total;
    const part = { ...area, [axis]: start, [dimension]: size };
    start += size + gap;
    return part;
  });
}

function equalParts(area: Rect, count: number, axis: "x" | "y", gap: number) {
  return split(
    area,
    Array.from({ length: count }, () => 1),
    axis,
    gap,
  );
}

function mosaic(area: Rect, count: number, gap: number) {
  const rowCount = Math.ceil(count / 3);
  const rows = equalParts(area, rowCount, "y", gap);
  return rows.flatMap((row, i) =>
    equalParts(
      row,
      Math.floor(count / rowCount) + Number(i < count % rowCount),
      "x",
      gap,
    ),
  );
}

function compose(
  area: Rect,
  count: number,
  variant: number,
  gap: number,
): Rect[] {
  if (count === 1) return [area];
  switch (variant) {
    case 6:
    case 7:
    case 16: {
      const heroLast = variant === 7;
      const [left, right] = split(area, heroLast ? [2, 3] : [3, 2], "x", gap);
      return heroLast
        ? [...equalParts(left, count - 1, "y", gap), right]
        : [left, ...equalParts(right, count - 1, "y", gap)];
    }
    case 8:
    case 9: {
      const heroLast = variant === 9;
      const [top, bottom] = split(area, heroLast ? [2, 3] : [3, 2], "y", gap);
      return heroLast
        ? [...equalParts(top, count - 1, "x", gap), bottom]
        : [top, ...equalParts(bottom, count - 1, "x", gap)];
    }
    case 10:
    case 14:
      return equalParts(area, count, "x", gap);
    case 11:
    case 15:
      return equalParts(area, count, "y", gap);
    default:
      return mosaic(area, count, gap);
  }
}

export function additionalLayoutRects(
  count: number,
  variant: number,
  fold: Project["fold"],
  side: Spread["side"],
): Rect[] {
  const edgeToEdge = layoutPresets[variant].edgeToEdge;
  const marginX = edgeToEdge ? 0 : variant === 13 ? 0.075 : 0.025;
  const marginY = edgeToEdge ? 0 : variant === 13 ? 0.1 : 0.035;
  const area = (left: number, right: number): Rect => ({
    x: left,
    y: marginY,
    width: right - left,
    height: 1 - 2 * marginY,
  });
  const gap = edgeToEdge ? (variant === fullBleedLayout ? 0 : 0.009) : 0.016;
  if (side !== "spread") {
    return compose(
      side === "opening"
        ? area(0.5 + marginX, 1 - marginX)
        : area(marginX, 0.5 - marginX),
      count,
      variant,
      gap,
    );
  }
  if (fold === "across")
    return compose(area(marginX, 1 - marginX), count, variant, gap);

  // The outer trim stays covered on edge-to-edge pages. A protected gutter separates the pages.
  const gutter = edgeToEdge ? 0.012 : 0.018;
  const left = area(marginX, 0.5 - gutter);
  const right = area(0.5 + gutter, 1 - marginX);
  if (count === 1) return [variant === 7 || variant === 15 ? right : left];
  const leftCount =
    variant === 6 || variant === 16
      ? 1
      : variant === 7
        ? count - 1
        : variant === 9 || variant === 11 || variant === 15
          ? Math.ceil(count / 2)
          : Math.floor(count / 2);
  return [
    ...compose(left, leftCount, variant, gap),
    ...compose(right, count - leftCount, variant, gap),
  ];
}
