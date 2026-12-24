import { preflight } from "./model.ts";
import type { Finding, PhotoStatus, Project } from "./model.ts";

export type ExportSettings = {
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
  { spreadIds, ppi, bleed }: ExportSettings,
  availableVersions: Set<string>,
  photos: Record<string, PhotoStatus>,
): ExportCheck {
  const wanted = new Set(spreadIds);
  const findings = preflight(project, availableVersions, photos).filter(
    (f) => !f.spreadId || wanted.has(f.spreadId),
  );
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

/** Says why nothing was exported. */
export function whyBlocked(project: Project, errors: Finding[]): string {
  const [first] = errors,
    place = placeOf(project, first),
    more = errors.length - 1;
  return `Nothing was exported. ${place && `${place}: `}${first.detail}${
    more ? ` ${more} more in Preflight.` : ""
  }`;
}
