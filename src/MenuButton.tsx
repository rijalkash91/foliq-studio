import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

export type MenuItem = {
  label: string;
  detail: string;
  disabled?: boolean;
  onChoose: () => void;
};

/** A button with a small menu that the arrow keys and Escape work in. */
export default function MenuButton({
  label,
  menuLabel = label,
  title,
  className,
  menuClassName,
  disabled,
  note,
  items,
  children,
}: {
  label: string;
  menuLabel?: string;
  title?: string;
  className: string;
  menuClassName: string;
  disabled: boolean;
  /** A line above the choices. */
  note?: string;
  items: MenuItem[];
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null);
  const choices = () => [
    ...root.current!.querySelectorAll<HTMLButtonElement>(
      '[role="menuitem"]:not(:disabled)',
    ),
  ];
  useEffect(() => {
    if (!open) return;
    choices()[0]?.focus();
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
      className="menu-button"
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
          const all = choices();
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
        className={className}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        title={title}
        disabled={disabled}
        onClick={() => setOpen(!open)}
      >
        {children}
      </button>
      {open && (
        <div role="menu" aria-label={menuLabel} className={menuClassName}>
          {note && <p>{note}</p>}
          {items.map((item) => (
            <button
              key={item.label + item.detail}
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                setOpen(false);
                trigger.current?.focus();
                item.onChoose();
              }}
            >
              <b>{item.label}</b>
              <small>{item.detail}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
