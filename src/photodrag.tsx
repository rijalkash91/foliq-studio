import { useEffect, useRef, useState } from "react";
import type { PointerEvent } from "react";

/** Where a photo is dropped: a spread, and a frame when it is over one. */
export type DropPlace = { spreadId?: string; frameId?: string };

type Target = { element: Element; place: DropPlace };

const distance = 5;

/** The open spread, one of its frames or a spread in the spread panel. */
function placeAt(x: number, y: number): Target | null | undefined {
  const under = document.elementFromPoint(x, y);
  const canvas = under?.closest(".album-canvas.interactive");
  if (canvas) {
    const frame = under!.closest<HTMLElement>(".photo-frame");
    return { element: frame ?? canvas, place: { frameId: frame?.dataset.id } };
  }
  const thumb = under?.closest<HTMLElement>(".spread-thumb");
  return thumb && { element: thumb, place: { spreadId: thumb.dataset.id } };
}

/** Only a photo of the open spread, for the photos that are already on it. */
export function photoAt(x: number, y: number): Target | null | undefined {
  const element = document
    .elementFromPoint(x, y)
    ?.closest<HTMLElement>(".album-canvas.interactive .photo-frame");
  return element && { element, place: { frameId: element.dataset.id } };
}

/**
 * Drags photos of the library or the spread with the pointer. The drag and drop of the system
 * is not used: the web view of the Mac app keeps its drops for files.
 */
export function usePhotoDrag(
  /** Without a place when the photo is dropped where it cannot go. */
  onDrop: (id: string, place?: DropPlace) => void,
  find = placeAt,
) {
  const [ghost, setGhost] = useState<{
    x: number;
    y: number;
    url?: string;
    count: number;
  } | null>(null);
  const drop = useRef(onDrop);
  drop.current = onDrop;
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  function start(
    event: PointerEvent,
    photo: { id: string; url?: string; count: number },
  ) {
    if (event.button !== 0) return;
    stop.current?.();
    // The release then arrives here, also from outside the window.
    event.currentTarget.setPointerCapture(event.pointerId);
    const from = { x: event.clientX, y: event.clientY };
    let dragging = false,
      cancelled = false;
    let target: Target | null | undefined;
    const aim = (next: typeof target) => {
      if (target?.element === next?.element) return;
      target?.element.classList.remove("drop-target");
      next?.element.classList.add("drop-target");
      target = next;
    };
    const hide = () => {
      aim(undefined);
      setGhost(null);
      document.body.classList.remove("dragging-photo");
    };
    const end = () => {
      hide();
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("blur", end);
      window.removeEventListener("keydown", key, true);
      stop.current = null;
    };
    const move = (e: globalThis.PointerEvent) => {
      if (cancelled) return;
      if (
        !dragging &&
        Math.hypot(e.clientX - from.x, e.clientY - from.y) < distance
      )
        return;
      dragging = true;
      document.body.classList.add("dragging-photo");
      setGhost({ x: e.clientX, y: e.clientY, ...photo });
      const next = find(e.clientX, e.clientY);
      // Its own frame is no target for a photo of the spread.
      aim(next?.place.frameId === photo.id ? undefined : next);
    };
    const up = (e: globalThis.PointerEvent) => {
      const dropped = dragging && !cancelled;
      const place = dropped ? find(e.clientX, e.clientY)?.place : undefined;
      if (dragging) {
        // The click that ends a drag selects nothing.
        const ignore = (click: MouseEvent) => {
          click.stopPropagation();
          click.preventDefault();
        };
        window.addEventListener("click", ignore, true);
        setTimeout(() => window.removeEventListener("click", ignore, true));
      }
      end();
      if (dropped) drop.current(photo.id, place);
    };
    const key = (e: KeyboardEvent) => {
      if (!dragging) return;
      e.stopPropagation();
      e.preventDefault();
      // The click of the later release must still be ignored.
      if (e.key !== "Escape") return;
      cancelled = true;
      hide();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", end);
    window.addEventListener("blur", end);
    window.addEventListener("keydown", key, true);
    stop.current = end;
  }

  return {
    start,
    ghost: ghost && (
      <div
        className="drag-ghost"
        aria-hidden
        style={{ left: ghost.x, top: ghost.y }}
      >
        {ghost.url && <img src={ghost.url} alt="" />}
        {ghost.count > 1 && <b>{ghost.count}</b>}
      </div>
    ),
  };
}
