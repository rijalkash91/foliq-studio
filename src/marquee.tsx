import { useEffect, useRef, useState } from "react";
import { ignoreClick } from "./photodrag";
import { boxBetween, marquee, pickFor, touches } from "./selection";
import type { Box, Region } from "./selection";

/** Each region, what scrolls in it, and what can be selected there. */
const regions: [Region, string, string, string][] = [
  ["library", ".asset-panel", ".photo-grid", ".asset-tile"],
  ["spreads", ".filmstrip", ".spread-list", ".spread-thumb"],
  [
    "canvas",
    ".canvas-stage",
    ".canvas-stage",
    ".album-canvas.interactive .photo-frame",
  ],
  ["storyboard", ".content-view", ".content-view", ".story-card"],
];

/** Controls, and the parts that act on the selection, keep it. */
export const isEmptyArea = (target: EventTarget | null) =>
  target instanceof Element &&
  !!target.closest(".app") &&
  !target.closest(
    'button,a,input,textarea,select,label,summary,[role="button"],[role="menu"],[role="dialog"],.app-header,.layout-bar,.stage-tools,.story-card,.transform-box,.inspector,.toast,.context-backdrop,.modal-backdrop',
  );

export const menuIsOpen = () =>
  [...document.querySelectorAll('[role="menu"]')].some(
    (m) => !m.closest("details:not([open])"),
  );

/** How far a press moves before it is no click any more. */
const distance = 5;
/** How near an end of a list it starts to scroll, and how fast. */
const edge = 32,
  slowest = 0.25,
  fastest = 1.6;

/**
 * Selects what a rectangle touches that is drawn from an empty area. Until the
 * release only attributes on the elements show it: the app draws nothing again,
 * and nothing is left when it is cancelled.
 */
export function Marquee({
  mac,
  enabled,
  selected,
  onSelect,
}: {
  mac: boolean;
  enabled: boolean;
  selected: (region: Region) => string[];
  onSelect: (region: Region, ids: string[]) => void;
}) {
  const [box, setBox] = useState<Box | null>(null);
  const latest = useRef({ selected, onSelect });
  latest.current = { selected, onSelect };

  useEffect(() => {
    if (!enabled) return;
    let stop: (() => void) | undefined;
    const down = (press: globalThis.PointerEvent) => {
      stop?.();
      const target = press.target as Element;
      if (press.button !== 0 || !press.isPrimary || menuIsOpen()) return;
      // Control asks for the menu there.
      if (mac && press.ctrlKey) return;
      // Between two spreads a click adds one, and leaves no other room.
      if (!isEmptyArea(target) && !target.closest?.(".spread-gap")) return;
      const found = regions.find(([, area]) => target.closest(area));
      if (!found) return;
      const [region, area, inside, items] = found;
      const panel = target.closest(area)!;
      const list = panel.matches(inside) ? panel : panel.querySelector(inside);
      if (!list) return;
      const view = () => {
        const r = list.getBoundingClientRect();
        const left = r.left + list.clientLeft,
          top = r.top + list.clientTop;
        return {
          left,
          top,
          right: left + list.clientWidth,
          bottom: top + list.clientHeight,
        };
      };
      const start = view();
      // A scroll bar.
      if (
        target === list &&
        (press.clientX > start.right || press.clientY > start.bottom)
      )
        return;

      const how = pickFor(press, mac);
      const before = latest.current.selected(region);
      const from = { x: press.clientX, y: press.clientY };
      let at = from,
        dragging = false,
        frame = 0,
        then = 0;
      let all: { element: HTMLElement; id: string; box: Box }[] = [];
      let origin = from,
        ids = before,
        shown = "";
      // Only what is in view counts, so the ends are the ends of the list.
      const within = ({ x, y }: typeof from, v: Box) => ({
        x: Math.min(Math.max(x, v.left), v.right),
        y: Math.min(Math.max(y, v.top), v.bottom),
      });
      const inList = (p: typeof from) => ({
        x: p.x + list.scrollLeft,
        y: p.y + list.scrollTop,
      });
      const draw = () => {
        const v = view();
        const area = boxBetween(origin, inList(within(at, v)));
        const hits = all.filter((item) => touches(area, item.box));
        const key = hits.map((item) => item.id).join();
        if (key !== shown) {
          shown = key;
          ids = marquee(
            before,
            hits.map((item) => item.id),
            how,
          );
          mark();
        }
        // The part of it that is in view.
        setBox({
          left: Math.max(area.left - list.scrollLeft, v.left),
          top: Math.max(area.top - list.scrollTop, v.top),
          right: Math.min(area.right - list.scrollLeft, v.right),
          bottom: Math.min(area.bottom - list.scrollTop, v.bottom),
        });
      };
      const mark = () => {
        const now = new Set(ids),
          was = new Set(before);
        for (const { element, id } of all)
          if (now.has(id) === was.has(id)) delete element.dataset.marquee;
          else element.dataset.marquee = now.has(id) ? "in" : "out";
      };
      /** At an end of the list it goes on, but only the way the pointer went. */
      const scroll = (past: number) => {
        const v = view();
        const by = (at: number, from: number, low: number, high: number) => {
          const deep =
            at < from - distance && at < low + edge
              ? at - low - edge
              : at > from + distance && at > high - edge
                ? at - high + edge
                : 0;
          const speed = Math.min(
            fastest,
            slowest + (Math.abs(deep) / edge) * 0.4,
          );
          return deep && Math.sign(deep) * speed * past;
        };
        const x = by(at.x, from.x, v.left, v.right),
          y = by(at.y, from.y, v.top, v.bottom);
        if (x && list.scrollWidth > list.clientWidth) list.scrollLeft += x;
        if (y && list.scrollHeight > list.clientHeight) list.scrollTop += y;
      };
      const step = (now: number) => {
        // The spread stays where it is.
        if (region !== "canvas") scroll(Math.min(now - then, 50));
        then = now;
        draw();
        frame = requestAnimationFrame(step);
      };
      const begin = () => {
        dragging = true;
        // Also a release outside the window then arrives here.
        try {
          panel.setPointerCapture(press.pointerId);
        } catch {
          // The pointer is gone already; its release or loss still comes.
        }
        panel.addEventListener("lostpointercapture", end);
        origin = inList(within(from, view()));
        all = [...panel.querySelectorAll<HTMLElement>(items)].map((element) => {
          const r = element.getBoundingClientRect();
          return {
            element,
            id: element.dataset.id!,
            box: {
              left: r.left + list.scrollLeft,
              right: r.right + list.scrollLeft,
              top: r.top + list.scrollTop,
              bottom: r.bottom + list.scrollTop,
            },
          };
        });
        // What was selected goes when nothing is touched yet.
        ids = marquee(before, [], how);
        mark();
        document.body.classList.add("drawing-marquee");
        then = performance.now();
        frame = requestAnimationFrame(step);
      };
      const move = (e: globalThis.PointerEvent) => {
        if (e.pointerId !== press.pointerId) return;
        at = { x: e.clientX, y: e.clientY };
        if (!dragging && Math.hypot(at.x - from.x, at.y - from.y) >= distance)
          begin();
      };
      const up = (e: globalThis.PointerEvent) => {
        if (e.pointerId !== press.pointerId) return;
        const drawn = dragging;
        if (drawn) {
          at = { x: e.clientX, y: e.clientY };
          draw();
          ignoreClick();
        }
        end();
        if (drawn) latest.current.onSelect(region, ids);
      };
      const key = (e: KeyboardEvent) => {
        if (!dragging) return;
        e.stopPropagation();
        e.preventDefault();
        if (e.key !== "Escape" || e.type !== "keydown") return;
        end();
        // The button is still down; its click later does nothing either.
        const release = () => {
          window.removeEventListener("pointerup", release, true);
          ignoreClick();
        };
        window.addEventListener("pointerup", release, true);
      };
      const noText = (e: Event) => e.preventDefault();
      const end = () => {
        cancelAnimationFrame(frame);
        for (const { element } of all) delete element.dataset.marquee;
        setBox(null);
        document.body.classList.remove("drawing-marquee");
        panel.removeEventListener("lostpointercapture", end);
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", end);
        window.removeEventListener("blur", end);
        window.removeEventListener("keydown", key, true);
        window.removeEventListener("keyup", key, true);
        window.removeEventListener("selectstart", noText);
        stop = undefined;
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", end);
      window.addEventListener("blur", end);
      window.addEventListener("keydown", key, true);
      window.addEventListener("keyup", key, true);
      window.addEventListener("selectstart", noText);
      stop = end;
    };
    window.addEventListener("pointerdown", down);
    return () => {
      window.removeEventListener("pointerdown", down);
      stop?.();
    };
  }, [enabled, mac]);

  return (
    box && (
      <div
        className="marquee"
        aria-hidden
        style={{
          left: box.left,
          top: box.top,
          width: Math.max(0, box.right - box.left),
          height: Math.max(0, box.bottom - box.top),
        }}
      />
    )
  );
}
