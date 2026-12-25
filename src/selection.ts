/** The parts of the app that have a selection of their own. */
export type Region = "library" | "canvas" | "spreads" | "storyboard";

/** What is selected, and where a range starts. */
export type Picked = { ids: string[]; anchor: string };

/** What a key held with a click asks for; on a Mac Control asks for a menu. */
export type Pick = "only" | "toggle" | "range";
export function pickFor(
  e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean },
  mac: boolean,
): Pick {
  if (e.shiftKey) return "range";
  return (mac ? e.metaKey : e.ctrlKey) ? "toggle" : "only";
}

/**
 * A click on one item of a list, as in Finder. `order` is what the list shows
 * now. The anchor stays while a range is made longer or shorter.
 */
export function pick(
  order: string[],
  { ids, anchor }: Picked,
  id: string,
  how: Pick,
): Picked {
  if (how === "toggle")
    return {
      ids: ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id],
      anchor: id,
    };
  const from = order.indexOf(anchor),
    to = order.indexOf(id);
  if (how === "only" || from < 0 || to < 0) return { ids: [id], anchor: id };
  return {
    ids: order.slice(Math.min(from, to), Math.max(from, to) + 1),
    anchor,
  };
}

export type Box = { left: number; top: number; right: number; bottom: number };
export type Direction = "left" | "right" | "up" | "down";

/** The item an arrow key goes to in a list or a grid that fills its rows. */
export function beside(
  boxes: Box[],
  from: number,
  direction: Direction,
): number | undefined {
  const at = boxes[from];
  if (!at) return;
  if (direction === "left" || direction === "right") {
    const next = from + (direction === "left" ? -1 : 1);
    return boxes[next] && next;
  }
  const middle = (at.left + at.right) / 2;
  let best: number | undefined,
    nearest = Infinity;
  boxes.forEach((box, i) => {
    const away = direction === "up" ? at.top - box.bottom : box.top - at.bottom;
    if (away < -1) return;
    // The next row counts first, then the one that is most in line.
    const far = away * 1e4 + Math.abs((box.left + box.right) / 2 - middle);
    if (far < nearest) [best, nearest] = [i, far];
  });
  return best;
}
