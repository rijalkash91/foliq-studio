import { useEffect, useRef, useState } from "react";
import { follow } from "./gesture";
import { ignoreClick } from "./photodrag";
import { swipes } from "./swipe";
import { fit, settle, wheelFactor, zoomBy } from "./zoom";
import type { Room, Zoom } from "./zoom";

/** The pinch of a trackpad, as Safari and the Mac app tell it. */
type Pinch = UIEvent & { scale: number; clientX: number; clientY: number };

/** After a pinch, what the fingers still do is no swipe, for this long. */
const rest = 250;

/**
 * Zooms and moves the open spread, and nothing else of the app: a pinch or
 * Command with the wheel zooms at the pointer. While it is larger than Fit, two
 * fingers and a drag with Space held move it; at Fit two fingers turn the spread.
 * Every spread opens at Fit.
 */
export function useCanvasZoom(
  stage: HTMLElement | null,
  /** The paper at Fit and what there is for it. */
  { size, room }: { size: Room; room: Room },
  id: string,
  mac: boolean,
  /** The paper is at the top of its room, not in the middle. */
  top: boolean,
  turn: (step: 1 | -1) => void,
) {
  const [kept, setKept] = useState({ id, zoom: fit });
  const [hand, setHand] = useState<"" | "ready" | "holds">("");
  const zoom = settle(kept.id === id ? kept.zoom : fit, size, room, top);
  // Several events can come before the app draws again.
  const latest = useRef({ zoom, size, room, id, top, turn });
  latest.current = { zoom, size, room, id, top, turn };

  useEffect(() => {
    if (!stage) return;
    const set = (next: Zoom) => {
      const now = latest.current;
      now.zoom = next;
      setKept({ id: now.id, zoom: next });
    };
    const zoomed = () => latest.current.zoom.scale > 1;
    const zoomAt = (factor: number, x: number, y: number) => {
      const { zoom, size, room, top } = latest.current;
      const paper = stage.querySelector(".active-paper");
      if (!paper || !size.width) return;
      // Its middle as it is now, also before the app draws the last step.
      const r = paper.parentElement!.getBoundingClientRect(),
        style = getComputedStyle(paper.parentElement!);
      const middle = {
        x: r.left + parseFloat(style.paddingLeft) + room.width / 2 + zoom.x,
        y: r.top + parseFloat(style.paddingTop) + room.height / 2 + zoom.y,
      };
      set(
        zoomBy(
          zoom,
          factor,
          { x: x - middle.x, y: y - middle.y },
          size,
          room,
          top,
        ),
      );
    };
    const moveBy = (x: number, y: number) => {
      const { zoom, size, room, top } = latest.current;
      set(settle({ ...zoom, x: zoom.x + x, y: zoom.y + y }, size, room, top));
    };

    const step = swipes();
    // The wheel event does not always tell which buttons are pressed.
    let held = false,
      pinched = -Infinity;
    const press = () => (held = true),
      release = () => (held = false);
    const wheel = (e: globalThis.WheelEvent) => {
      // A pinch comes with Control, except in Safari and the Mac app.
      if (e.ctrlKey || (mac && e.metaKey)) {
        e.preventDefault();
        pinched = e.timeStamp;
        if (!held) zoomAt(wheelFactor(e.deltaY), e.clientX, e.clientY);
        return;
      }
      const inside = !!(e.target as Element).closest(".canvas-wrap");
      const pans = zoomed() && inside;
      if (pans || e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY))
        // Otherwise a browser may go back a page.
        e.preventDefault();
      // Not while something is dragged.
      if (held) return;
      // It is told in any case, so that the glide of a move turns nothing.
      const delta = step(e);
      if (pans) {
        // A Mac turns the wheel sideways itself while Shift is held.
        if (e.shiftKey && !e.deltaX) moveBy(-e.deltaY, 0);
        else moveBy(-e.deltaX, -e.deltaY);
      } else if (delta && !zoomed() && e.timeStamp - pinched > rest)
        latest.current.turn(delta);
    };
    let last = 1;
    const pinch = (event: Event) => {
      const e = event as Pinch;
      e.preventDefault();
      pinched = e.timeStamp;
      if (e.type === "gesturestart") last = 1;
      else if (e.type === "gesturechange" && !held && e.scale > 0) {
        zoomAt(e.scale / last, e.clientX, e.clientY);
        last = e.scale;
      }
    };

    /** Space is held, and whether something was moved with it. */
    let space = false,
      moved = false,
      stop: (() => void) | undefined;
    const spaceKey = (e: KeyboardEvent) => {
      if (e.key !== " " || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as Element;
      if (e.type === "keyup") {
        if (!space) return;
        space = false;
        if (!stop) setHand("");
        e.preventDefault();
        e.stopPropagation();
        // Space alone selects the photo with the focus, as at Fit.
        if (!moved) target.closest<HTMLElement>(".photo-frame")?.click();
        return;
      }
      if (space) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      // Buttons and fields keep their key.
      if (
        !zoomed() ||
        held ||
        !(
          target === document.body ||
          target === stage ||
          target.matches(".photo-frame")
        )
      )
        return;
      space = true;
      moved = false;
      e.preventDefault();
      e.stopPropagation();
      setHand("ready");
    };
    const take = (e: globalThis.PointerEvent) => {
      if (!space || e.button !== 0) return;
      if (!(e.target as Element).closest(".canvas-wrap")) return;
      // Nothing below the pointer is taken, selected or drawn around.
      e.preventDefault();
      e.stopPropagation();
      moved = true;
      let at = { x: e.clientX, y: e.clientY };
      setHand("holds");
      stop = follow(
        { currentTarget: stage, pointerId: e.pointerId },
        {
          move: (e) => {
            moveBy(e.clientX - at.x, e.clientY - at.y);
            at = { x: e.clientX, y: e.clientY };
          },
          done: ignoreClick,
          end: () => {
            stop = undefined;
            setHand(space ? "ready" : "");
          },
        },
      );
    };
    const blur = () => {
      release();
      space = false;
      setHand("");
    };

    stage.addEventListener("wheel", wheel, { passive: false });
    stage.addEventListener("pointerdown", press, true);
    stage.addEventListener("pointerdown", take, true);
    const pinches = ["gesturestart", "gesturechange", "gestureend"];
    for (const type of pinches) stage.addEventListener(type, pinch);
    window.addEventListener("keydown", spaceKey, true);
    window.addEventListener("keyup", spaceKey, true);
    // Of the window only: capturing would also catch each control that blurs.
    window.addEventListener("blur", blur);
    const ends = ["pointerup", "pointercancel"];
    for (const end of ends) window.addEventListener(end, release, true);
    return () => {
      stop?.();
      setHand("");
      stage.removeEventListener("wheel", wheel);
      stage.removeEventListener("pointerdown", press, true);
      stage.removeEventListener("pointerdown", take, true);
      for (const type of pinches) stage.removeEventListener(type, pinch);
      window.removeEventListener("keydown", spaceKey, true);
      window.removeEventListener("keyup", spaceKey, true);
      window.removeEventListener("blur", blur);
      for (const end of ends) window.removeEventListener(end, release, true);
    };
  }, [stage, mac]);

  return {
    zoom,
    hand,
    toFit: () => setKept({ id, zoom: fit }),
  };
}
