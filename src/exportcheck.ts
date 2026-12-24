import { preflight } from "./model.ts";
import type { Finding, PhotoStatus, Project } from "./model.ts";

export type ExportSettings = {
  kind: "proof" | "print";
  /** The spreads to export, in any order. */
  spreadIds: string[];
  ppi: number;
  bleed: boolean;
};
export type ExportCheck = {
  findings: Finding[];
  errors: Finding[];
  warnings: Finding[];
  /**
   * Stands for exactly this result: the revision, the settings and everything
   * that was found. Agreeing to export counts only while it stays the same.
   */
  key: string;
};

/** Preflight for what is about to be exported, and nothing else. */
export function checkExport(
  project: Project,
  { kind, spreadIds, ppi, bleed }: ExportSettings,
  availableVersions: Set<string>,
  photos: Record<string, PhotoStatus>,
  /** What only matters for this kind of export. */
  more: Finding[] = [],
): ExportCheck {
  const wanted = new Set(spreadIds);
  // For print, low resolution means below what is about to be printed.
  const target = kind === "print" ? { ...project, targetPpi: ppi } : project;
  const findings = [
    ...preflight(target, availableVersions, photos),
    ...more,
  ].filter((f) => !f.spreadId || wanted.has(f.spreadId));
  const scope = project.spreads.filter((s) => wanted.has(s.id));
  if (project.spreads.length && !scope.length)
    findings.push({
      id: "no-scope",
      level: "error",
      title: "Nothing to export",
      detail: "Choose a spread of this album.",
    });
  return {
    findings,
    errors: findings.filter((f) => f.level === "error"),
    warnings: findings.filter((f) => f.level === "warning"),
    key: JSON.stringify([
      kind,
      project.id,
      project.revision,
      scope.map((s) => s.id),
      ppi,
      bleed,
      findings.map((f) => [f.id, f.title]),
    ]),
  };
}

/** Where a finding is, as people count: “Spread 3, photo 2”. */
export function placeOf(project: Project, finding: Finding): string {
  const index = project.spreads.findIndex((s) => s.id === finding.spreadId);
  if (index < 0) return "";
  const photo = project.spreads[index].frames.findIndex(
    (f) => f.id === finding.frameId,
  );
  return `Spread ${index + 1}${photo < 0 ? "" : `, photo ${photo + 1}`}`;
}

const kinds: Record<string, string> = {
  ppi: "low resolution",
  color: "without a color profile",
  bleed: "with a stretched edge in the bleed",
  review: "retouched, crop not reviewed",
  empty: "empty",
};
/** The warnings in a few words: “3 low resolution (spread 2, 5)”. */
export function sumUp(project: Project, warnings: Finding[]): string {
  const groups = new Map<string, Finding[]>();
  for (const f of warnings) {
    const kind = f.id.split("-")[0];
    groups.set(kind, [...(groups.get(kind) ?? []), f]);
  }
  return [...groups]
    .map(([kind, found]) => {
      const spreads = [
        ...new Set(
          found.map(
            (f) => project.spreads.findIndex((s) => s.id === f.spreadId) + 1,
          ),
        ),
      ];
      return `${found.length} ${kinds[kind] ?? found[0].title}${
        spreads.length < 5 ? ` (spread ${spreads.join(", ")})` : ""
      }`;
    })
    .join(" · ");
}

/** Says why nothing was exported. */
export function whyBlocked(project: Project, errors: Finding[]): string {
  const [first] = errors,
    place = placeOf(project, first),
    more = errors.length - 1;
  return `Nothing was exported. ${place && `${place}: `}${first.detail}${
    more ? ` ${more} more in Preflight.` : ""
  }`;
}
