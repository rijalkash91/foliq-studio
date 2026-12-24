import { useLayoutEffect, useRef } from "react";

/** Between the open spread and the ones beside it, in pixels. */
export const peekGap = 12;

/** Slides the open spread in when it was one beside the last one. */
export function useSlide(
  wrap: HTMLElement | null,
  ids: string[],
  active: string | undefined,
) {
  const last = useRef(active);
  useLayoutEffect(() => {
    const from = ids.indexOf(last.current ?? ""),
      to = ids.indexOf(active ?? "");
    last.current = active;
    const step = to - from;
    if (from < 0 || to < 0 || Math.abs(step) !== 1 || !wrap) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const paper = wrap.querySelector(".album-canvas.active-paper");
    if (!paper) return;
    const way = step * (paper.getBoundingClientRect().width + peekGap);
    for (const element of wrap.children)
      element.animate(
        [{ transform: `translateX(${way}px)` }, { transform: "translateX(0)" }],
        { duration: 240, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" },
      );
  }, [active]);
}
