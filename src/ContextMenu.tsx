import { Fragment, useLayoutEffect, useRef, useState } from "react";

export type Command = {
  label: string;
  /** The key that does the same. */
  keys?: string;
  /** Why it cannot be used now. */
  refused?: string | false;
  run: () => void;
};

/** What a right click offers, in groups. Arrows, Enter and Escape work in it. */
export default function ContextMenu({
  label,
  x,
  y,
  groups,
  onClose,
}: {
  label: string;
  x: number;
  y: number;
  groups: Command[][];
  onClose: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ x, y });
  const choices = () => [
    ...menu.current!.querySelectorAll<HTMLButtonElement>(
      "button:not(:disabled)",
    ),
  ];
  useLayoutEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const { width, height } = menu.current!.getBoundingClientRect();
    setAt({
      x: Math.max(8, Math.min(x, window.innerWidth - width - 8)),
      y: Math.max(8, Math.min(y, window.innerHeight - height - 8)),
    });
    const own = menu.current!;
    own.focus();
    // The focus goes back, unless the command put it somewhere else.
    return () => {
      if (own.contains(document.activeElement))
        before?.focus({ preventScroll: true });
    };
  }, []);
  return (
    <div
      className="context-backdrop"
      onClick={onClose}
      onContextMenu={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" || e.key === "Tab") {
          e.preventDefault();
          onClose();
        }
        const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
        if (!step) return;
        e.preventDefault();
        const all = choices();
        const index = all.indexOf(document.activeElement as HTMLButtonElement);
        all[
          index < 0
            ? step > 0
              ? 0
              : all.length - 1
            : (index + step + all.length) % all.length
        ]?.focus();
      }}
    >
      <div
        ref={menu}
        role="menu"
        tabIndex={-1}
        aria-label={label}
        className="page-context"
        style={{ left: at.x, top: at.y }}
      >
        {groups
          .filter((group) => group.length)
          .map((group, i) => (
            <Fragment key={group[0].label}>
              {i > 0 && <hr />}
              {group.map(({ label, keys, refused, run }) => (
                <button
                  key={label}
                  role="menuitem"
                  disabled={!!refused}
                  title={refused || undefined}
                  onClick={(e) => {
                    e.stopPropagation();
                    onClose();
                    run();
                  }}
                >
                  {label}
                  {keys && <kbd aria-hidden>{keys}</kbd>}
                </button>
              ))}
            </Fragment>
          ))}
      </div>
    </div>
  );
}
