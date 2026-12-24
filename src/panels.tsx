import { useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, PointerEvent } from "react";
import type { Workspace } from "./WorkspacePicker";

type Side = "left" | "bottom";
type Sizes = Partial<Record<Workspace, Partial<Record<Side, number>>>>;

const key = "foliq-panels";
const sides: Side[] = ["left", "bottom"];
/** The smallest panel, and what the rest of the window keeps, in pixels. */
const limits = {
  essentials: { left: [200, 700], bottom: [150, 480] },
  studio: { left: [140, 960], bottom: [150, 480] },
} as const;

function stored(): Sizes {
  const sizes: Sizes = {};
  try {
    const value = JSON.parse(localStorage.getItem(key) || "{}");
    for (const workspace of ["essentials", "studio"] as const)
      for (const side of sides) {
        const size = value?.[workspace]?.[side];
        if (Number.isFinite(size))
          sizes[workspace] = { ...sizes[workspace], [side]: size };
      }
  } catch {
    // The usual sizes then.
  }
  return sizes;
}

/**
 * The panel at the left and the one at the bottom, with a size of their own in
 * each workspace. Without one they follow the window, as the style sheet says.
 */
export function usePanels(workspace: Workspace) {
  const [sizes, setSizes] = useState(stored);
  const body = useRef<HTMLDivElement>(null);
  const limit = workspace === "focus" ? undefined : limits[workspace];
  const own = sizes[workspace];

  // The window can become smaller later, so the style sheet limits it again.
  const css = (side: Side, size: number) => {
    const [least, rest] = limit![side];
    const all = side === "left" ? "100vw" : "100vh";
    return `clamp(${least}px, ${size}px, max(${least}px, ${all} - ${rest}px))`;
  };
  const style: Record<string, string> = {};
  if (limit)
    for (const side of sides)
      if (own?.[side] !== undefined)
        style[`--${side}-size`] = css(side, own[side]);

  /** Without a size the panel follows the window again. */
  function keep(side: Side, size?: number) {
    const next = { ...sizes, [workspace]: { ...own, [side]: size } };
    localStorage.setItem(key, JSON.stringify(next));
    setSizes(next);
  }

  function handle(side: Side, label: string) {
    if (!limit) return null;
    const [least, rest] = limit[side];
    const across = side === "left";
    const most = () =>
      Math.max(least, (across ? innerWidth : innerHeight) - rest);
    const fit = (size: number) =>
      Math.round(Math.min(most(), Math.max(least, size)));
    const now = () => {
      const tracks = getComputedStyle(body.current!);
      return across
        ? parseFloat(tracks.gridTemplateColumns)
        : parseFloat(tracks.gridTemplateRows.split(" ").at(-1)!);
    };
    const start = (e: PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      // Selects no text while it is dragged.
      e.preventDefault();
      const element = e.currentTarget;
      element.setPointerCapture(e.pointerId);
      const from = across ? e.clientX : e.clientY;
      const size = now();
      let next: number | undefined;
      const move = (e: globalThis.PointerEvent) => {
        const by = across ? e.clientX - from : from - e.clientY;
        if (next === undefined && Math.abs(by) < 3) return;
        next = fit(size + by);
        // Drawing the whole album for every pixel would be slow.
        body.current?.style.setProperty(`--${side}-size`, css(side, next));
        body.current?.setAttribute(`data-${side}`, "");
        element.classList.add("dragging");
      };
      const end = () => {
        element.classList.remove("dragging");
        element.removeEventListener("pointermove", move);
        element.removeEventListener("pointerup", end);
        element.removeEventListener("pointercancel", end);
        if (next !== undefined) keep(side, next);
      };
      element.addEventListener("pointermove", move);
      element.addEventListener("pointerup", end);
      element.addEventListener("pointercancel", end);
    };
    const press = (e: KeyboardEvent) => {
      const by = (
        across
          ? { ArrowLeft: -16, ArrowRight: 16 }
          : { ArrowUp: 16, ArrowDown: -16 }
      )[e.key as never] as number | undefined;
      if (!by || e.metaKey || e.ctrlKey || e.altKey) return;
      // The arrows would also go to another spread or layout.
      e.preventDefault();
      e.stopPropagation();
      keep(side, fit(now() + by));
    };
    return (
      <div
        className={`panel-handle ${side}`}
        role="separator"
        tabIndex={0}
        aria-orientation={across ? "vertical" : "horizontal"}
        aria-label={label}
        aria-valuemin={least}
        aria-valuemax={most()}
        aria-valuenow={own?.[side] === undefined ? least : fit(own[side])}
        aria-valuetext={own?.[side] === undefined ? "Usual size" : undefined}
        title="Drag to resize. Double-click for the usual size."
        onPointerDown={start}
        onDoubleClick={() => keep(side)}
        onKeyDown={press}
      />
    );
  }

  return {
    /** For the element whose tracks are the panels. */
    tracks: {
      ref: body,
      style: style as CSSProperties,
      "data-left": style["--left-size"] && "",
      "data-bottom": style["--bottom-size"] && "",
    },
    handle,
  };
}
