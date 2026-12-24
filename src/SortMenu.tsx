import { useEffect, useRef, useState } from "react";
import { ArrowDownUp } from "lucide-react";
import type { SortBy } from "./sort.ts";

const choices: [string, string, SortBy, boolean][] = [
  ["Capture time", "Earliest first", "captured", false],
  ["Capture time", "Latest first", "captured", true],
  ["File name", "A to Z", "filename", false],
  ["File name", "Z to A", "filename", true],
];

export default function SortMenu({
  disabled,
  spreads,
  onSort,
}: {
  disabled: boolean;
  /** How many spreads are sorted together. */
  spreads: number;
  onSort: (by: SortBy, reverse: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null);
  const items = () => [
    ...root.current!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
  ];
  useEffect(() => {
    if (!open) return;
    items()[0]?.focus();
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);
  return (
    <div
      className="sort-picker"
      ref={root}
      onKeyDown={(e) => {
        // A closed menu leaves the keys to the editor.
        if (!open) return;
        if (e.key === "Escape") {
          e.stopPropagation();
          setOpen(false);
          trigger.current?.focus();
        }
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          e.stopPropagation();
          const all = items();
          const index = all.indexOf(
            document.activeElement as HTMLButtonElement,
          );
          all[
            (index + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length
          ]?.focus();
        }
      }}
    >
      <button
        ref={trigger}
        className="toolbar-text"
        aria-label="Sort photos"
        aria-haspopup="menu"
        aria-expanded={open}
        title={
          spreads > 1
            ? `Sort the photos across the ${spreads} selected spreads. The layouts stay.`
            : "Sort the photos of this spread. The layout stays."
        }
        disabled={disabled}
        onClick={() => setOpen(!open)}
      >
        <ArrowDownUp size={16} />
        <span>Sort</span>
      </button>
      {open && (
        <div role="menu" aria-label="Sort photos" className="sort-menu">
          {spreads > 1 && <p>Across {spreads} selected spreads</p>}
          {choices.map(([label, detail, by, reverse]) => (
            <button
              key={label + detail}
              role="menuitem"
              onClick={() => {
                setOpen(false);
                trigger.current?.focus();
                onSort(by, reverse);
              }}
            >
              <b>{label}</b>
              <small>{detail}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
