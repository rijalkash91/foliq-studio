import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
export type Workspace = "essentials" | "studio" | "focus";
export const workspaceNames: Record<Workspace, string> = {
  essentials: "Essentials",
  studio: "Studio",
  focus: "Focus",
};
export default function WorkspacePicker({
  value,
  onChange,
}: {
  value: Workspace;
  onChange: (value: Workspace) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    root.current
      ?.querySelector<HTMLButtonElement>('[aria-checked="true"]')
      ?.focus();
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  return (
    <div
      className="workspace-picker"
      ref={root}
      onKeyDown={(e) => {
        // A closed menu leaves the key to the editor.
        if (open && e.key === "Escape") {
          e.stopPropagation();
          setOpen(false);
          trigger.current?.focus();
        }
        if (open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
          e.preventDefault();
          e.stopPropagation();
          const items = [
            ...root.current!.querySelectorAll<HTMLButtonElement>(
              '[role="menuitemradio"]',
            ),
          ];
          const index = items.indexOf(
            document.activeElement as HTMLButtonElement,
          );
          items[
            (index + (e.key === "ArrowDown" ? 1 : -1) + items.length) %
              items.length
          ]?.focus();
        }
      }}
    >
      <button
        ref={trigger}
        className="workspace-trigger"
        aria-label={`Workspace: ${workspaceNames[value]}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span className={`workspace-diagram ${value}`} aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <span>{workspaceNames[value]}</span>
        <ChevronDown size={13} />
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Choose workspace"
          className="workspace-menu"
        >
          {(["essentials", "studio", "focus"] as const).map((mode) => (
            <button
              key={mode}
              role="menuitemradio"
              aria-checked={mode === value}
              onClick={() => {
                onChange(mode);
                setOpen(false);
                trigger.current?.focus();
              }}
            >
              <span className={`workspace-diagram ${mode}`} aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              <span>
                <b>{workspaceNames[mode]}</b>
                <small>
                  {mode === "essentials"
                    ? "Photos left · spreads below"
                    : mode === "studio"
                      ? "Spreads left · photos below"
                      : "An uninterrupted canvas"}
                </small>
              </span>
              {mode === value && <Check size={15} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
