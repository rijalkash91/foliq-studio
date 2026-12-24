import { layoutPresets } from "./layouts.ts";
import { fitCrop, laidOut, layoutRects, placeFrame } from "./model.ts";
import type { Asset, Project, Rect, Spread } from "./model.ts";
import { firstRatioLayout, photoOrders, ratioLayouts } from "./ratiolayout.ts";
import { readingOrder } from "./sort.ts";

/**
 * "fit" may exchange photos between places for less cropping, except pinned ones.
 * "order" keeps the photos in their reading order.
 */
export type Arrangement = "fit" | "order";
export type LayoutOption = {
  /** The spread as it will be when this option is applied. */
  spread: Spread;
  /** Lower is better. Only comparable for the same spread. */
  cost: number;
  /** The part of each photo that a filled frame hides at least, added up. */
  cropLoss: number;
  /** Portrait photos in landscape frames, and the reverse. */
  mismatched: number;
  /** Whether photos change places in the reading order. */
  reordered: boolean;
  /** Photos whose frame has another shape than now. */
  reshaped: number;
};

// Costs are in units of crop loss: 1 would hide a whole photo.
const mismatchCost = 0.5;
/** For each pair of photos that would change order. */
const orderCost = 0.02;
/** For giving a photo that was cropped by hand a frame of another shape. */
const handCropCost = 0.25;

/** The part that is lost when one shape fills the other. */
const loss = (a: number, b: number) => 1 - Math.min(a / b, b / a);
const orientation = (ratio: number) => (ratio < 0.9 ? -1 : ratio > 1.1 ? 1 : 0);

/** Hiding more than this of a photo is too much to do without asking. */
const mostLoss = 0.35;

/**
 * Whether a photo suits a frame. A frame that is just as unsuitable for the photo
 * in it now takes any photo of that shape.
 */
export function suitsFrame(
  photo: Asset,
  rect: Rect,
  current: Asset | undefined,
  project: Pick<Project, "pageWidth" | "pageHeight">,
): boolean {
  const target =
    (rect.width * project.pageWidth * 2) / (rect.height * project.pageHeight);
  const hidden = (a: Asset) => loss(a.width / a.height, target);
  const turned = (a: Asset) =>
    orientation(a.width / a.height) * orientation(target) < 0;
  if (!turned(photo) && hidden(photo) <= mostLoss) return true;
  return (
    !!current &&
    hidden(photo) <= hidden(current) + 0.01 &&
    turned(photo) <= turned(current)
  );
}

/** The same for the same places, in whatever order they are listed. */
export const placesKey = (rects: Rect[]) =>
  JSON.stringify(
    readingOrder(rects).map((i) => {
      const { x, y, width, height } = rects[i];
      return [x, y, width, height];
    }),
  );

/** Whether the project allows photos in these places. */
export function allowsRects(
  rects: Rect[],
  side: Spread["side"],
  fold: Project["fold"],
): boolean {
  const near = 1e-6;
  return rects.every(({ x, y, width, height }) => {
    const right = x + width;
    if (!(width > 0 && height > 0)) return false;
    if (x < -near || y < -near || right > 1 + near || y + height > 1 + near)
      return false;
    if (side === "opening") return x >= 0.5 - near;
    if (side === "closing") return right <= 0.5 + near;
    return fold === "across" || x >= 0.5 - near || right <= 0.5 + near;
  });
}

/**
 * Puts the photos of a spread into the given places. Null when the places are
 * not allowed or do not match the number of photos. Changes nothing itself.
 */
export function arrange(
  spread: Spread,
  project: Project,
  rects: Rect[],
  layout: number,
  mode: Arrangement,
  /** The photo for each place, both in reading order, if that is settled. */
  settled?: number[],
): LayoutOption | null {
  const n = spread.frames.length;
  if (!n || n > 8 || rects.length !== n) return null;
  if (!allowsRects(rects, spread.side, project.fold)) return null;
  const shape = (r: Rect) =>
    (r.width * project.pageWidth * 2) / (r.height * project.pageHeight);
  // Photos and places both in reading order.
  const photos = readingOrder(spread.frames).flatMap((i) => {
    const frame = spread.frames[i];
    const asset = project.assets.find((a) => a.id === frame.assetId);
    if (!asset) return [];
    const fit = fitCrop(asset, frame, project);
    const byHand = (["x", "y", "width", "height"] as const).some(
      (k) => Math.abs(fit[k] - frame.crop[k]) > 1e-3,
    );
    return [{ frame, asset, byHand, ratio: asset.width / asset.height }];
  });
  if (photos.length !== n) return null;
  const places = readingOrder(rects);
  const pairs = photos.map(({ frame, byHand, ratio }) =>
    places.map((place) => {
      const target = shape(rects[place]);
      const cropLoss = loss(ratio, target);
      const mismatched = orientation(ratio) * orientation(target) < 0;
      return {
        cropLoss,
        mismatched,
        cost:
          cropLoss +
          (mismatched ? mismatchCost : 0) +
          (byHand ? handCropCost * loss(shape(frame), target) : 0),
      };
    }),
  );
  const chosen =
    settled ??
    (mode === "order"
      ? photos.map((_, i) => i)
      : bestAssignment(
          pairs,
          photos.map(({ frame }) => !!frame.pinned),
        ));

  const frames = [...spread.frames];
  let cost = 0,
    cropLoss = 0,
    mismatched = 0,
    reshaped = 0;
  chosen.forEach((photo, slot) => {
    const pair = pairs[photo][slot];
    const later = chosen.slice(0, slot).filter((other) => other > photo).length;
    cost += pair.cost + later * orderCost;
    cropLoss += pair.cropLoss;
    mismatched += Number(pair.mismatched);
    const { frame, asset } = photos[photo];
    const placed = placeFrame(frame, rects[places[slot]], asset, project);
    reshaped += Number(placed.reshaped);
    // Frames stay in the order of the layout, as `relayout` expects them.
    frames[places[slot]] = placed.frame;
  });
  return {
    spread: { ...laidOut(spread), layout, frames },
    cost,
    cropLoss,
    mismatched,
    reordered: chosen.some((photo, slot) => photo !== slot),
    reshaped,
  };
}

/**
 * The photo for each place with the lowest total cost. Pinned ones stay. Tries every combination
 * by way of the sets of photos already placed: 2^n steps, not n!.
 */
function bestAssignment(
  pairs: { cost: number }[][],
  pinned: boolean[],
): number[] {
  const n = pairs.length,
    all = (1 << n) - 1;
  const best = new Float64Array(all + 1).fill(Infinity),
    last = new Int8Array(all + 1);
  best[0] = 0;
  for (let placed = 0; placed < all; placed++) {
    let slot = 0;
    for (let i = 0; i < n; i++) slot += (placed >> i) & 1;
    // From the last photo back, counting the later ones that are placed already.
    for (let photo = n - 1, later = 0; photo >= 0; photo--) {
      if ((placed >> photo) & 1) {
        later++;
        continue;
      }
      if (photo !== slot && (pinned[photo] || pinned[slot])) continue;
      const next = placed | (1 << photo);
      const cost = best[placed] + pairs[photo][slot].cost + later * orderCost;
      if (cost < best[next] - 1e-12) {
        best[next] = cost;
        last[next] = photo;
      }
    }
  }
  const chosen: number[] = [];
  for (let placed = all; placed; placed ^= 1 << last[placed])
    chosen.unshift(last[placed]);
  return chosen;
}

/** The most layouts made for the shapes of the photos that are offered. */
const mostRatioLayouts = 8;

/** Layouts in which every frame has the shape of its photo. */
function ratioOptions(
  spread: Spread,
  project: Project,
  mode: Arrangement,
): LayoutOption[] {
  const reading = readingOrder(spread.frames);
  const pinned = reading.map((i) => !!spread.frames[i].pinned);
  const ratios = reading.flatMap((i) => {
    const id = spread.frames[i].assetId;
    const asset = project.assets.find((a) => a.id === id);
    return asset ? [asset.width / asset.height] : [];
  });
  if (!ratios.length || ratios.length !== spread.frames.length) return [];
  const orders =
    mode === "order" ? [ratios.map((_, i) => i)] : photoOrders(ratios, pinned);
  return orders.flatMap((order) =>
    ratioLayouts(
      order.map((i) => ratios[i]),
      project,
      spread.side,
    ).flatMap(({ rects, cost }, i) => {
      const layout = firstRatioLayout + i;
      const option = arrange(spread, project, rects, layout, mode, order);
      return option ? [{ ...option, cost: option.cost + cost }] : [];
    }),
  );
}

const byCost = (a: LayoutOption, b: LayoutOption) =>
  // Differences this small are only rounding.
  Math.round(a.cost * 1e9) - Math.round(b.cost * 1e9) ||
  a.spread.layout - b.spread.layout;

/**
 * Every layout that is possible for a spread, the best one first: the fixed ones
 * and some made for the shapes of these photos. Layouts with the same places are
 * listed once. Equal ones keep the order of the presets.
 */
export function rankLayouts(
  spread: Spread,
  project: Project,
  mode: Arrangement,
): LayoutOption[] {
  if (spread.locked) return [];
  const options = new Map<string, LayoutOption>();
  layoutPresets.forEach((preset, layout) => {
    const rects = layoutRects(
      spread.frames.length,
      layout,
      project.fold,
      spread.side,
    );
    const key = placesKey(rects);
    // The name of an edge-to-edge layout says more about the same places.
    if (options.has(key) && !preset.edgeToEdge) return;
    const option = arrange(spread, project, rects, layout, mode);
    if (option) options.set(key, option);
  });
  let made = 0;
  for (const option of ratioOptions(spread, project, mode).sort(byCost)) {
    if (made === mostRatioLayouts) break;
    const key = placesKey(option.spread.frames);
    if (options.has(key)) continue;
    options.set(key, option);
    made++;
  }
  return [...options.values()].sort(byCost);
}
