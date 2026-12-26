import { useEffect, useRef, useState } from "react";
import type { PointerEvent, ReactNode } from "react";
import { sizedUrl } from "./photos.ts";

/** Where a photo is dropped: a spread, and a frame when it is over one. */
export type DropPlace = {
  spreadId?: string;
  frameId?: string;
  /** For a spread that is dragged: behind this one instead of in front. */
  after?: boolean;
};

type Target = {
  element: Element;
  place: DropPlace;
  /** It cannot go here, so the place is not shown as one. */
  refused?: boolean;
  /** The photo does not suit this frame: only with Control held. */
  misfit?: boolean;
  /** The class that shows the place, if it is not the whole element. */
  mark?: string;
};

const distance = 5;

/** The click that ends a drag, which comes right after it, selects nothing. */
export function ignoreClick() {
  const ignore = (click: MouseEvent) => {
    click.stopPropagation();
    click.preventDefault();
  };
  const heed = () => {
    window.removeEventListener("click", ignore, true);
    window.removeEventListener("pointerdown", heed, true);
  };
  window.addEventListener("click", ignore, true);
  setTimeout(heed);
  // The timer can be late, and the next press is another click.
  window.addEventListener("pointerdown", heed, true);
}

/** What opens the next spread while a photo is held beside the open one. */
export type Turning = {
  /** Opens the next (1) or previous (-1) spread. */
  turn: (step: 1 | -1) => void;
  /** Nothing was dropped: opens the spread again that the photo came from. */
  back: (id: string) => void;
};
/** How long a photo is held there before the spread changes, and the next one. */
const firstTurn = 450,
  nextTurn = 1000;

/** The side of the open spread that the pointer is beside, or 0. */
function sideAt(x: number, y: number): -1 | 0 | 1 {
  const stage = document
    .querySelector(".canvas-stage")
    ?.getBoundingClientRect();
  const wrap = document.querySelector(".canvas-stage .canvas-wrap");
  const paper = wrap?.querySelector<HTMLElement>(".active-paper");
  if (!stage || !wrap || !paper || y < stage.top) return 0;
  // A zoomed spread has no room beside it.
  if (wrap.classList.contains("zoomed")) return 0;
  // Beyond the window counts when nothing lies between it and the canvas.
  if (x < stage.left && stage.left > 1) return 0;
  if (x > stage.right && stage.right < window.innerWidth - 1) return 0;
  // The layout bar and what is below it are not beside the paper.
  const box = wrap.getBoundingClientRect();
  if (y > box.bottom) return 0;
  // Where the paper comes to rest, also while a spread still slides in.
  const middle = box.left + box.width / 2,
    half = paper.offsetWidth / 2;
  // Some room at the ends also when the paper is as wide as the canvas.
  const edge = 24;
  if (x < Math.max(middle - half, stage.left + edge)) return -1;
  if (x > Math.min(middle + half, stage.right - edge)) return 1;
  return 0;
}

/** The open spread, one of its frames or a spread in the spread panel. */
export function placeAt(x: number, y: number): Target | null | undefined {
  const under = document.elementFromPoint(x, y);
  const canvas = under?.closest(".album-canvas.interactive");
  if (canvas) {
    const frame = under!.closest<HTMLElement>(".photo-frame");
    return { element: frame ?? canvas, place: { frameId: frame?.dataset.id } };
  }
  const thumb = under?.closest<HTMLElement>(".spread-thumb");
  return thumb && { element: thumb, place: { spreadId: thumb.dataset.id } };
}

/** The gap between two spreads of the spread panel that is nearest. */
export function gapAt(x: number, y: number): Target | undefined {
  const list = document.querySelector(".spread-list");
  const box = list?.getBoundingClientRect();
  if (!list || !box) return;
  if (x < box.left || x > box.right || y < box.top || y > box.bottom) return;
  const down = getComputedStyle(list).flexDirection === "column";
  const thumbs = [...list.querySelectorAll<HTMLElement>(".spread-thumb")];
  const next = thumbs.find((thumb) => {
    const r = thumb.getBoundingClientRect();
    return down ? y < r.top + r.height / 2 : x < r.left + r.width / 2;
  });
  const element = next ?? thumbs.at(-1);
  if (!element) return;
  return {
    element,
    place: { spreadId: element.dataset.id, after: !next },
    mark: next ? "insert-before" : "insert-after",
  };
}

/** The gap beside the card of the storyboard that is nearest. */
export function cardGapAt(x: number, y: number): Target | undefined {
  const grid = document.querySelector(".storyboard-grid");
  const box = grid?.getBoundingClientRect();
  const room = 25;
  if (!grid || !box || x < box.left - room || x > box.right + room) return;
  if (y < box.top - room || y > box.bottom + room) return;
  let element: HTMLElement | undefined,
    after = false,
    nearest = Infinity;
  for (const card of grid.querySelectorAll<HTMLElement>(".story-card")) {
    const r = card.getBoundingClientRect();
    const far = Math.hypot(
      Math.max(r.left - x, 0, x - r.right),
      Math.max(r.top - y, 0, y - r.bottom),
    );
    if (far >= nearest) continue;
    nearest = far;
    element = card;
    after = x > r.left + r.width / 2;
  }
  return (
    element && {
      element,
      place: { spreadId: element.dataset.id, after },
      mark: after ? "insert-after" : "insert-before",
    }
  );
}

/**
 * Scrolls the spread panel or the storyboard when the pointer is near one of
 * its ends.
 */
function scrollSpreads(x: number, y: number) {
  const list =
    document.querySelector(".spread-list") ??
    document.querySelector(".storyboard-grid")?.closest(".content-view");
  const box = list?.getBoundingClientRect();
  if (!list || !box?.width || !box.height) return;
  if (x < box.left || x > box.right || y < box.top || y > box.bottom) return;
  const edge = 45,
    step = 9;
  const by = (at: number, from: number, to: number) =>
    at - from < edge ? -step : to - at < edge ? step : 0;
  // Along the panel only; the other way it can overflow by a few pixels.
  if (
    list.scrollWidth - list.clientWidth >
    list.scrollHeight - list.clientHeight
  )
    list.scrollLeft += by(x, box.left, box.right);
  else list.scrollTop += by(y, box.top, box.bottom);
}

/**
 * Drags photos of the library or the spread, and spreads, with the pointer. The
 * drag and drop of the system is not used: the web view of the Mac app keeps its
 * drops for files.
 */
export function usePhotoDrag(
  /** Without a place when the photo is dropped where it cannot go. */
  onDrop: (id: string, place?: DropPlace, misfit?: boolean) => void,
  find: (x: number, y: number, id: string) => Target | null | undefined = (
    x,
    y,
  ) => placeAt(x, y),
  turning?: Turning,
) {
  const [ghost, setGhost] = useState<{
    x: number;
    y: number;
    url?: string;
    count: number;
    /** Shown instead of a photo. */
    content?: ReactNode;
    misfit: boolean;
  } | null>(null);
  const drop = useRef(onDrop);
  drop.current = onDrop;
  // The open spread can change during a drag.
  const latest = useRef({ find, turning });
  latest.current = { find, turning };
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  function start(
    event: PointerEvent,
    photo: { id: string; url?: string; count: number; content?: ReactNode },
  ) {
    if (event.button !== 0) return;
    stop.current?.();
    // The release then arrives here, also from outside the window.
    event.currentTarget.setPointerCapture(event.pointerId);
    const from = { x: event.clientX, y: event.clientY };
    let dragging = false,
      cancelled = false;
    let anyway = event.ctrlKey;
    let target: Target | null | undefined;
    const aim = (next: typeof target) => {
      if (
        target?.element === next?.element &&
        target?.mark === next?.mark &&
        !target?.misfit === !next?.misfit
      )
        return;
      target?.element.classList.remove(target.mark ?? "drop-target", "misfit");
      next?.element.classList.add(next.mark ?? "drop-target");
      next?.element.classList.toggle("misfit", !!next.misfit);
      target = next;
      setGhost((ghost) => ghost && { ...ghost, misfit: !!next?.misfit });
    };
    let at = from;
    const spot = () => {
      // A spread that slides in passes below the pointer; it is no place yet.
      if (latest.current.turning && sideAt(at.x, at.y)) return;
      const next = latest.current.find(at.x, at.y, photo.id);
      return next && { ...next, misfit: next.misfit && !anyway };
    };
    const look = () => {
      const next = spot();
      aim(next?.refused ? undefined : next);
    };
    let side: -1 | 0 | 1 = 0,
      turnAt = 0,
      turned = false;
    const root = document.documentElement;
    const turn = () => {
      const now = performance.now(),
        next = sideAt(at.x, at.y);
      if (next !== side) turnAt = now + firstTurn;
      side = next;
      if (!side || now < turnAt) return;
      turnAt = now + nextTurn;
      // The pressed photo goes away with its spread, and its capture with it.
      if (!turned) root.setPointerCapture(event.pointerId);
      turned = true;
      latest.current.turning?.turn(side);
    };
    const back = () => {
      if (turned) latest.current.turning?.back(photo.id);
      turned = false;
    };
    // Also while the pointer rests at the end of the panel.
    const scrolling = setInterval(() => {
      if (!dragging || cancelled) return;
      scrollSpreads(at.x, at.y);
      if (latest.current.turning) turn();
      look();
    }, 16);
    const hide = () => {
      aim(undefined);
      setGhost(null);
      document.body.classList.remove("dragging-photo");
    };
    const end = () => {
      hide();
      clearInterval(scrolling);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", lost);
      window.removeEventListener("blur", lost);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("keyup", key, true);
      window.removeEventListener("contextmenu", menu, true);
      stop.current = null;
    };
    const lost = () => {
      end();
      back();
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
      anyway = e.ctrlKey;
      setGhost({
        x: e.clientX,
        y: e.clientY,
        ...photo,
        misfit: !!target?.misfit,
      });
      at = { x: e.clientX, y: e.clientY };
      look();
    };
    const up = (e: globalThis.PointerEvent) => {
      const dropped = dragging && !cancelled;
      at = { x: e.clientX, y: e.clientY };
      anyway = e.ctrlKey;
      const place = dropped ? spot() : undefined;
      if (dragging) {
        ignoreClick();
      }
      end();
      if (dropped) drop.current(photo.id, place?.place, place?.misfit);
    };
    const key = (e: KeyboardEvent) => {
      if (!dragging) return;
      e.stopPropagation();
      e.preventDefault();
      if (cancelled) return;
      if (e.key === "Control") {
        anyway = e.type === "keydown";
        look();
      }
      // The click of the later release must still be ignored.
      if (e.key !== "Escape") return;
      cancelled = true;
      hide();
      back();
    };
    // On a Mac, pressing with Control held asks for a menu.
    const menu = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", lost);
    window.addEventListener("blur", lost);
    window.addEventListener("keydown", key, true);
    window.addEventListener("keyup", key, true);
    window.addEventListener("contextmenu", menu, true);
    stop.current = end;
  }

  return {
    start,
    ghost: ghost && (
      <div
        className={`drag-ghost ${ghost.misfit ? "misfit" : ""}`}
        aria-hidden
        style={{ left: ghost.x, top: ghost.y }}
      >
        {ghost.content}
        {ghost.url && <img src={sizedUrl(ghost.url, "small")} alt="" />}
        {ghost.count > 1 && <b>{ghost.count}</b>}
        {ghost.misfit && <small>Hold Control to place anyway</small>}
      </div>
    ),
  };
}
