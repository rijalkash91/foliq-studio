/** How the open spread is shown: 1 is Fit; x and y move its middle, in pixels. */
export type Zoom = { scale: number; x: number; y: number };
export type Room = { width: number; height: number };

export const fit: Zoom = { scale: 1, x: 0, y: 0 };
const most = 6;

/**
 * Keeps the paper in its room: it moves only as far as it is larger, so it never
 * gets lost. A smaller side stays in the middle, or at the top.
 */
export function settle(
  { scale, x, y }: Zoom,
  paper: Room,
  room: Room,
  top = false,
): Zoom {
  // Almost Fit is Fit.
  const s = scale < 1.02 ? 1 : Math.min(scale, most);
  const spareX = (paper.width * s - room.width) / 2,
    spareY = (paper.height * s - room.height) / 2;
  const within = (at: number, spare: number) =>
    Math.min(Math.max(at, -spare), spare);
  return {
    scale: s,
    x: spareX > 0 ? within(x, spareX) : 0,
    y: spareY > 0 ? within(y, spareY) : top ? spareY : 0,
  };
}

/** Zooms so that what is at `from`, seen from the middle of the paper, stays. */
export function zoomBy(
  zoom: Zoom,
  factor: number,
  from: { x: number; y: number },
  paper: Room,
  room: Room,
  top = false,
): Zoom {
  const scale = Math.min(Math.max(zoom.scale * factor, 1), most);
  const by = 1 - scale / zoom.scale;
  return settle(
    { scale, x: zoom.x + from.x * by, y: zoom.y + from.y * by },
    paper,
    room,
    top,
  );
}

/** One wheel event as a factor. A notch of a mouse wheel is no huge step. */
export const wheelFactor = (deltaY: number) =>
  Math.exp(-Math.min(Math.max(deltaY, -25), 25) / 100);
