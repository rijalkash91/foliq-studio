import { readingOrder } from "./sort.ts";
import { additionalLayoutRects, layoutPresets } from "./layouts.ts";
import { firstRatioLayout, ratioLayouts } from "./ratiolayout.ts";

export type Crop = { x: number; y: number; width: number; height: number };
export type Rect = { x: number; y: number; width: number; height: number };
export type Asset = {
  id: string;
  version: string;
  filename: string;
  path: string;
  width: number;
  height: number;
  bytes: number;
  fingerprint: string;
  source?: string;
  review: boolean;
};
export type Frame = Rect & {
  id: string;
  assetId: string;
  crop: Crop;
  /** Put here by hand: other layouts keep its place in the reading order. */
  pinned?: true;
};
export type Spread = {
  id: string;
  title: string;
  side: "spread" | "opening" | "closing";
  layout: number;
  locked: boolean;
  background: string;
  /** Arranged by hand: only choosing a layout may move its photos. */
  custom?: true;
  frames: Frame[];
};
export type Project = {
  schemaVersion: 1;
  id: string;
  name: string;
  client: string;
  pageWidth: number;
  pageHeight: number;
  /** No longer used. Kept so that every version can read the file. */
  bleed: number;
  safeZone: number;
  targetPpi: number;
  fold: "avoid" | "across";
  revision: number;
  updatedAt: string;
  assets: Asset[];
  spreads: Spread[];
};
export type Snapshot = { project: Project; past: Project[]; future: Project[] };
/** How a linked photograph was last found on disk. */
export type PhotoStatus = "ready" | "missing" | "changed" | "unreadable";
export type Finding = {
  id: string;
  level: "error" | "warning" | "info";
  title: string;
  detail: string;
  spreadId?: string;
  frameId?: string;
};
export const uid = () => crypto.randomUUID();
export const clamp = (n: number, min: number, max: number) =>
  Math.max(min, Math.min(max, n));
export function fitCrop(
  asset: Pick<Asset, "width" | "height">,
  rect: Rect,
  project: Pick<Project, "pageWidth" | "pageHeight">,
): Crop {
  const ratio =
    (rect.width * project.pageWidth * 2) / (rect.height * project.pageHeight);
  const sourceRatio = asset.width / asset.height;
  const width = Math.min(1, ratio / sourceRatio),
    height = Math.min(1, sourceRatio / ratio);
  return { x: (1 - width) / 2, y: (1 - height) / 2, width, height };
}
export function zoomCrop(
  asset: Asset,
  frame: Frame,
  project: Project,
  zoom: number,
): Crop {
  const fit = fitCrop(asset, frame, project);
  const width = fit.width / zoom,
    height = fit.height / zoom;
  return {
    width,
    height,
    x: clamp(frame.crop.x + frame.crop.width / 2 - width / 2, 0, 1 - width),
    y: clamp(frame.crop.y + frame.crop.height / 2 - height / 2, 0, 1 - height),
  };
}
export function layoutRects(
  count: number,
  variant: number,
  fold: Project["fold"],
  side: Spread["side"] = "spread",
): Rect[] {
  count = clamp(count, 1, 8);
  if (
    Number.isInteger(variant) &&
    variant >= 6 &&
    variant < layoutPresets.length
  ) {
    return additionalLayoutRects(count, variant, fold, side);
  }
  const index = ((variant % 6) + 6) % 6;
  const margin = [0.035, 0.065, 0.025, 0.09, 0.035, 0.05][index],
    gap = [0.018, 0.025, 0.012, 0.02, 0.03, 0.012][index];
  const top = [margin, 0.1, margin, 0.09, 0.16, 0.05][index];
  const box = (x: number, y: number, width: number, height: number): Rect => ({
    x,
    y,
    width,
    height,
  });
  const grid = (n: number, x: number, width: number, flip: boolean): Rect[] => {
    if (n === 1) return [box(x, top, width, 1 - 2 * top)];
    const cols = n <= 3 ? (variant % 3 === 1 ? 2 : 1) : 2;
    const rows = Math.ceil(n / cols);
    return Array.from({ length: n }, (_, i) => {
      const row = Math.floor(i / cols),
        col = i % cols,
        last = n % cols && row === rows - 1;
      const cellWidth = last ? width : (width - gap * (cols - 1)) / cols;
      return box(
        x + (flip ? cols - 1 - col : col) * (cellWidth + gap) * (last ? 0 : 1),
        top + row * ((1 - 2 * top - gap * (rows - 1)) / rows + gap),
        cellWidth,
        (1 - 2 * top - gap * (rows - 1)) / rows,
      );
    });
  };
  if (side !== "spread")
    return grid(
      count,
      side === "opening" ? 0.5 + gap : margin,
      0.5 - margin - gap,
      false,
    );
  if (fold === "avoid" && count > 1) {
    const left = variant % 2 ? Math.ceil(count / 2) : Math.floor(count / 2);
    return [
      ...grid(left, margin, 0.5 - margin - gap, variant % 3 === 2),
      ...grid(count - left, 0.5 + gap, 0.5 - margin - gap, variant % 3 === 2),
    ];
  }
  if (fold === "avoid" && count === 1)
    return grid(1, variant % 2 ? margin : 0.5 + gap, 0.5 - margin - gap, false);
  if (count === 1 && variant % 2 === 0) return [box(0, 0, 1, 1)];
  if (variant % 3 === 2 && count > 1)
    return [
      box(margin, margin, 0.58, 1 - 2 * top),
      ...grid(
        count - 1,
        0.58 + margin + gap,
        1 - 2 * margin - 0.58 - gap,
        false,
      ),
    ];
  return grid(count, margin, 1 - 2 * margin, false);
}
export function reframeCrop(
  asset: Asset,
  previous: Frame,
  rect: Rect,
  project: Project,
): Crop {
  const oldFit = fitCrop(asset, previous, project),
    nextFit = fitCrop(asset, rect, project);
  const zoom = Math.max(1, oldFit.width / previous.crop.width);
  const width = nextFit.width / zoom,
    height = nextFit.height / zoom;
  return {
    width,
    height,
    x: clamp(
      previous.crop.x + previous.crop.width / 2 - width / 2,
      0,
      1 - width,
    ),
    y: clamp(
      previous.crop.y + previous.crop.height / 2 - height / 2,
      0,
      1 - height,
    ),
  };
}
/**
 * Moves a photo to another place. In a place of the same shape the crop stays
 * exactly as it is; otherwise zoom and focus are kept as far as they fit.
 */
export function placeFrame(
  frame: Frame,
  { x, y, width, height }: Rect,
  asset: Asset,
  project: Project,
): { frame: Frame; reshaped: boolean } {
  const rect = { x, y, width, height };
  const reshaped =
    Math.abs((width / height) * (frame.height / frame.width) - 1) >= 1e-6;
  const crop = reshaped ? reframeCrop(asset, frame, rect, project) : frame.crop;
  return { frame: { ...frame, ...rect, crop }, reshaped };
}
/** With or without a place of its own; see `Frame.pinned`. */
export function pinFrame(frame: Frame, pinned: boolean): Frame {
  if (!!frame.pinned === pinned) return frame;
  const { pinned: _, ...rest } = frame;
  return pinned ? { ...rest, pinned } : rest;
}
/** A spread that got its places from a layout. */
export function laidOut({ custom: _, ...spread }: Spread): Spread {
  return spread;
}
export function relayout(
  spread: Spread,
  project: Project,
  variant: number,
): Spread {
  const made =
    variant >= firstRatioLayout
      ? ratioLayouts(
          spread.frames.map((f) => {
            const asset = project.assets.find((a) => a.id === f.assetId);
            return asset ? asset.width / asset.height : 1;
          }),
          project,
          spread.side,
        )
      : [];
  const rects = made.length
    ? made[(variant - firstRatioLayout) % made.length].rects
    : layoutRects(spread.frames.length, variant, project.fold, spread.side);
  return {
    ...laidOut(spread),
    layout: variant,
    frames: spread.frames.map((f, i) => {
      const rect = rects[i],
        asset = project.assets.find((a) => a.id === f.assetId);
      return {
        ...f,
        ...rect,
        crop: asset ? reframeCrop(asset, f, rect, project) : f.crop,
      };
    }),
  };
}
/**
 * A full spread that becomes an opening or closing page keeps only its first
 * photo. Photos added to such a page later are kept.
 */
export function changeSide(
  spread: Spread,
  side: Spread["side"],
  project: Project,
): Spread {
  const frames =
    spread.side === "spread" && side !== "spread"
      ? readingOrder(spread.frames)
          .slice(0, 1)
          .map((i) => spread.frames[i])
      : spread.frames;
  return relayout({ ...spread, side, frames }, project, spread.layout);
}
export function makeSpread(
  assets: Asset[],
  project: Project,
  title: string,
): Spread {
  const rects = layoutRects(assets.length, 0, project.fold);
  return {
    id: uid(),
    title,
    side: "spread",
    layout: 0,
    locked: false,
    background: "#ffffff",
    frames: assets.slice(0, 8).map((a, i) => ({
      ...rects[i],
      id: uid(),
      assetId: a.id,
      crop: fitCrop(a, rects[i], project),
    })),
  };
}
export function effectivePpi(
  asset: Asset,
  frame: Frame,
  project: Project,
): number {
  return Math.floor(
    Math.min(
      (asset.width * frame.crop.width) / (frame.width * project.pageWidth * 2),
      (asset.height * frame.crop.height) / (frame.height * project.pageHeight),
      // Exactly 300 must not become 299 by the way computers divide.
    ) + 1e-6,
  );
}
export function preflight(
  project: Project,
  availableVersions?: Set<string>,
  photos: Record<string, PhotoStatus> = {},
): Finding[] {
  const findings: Finding[] = [];
  if (!project.spreads.length)
    findings.push({
      id: "no-spreads",
      level: "error",
      title: "No spreads to export",
      detail: "Add a spread to the album.",
    });
  project.spreads.forEach((s, i) => {
    if (!s.frames.length)
      findings.push({
        id: `empty-${s.id}`,
        level: "warning",
        title: `Spread ${i + 1} is empty`,
        detail: "Add photos or keep this page intentionally blank.",
        spreadId: s.id,
      });
    s.frames.forEach((f) => {
      const a = project.assets.find((a) => a.id === f.assetId),
        location = { spreadId: s.id, frameId: f.id };
      if (!a || (availableVersions && !availableVersions.has(a.version))) {
        const status = a && photos[a.version];
        findings.push(
          status === "changed"
            ? {
                id: `changed-${f.id}`,
                level: "error",
                title: "Photo changed on disk",
                detail: `${a!.filename} was changed outside Foliq. Refresh it to use the new version.`,
                ...location,
              }
            : {
                id: `missing-${f.id}`,
                level: "error",
                title:
                  status === "unreadable"
                    ? "Photo cannot be read"
                    : "Original is missing",
                detail:
                  status === "unreadable"
                    ? `Allow Foliq to read ${a!.filename} in System Settings, or check its drive.`
                    : status
                      ? `${a!.filename} was moved or its drive is disconnected. Put it back, or refresh to choose it again.`
                      : `Spread ${i + 1} contains a missing asset.`,
                ...location,
              },
        );
        return;
      }
      if (
        f.x < 0 ||
        f.y < 0 ||
        f.x + f.width > 1.00001 ||
        f.y + f.height > 1.00001
      )
        findings.push({
          id: `bounds-${f.id}`,
          level: "error",
          title: "Frame exceeds spread",
          detail: `Check the geometry on spread ${i + 1}.`,
          ...location,
        });
      if (
        project.fold === "avoid" &&
        s.side === "spread" &&
        f.x < 0.5 &&
        f.x + f.width > 0.500001
      )
        findings.push({
          id: `fold-${f.id}`,
          level: "error",
          title: "Photo crosses the fold",
          detail: `Use another layout on spread ${i + 1}.`,
          ...location,
        });
      if (
        (s.side === "opening" && f.x < 0.499999) ||
        (s.side === "closing" && f.x + f.width > 0.500001)
      )
        findings.push({
          id: `side-${f.id}`,
          level: "error",
          title: "Photo is off the page",
          detail: `Spread ${i + 1} has one page. Move the photo onto it.`,
          ...location,
        });
      const c = f.crop;
      if (
        !(c.width > 0 && c.height > 0 && c.x >= -1e-6 && c.y >= -1e-6) ||
        c.x + c.width > 1.00001 ||
        c.y + c.height > 1.00001
      )
        findings.push({
          id: `crop-${f.id}`,
          level: "error",
          title: "Crop is outside the photo",
          detail: `Set the crop of ${a.filename} on spread ${i + 1} again.`,
          ...location,
        });
      const ppi = effectivePpi(a, f, project);
      if (ppi < project.targetPpi)
        findings.push({
          id: `ppi-${f.id}`,
          level: "warning",
          title: `Low resolution · ${ppi} PPI`,
          detail: `${a.filename} on spread ${i + 1}; target ${project.targetPpi} PPI.`,
          ...location,
        });
      if (a.review)
        findings.push({
          id: `review-${f.id}`,
          level: "warning",
          title: "Retouch needs crop review",
          detail: `${a.filename} changed proportions. Check this frame.`,
          ...location,
        });
    });
  });
  findings.push({
    id: "print",
    level: "info",
    title: "Colors are checked for print",
    detail: `${project.spreads.length} spreads · ${project.pageWidth * 2} × ${project.pageHeight} in. Export for Print reads the color profile of every photo. Print files are sRGB and not certified by a lab.`,
  });
  return findings;
}
const csvCell = (v: unknown) => `"${String(v).replaceAll('"', '""')}"`;
export function retouchCsv(project: Project): string {
  const rows: unknown[][] = [
    [
      "project_id",
      "revision_id",
      "spread_id",
      "spread_number",
      "frame_id",
      "asset_id",
      "filename",
      "relative_path",
      "source_width",
      "source_height",
      "crop_x",
      "crop_y",
      "crop_width",
      "crop_height",
      "rotation",
      "effective_ppi",
    ],
  ];
  project.spreads.forEach((s, i) =>
    s.frames.forEach((f) => {
      const a = project.assets.find((a) => a.id === f.assetId);
      if (a)
        rows.push([
          project.id,
          project.revision,
          s.id,
          i + 1,
          f.id,
          a.id,
          a.filename,
          a.path,
          a.width,
          a.height,
          f.crop.x,
          f.crop.y,
          f.crop.width,
          f.crop.height,
          0,
          effectivePpi(a, f, project),
        ]);
    }),
  );
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
}
/** With `joins` the change belongs to the last undo step. */
export function revise(
  snapshot: Snapshot,
  project: Project,
  joins = false,
): Snapshot {
  return {
    project: {
      ...project,
      revision: snapshot.project.revision + 1,
      updatedAt: new Date().toISOString(),
    },
    past: joins
      ? snapshot.past
      : [...snapshot.past, snapshot.project].slice(-50),
    future: [],
  };
}
export function undo(snapshot: Snapshot): Snapshot {
  if (!snapshot.past.length) return snapshot;
  const previous = snapshot.past.at(-1)!;
  return {
    project: {
      ...previous,
      revision: snapshot.project.revision + 1,
      updatedAt: new Date().toISOString(),
    },
    past: snapshot.past.slice(0, -1),
    future: [snapshot.project, ...snapshot.future].slice(0, 50),
  };
}
export function redo(snapshot: Snapshot): Snapshot {
  if (!snapshot.future.length) return snapshot;
  return {
    project: {
      ...snapshot.future[0],
      revision: snapshot.project.revision + 1,
      updatedAt: new Date().toISOString(),
    },
    past: [...snapshot.past, snapshot.project].slice(-50),
    future: snapshot.future.slice(1),
  };
}
export function blankProject(
  name = "Untitled album",
  client = "Your next story",
  pageWidth = 12,
  pageHeight = 12,
): Project {
  return {
    schemaVersion: 1,
    id: uid(),
    name,
    client,
    pageWidth,
    pageHeight,
    bleed: 0.125,
    safeZone: 0.25,
    targetPpi: 300,
    fold: "avoid",
    revision: 1,
    updatedAt: new Date().toISOString(),
    assets: [],
    spreads: [],
  };
}
function record(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}
export function validateProject(value: unknown): Project {
  const fail = () => {
    throw new Error(
      "This is not a supported Foliq Studio v1 project. Legacy V4–V6 import is not available yet.",
    );
  };
  if (!record(value)) return fail();
  const p = value;
  const str = (v: unknown): v is string =>
    typeof v === "string" && v.length <= 2000;
  const num = (v: unknown, min: number, max: number) =>
    typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
  if (
    p.schemaVersion !== 1 ||
    !str(p.id) ||
    !str(p.name) ||
    !str(p.client) ||
    !num(p.pageWidth, 1, 30) ||
    !num(p.pageHeight, 1, 30) ||
    !num(p.bleed, 0, 1) ||
    !num(p.safeZone, 0, 2) ||
    !num(p.targetPpi, 72, 600) ||
    !num(p.revision, 1, 1e9) ||
    !str(p.updatedAt) ||
    !["avoid", "across"].includes(p.fold as string) ||
    !Array.isArray(p.assets) ||
    !Array.isArray(p.spreads) ||
    p.assets.length > 10000 ||
    p.spreads.length > 1000
  )
    return fail();
  const ids = new Set<string>(),
    versions = new Set<string>();
  for (const a of p.assets) {
    if (
      !record(a) ||
      !str(a.id) ||
      !str(a.version) ||
      !str(a.filename) ||
      !str(a.path) ||
      !str(a.fingerprint) ||
      !num(a.width, 1, 100000) ||
      !num(a.height, 1, 100000) ||
      !num(a.bytes, 0, 1e10) ||
      typeof a.review !== "boolean" ||
      ids.has(a.id)
    )
      return fail();
    if (
      a.source !== undefined &&
      (typeof a.source !== "string" ||
        !/^\/demo\/[a-z0-9-]+\.jpg$/.test(a.source))
    )
      return fail();
    ids.add(a.id);
    versions.add(a.version);
  }
  const spreadIds = new Set<string>(),
    frameIds = new Set<string>();
  for (const s of p.spreads) {
    if (
      !record(s) ||
      !str(s.id) ||
      !str(s.title) ||
      !["spread", "opening", "closing"].includes(s.side as string) ||
      !num(s.layout, 0, 1000) ||
      typeof s.locked !== "boolean" ||
      (s.custom !== undefined && s.custom !== true) ||
      typeof s.background !== "string" ||
      !/^#[a-fA-F0-9]{6}$/.test(s.background) ||
      !Array.isArray(s.frames) ||
      s.frames.length > 8 ||
      spreadIds.has(s.id)
    )
      return fail();
    spreadIds.add(s.id);
    for (const f of s.frames) {
      if (
        !record(f) ||
        !str(f.id) ||
        !str(f.assetId) ||
        !ids.has(f.assetId) ||
        frameIds.has(f.id) ||
        !num(f.x, 0, 1) ||
        !num(f.y, 0, 1) ||
        !num(f.width, 0.001, 1) ||
        !num(f.height, 0.001, 1) ||
        Number(f.x) + Number(f.width) > 1.00001 ||
        Number(f.y) + Number(f.height) > 1.00001 ||
        !record(f.crop) ||
        (f.pinned !== undefined && f.pinned !== true)
      )
        return fail();
      const c = f.crop;
      if (
        !num(c.x, 0, 1) ||
        !num(c.y, 0, 1) ||
        !num(c.width, 0.0001, 1) ||
        !num(c.height, 0.0001, 1) ||
        Number(c.x) + Number(c.width) > 1.00001 ||
        Number(c.y) + Number(c.height) > 1.00001
      )
        return fail();
      frameIds.add(f.id);
    }
  }
  return structuredClone(value) as Project;
}
