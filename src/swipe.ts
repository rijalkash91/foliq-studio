/** What a wheel event tells: a trackpad, a Magic Mouse or a mouse wheel. */
export type Wheel = {
  deltaX: number;
  deltaY: number;
  shiftKey: boolean;
  timeStamp: number;
};

/** How far two fingers move before the spread changes, in pixels. */
const far = 40;
/** Without events for this long, the next one starts another swipe. */
const pause = 120;
/** A spread slides in for about this long. */
const slide = 250;

/**
 * Turns wheel events into steps: 1 for the next spread, -1 for the one before.
 * One swipe is one step, however long the Mac lets it glide on; a new swipe
 * during the glide counts. With Shift, each turn of a mouse wheel is a step.
 */
export function swipes(): (e: Wheel) => -1 | 0 | 1 {
  let last = -Infinity,
    stepped = -Infinity,
    way = 0,
    sum = 0,
    done = false,
    slowest = Infinity;
  return ({ deltaX, deltaY, shiftKey, timeStamp: now }) => {
    // A Mac turns the wheel sideways itself while Shift is held.
    const by = shiftKey && !deltaX ? deltaY : deltaX;
    if (!by || (!shiftKey && Math.abs(deltaX) <= Math.abs(deltaY))) return 0;
    const sign = by > 0 ? 1 : -1,
      size = Math.abs(by);
    let fresh = now - last > pause || sign !== way;
    last = now;
    way = sign;
    if (shiftKey) {
      if (now - stepped < slide) return 0;
      stepped = now;
      done = true;
      return sign;
    }
    if (done && now - stepped > slide) {
      // The glide only gets slower, so a much faster event is a new swipe.
      if (size > slowest * 3 + 15) fresh = true;
      slowest = Math.min(slowest, size);
    }
    if (fresh) {
      sum = 0;
      done = false;
      slowest = Infinity;
    }
    if (done) return 0;
    sum += by;
    if (Math.abs(sum) < far) return 0;
    stepped = now;
    done = true;
    return sign;
  };
}
