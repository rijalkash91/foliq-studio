import type { PointerEvent } from "react";

/**
 * Follows a pressed pointer until it is let go. Escape, a lost pointer and
 * another window end it without `done`; `end` comes in every case. Returns what
 * stops it from outside.
 */
export function follow(
  press: PointerEvent<Element>,
  on: {
    move: (e: globalThis.PointerEvent) => void;
    done: (e: globalThis.PointerEvent) => void;
    end: () => void;
  },
): () => void {
  const element = press.currentTarget,
    id = press.pointerId;
  // The release then arrives here, also from outside the window.
  element.setPointerCapture(id);
  const mine = (e: globalThis.PointerEvent) => e.pointerId === id;
  const move = (e: globalThis.PointerEvent) => mine(e) && on.move(e);
  const up = (e: globalThis.PointerEvent) => {
    if (!mine(e)) return;
    end();
    on.done(e);
  };
  const lost = (e: globalThis.PointerEvent) => mine(e) && end();
  const key = (e: KeyboardEvent) => {
    // The keys of the editor would change what is being moved.
    e.stopPropagation();
    if (e.key === "Escape") end();
  };
  const end = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", lost);
    window.removeEventListener("blur", end);
    window.removeEventListener("keydown", key, true);
    on.end();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", lost);
  window.addEventListener("blur", end);
  window.addEventListener("keydown", key, true);
  return end;
}
