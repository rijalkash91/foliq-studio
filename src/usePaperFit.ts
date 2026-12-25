import { useCallback, useLayoutEffect, useState } from "react";

/** Fit screen paper to the available content box. Print coordinates stay unchanged. */
export function usePaperFit(aspectRatio: number) {
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [room, setRoom] = useState(size);
  const ref = useCallback(
    (node: HTMLDivElement | null) => setElement(node),
    [],
  );
  useLayoutEffect(() => {
    if (!element) return;
    const measure = () => {
      const style = getComputedStyle(element);
      const freeWidth = Math.max(
        0,
        element.clientWidth -
          parseFloat(style.paddingLeft) -
          parseFloat(style.paddingRight),
      );
      const freeHeight = Math.max(
        0,
        element.clientHeight -
          parseFloat(style.paddingTop) -
          parseFloat(style.paddingBottom),
      );
      setRoom((previous) =>
        previous.width === freeWidth && previous.height === freeHeight
          ? previous
          : { width: freeWidth, height: freeHeight },
      );
      const width = Math.min(freeWidth, freeHeight * aspectRatio);
      const height = width / aspectRatio;
      setSize((previous) =>
        Math.abs(previous.width - width) < 0.01 &&
        Math.abs(previous.height - height) < 0.01
          ? previous
          : { width, height },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element, aspectRatio]);
  return { ref, size, room, element };
}
