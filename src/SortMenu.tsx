import { ArrowDownUp } from "lucide-react";
import MenuButton from "./MenuButton.tsx";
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
  return (
    <MenuButton
      label="Sort photos"
      title={
        spreads > 1
          ? `Sort the photos across the ${spreads} selected spreads. The layouts stay.`
          : "Sort the photos of this spread. The layout stays."
      }
      className="toolbar-text"
      menuClassName="sort-menu"
      disabled={disabled}
      note={spreads > 1 ? `Across ${spreads} selected spreads` : undefined}
      items={choices.map(([label, detail, by, reverse]) => ({
        label,
        detail,
        onChoose: () => onSort(by, reverse),
      }))}
    >
      <ArrowDownUp size={16} />
      <span>Sort</span>
    </MenuButton>
  );
}
