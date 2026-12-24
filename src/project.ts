import { invoke } from "@tauri-apps/api/core";
import type { LinkedPhotos } from "./photos.ts";

/**
 * `save` reuses the project's own file; `saveAs` always asks for a new one.
 * `auto` is `save` for autosave: it never asks, and is cancelled without a file.
 * `convert` uses the place chosen in `convertProject`.
 */
export type SaveMode = "save" | "saveAs" | "auto" | "convert";
export type ProjectSaveResult =
  { status: "saved"; name: string; revision: number } | { status: "cancelled" };
/**
 * - `stale`: a newer revision is already on disk
 * - `changed`: the file was changed outside Foliq
 * - `missing`: the file was moved or deleted, or its drive is disconnected
 * - `failed`: the disk write failed; the previous file is intact
 * - `invalid`: the request was malformed
 * - `format`: the chosen file is a project in the other format; it is intact
 */
export type ProjectSaveErrorCode =
  "stale" | "changed" | "missing" | "failed" | "invalid" | "format";
export class ProjectSaveError extends Error {
  code: ProjectSaveErrorCode;
  constructor(code: ProjectSaveErrorCode, message: string) {
    super(message);
    this.name = "ProjectSaveError";
    this.code = code;
  }
}

/**
 * Desktop only. Resolves once `data` is on disk, or when the user cancels.
 * `data` must be the serialized form of exactly `project.revision`: a complete
 * portable file, or for `linked` only the project, to which Rust adds the links.
 */
export async function saveProject(
  project: { id: string; name: string; revision: number },
  data: Blob,
  mode: SaveMode,
  format: "linked" | "portable",
): Promise<ProjectSaveResult> {
  const bytes = new Uint8Array(await data.arrayBuffer());
  try {
    return await invoke<ProjectSaveResult>("save_project", bytes, {
      // Headers are ASCII only, so names and IDs are percent-encoded.
      headers: {
        "x-project-id": encodeURIComponent(project.id),
        "x-project-revision": String(project.revision),
        "x-file-name": encodeURIComponent(`${project.name}.foliq`),
        "x-save-mode": mode,
        "x-project-format": format,
      },
    });
  } catch (error) {
    throw nativeError(error);
  }
}
export function nativeError(error: unknown): Error {
  if (error && typeof error === "object" && "code" in error) {
    const { code, message } = error as ProjectSaveError;
    return new ProjectSaveError(code, message);
  }
  return error instanceof Error ? error : new Error(String(error));
}

/** A linked project as Rust read it. `project` still needs validation. */
export type OpenedProject = { project: unknown; photos: LinkedPhotos };

/**
 * Asks for a project file, or reads a recent one, and returns its contents, or
 * null when cancelled.
 * A portable project is returned as a file for `parsePortable`. Nothing changes until the contents are validated and `adoptProject` is called.
 */
export async function openProjectFile(
  recent?: RecentProject,
): Promise<File | OpenedProject | null> {
  try {
    const data = await (recent
      ? invoke<ArrayBuffer | number[]>("open_recent", { id: recent.id })
      : invoke<ArrayBuffer | number[]>("open_project"));
    const bytes = new Uint8Array(data);
    if (!bytes.length) return null;
    const linked = '{"format":"foliq-studio-opened"';
    if (new TextDecoder().decode(bytes.subarray(0, linked.length)) === linked)
      return JSON.parse(new TextDecoder().decode(bytes)) as OpenedProject;
    return new File([bytes], "project.foliq");
  } catch (error) {
    throw nativeError(error);
  }
}

/** A project file that was saved or opened before. Its path stays in Rust. */
export type RecentProject = {
  id: string;
  name: string;
  folder: string;
  modified: number | null;
  missing: boolean;
  /** This is the file of the open project. */
  current: boolean;
};
/** The last used file comes first. `id` is the open project. */
export const recentProjects = (id: string): Promise<RecentProject[]> =>
  invoke("recent_projects", { id });
/** Takes a file off the list without touching the file. */
export const forgetRecent = (id: string): Promise<void> =>
  invoke("forget_recent", { id });

/** `linked` tells whether the file links to its photos or contains them. */
export type ProjectFile = { name: string; revision: number; linked: boolean };

/** Makes the file that was just opened this project's own file, with its photos. */
export async function adoptProject(
  id: string,
  revision: number,
): Promise<ProjectFile | null> {
  return invoke("adopt_project", { id, revision });
}

/** The file this project was last saved to, or null if it has none. */
export async function projectFile(id: string): Promise<ProjectFile | null> {
  return invoke("project_file", { id });
}

/** Forgets the current file, so the next save asks for one. */
export async function releaseProject(): Promise<void> {
  await invoke("release_project");
}
