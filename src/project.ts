import { invoke } from "@tauri-apps/api/core";

/** `save` reuses the project's own file; `saveAs` always asks for a new one. */
export type SaveMode = "save" | "saveAs";
export type ProjectSaveResult =
  { status: "saved"; name: string; revision: number } | { status: "cancelled" };
/**
 * - `stale`: a newer revision is already on disk
 * - `changed`: the file was changed outside Foliq
 * - `missing`: the file was moved or deleted, or its drive is disconnected
 * - `failed`: the disk write failed; the previous file is intact
 * - `invalid`: the request was malformed
 */
export type ProjectSaveErrorCode =
  "stale" | "changed" | "missing" | "failed" | "invalid";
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
 * `data` must be the serialized form of exactly `project.revision`.
 */
export async function saveProject(
  project: { id: string; name: string; revision: number },
  data: Blob,
  mode: SaveMode = "save",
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
      },
    });
  } catch (error) {
    throw nativeError(error);
  }
}
function nativeError(error: unknown): Error {
  if (error && typeof error === "object" && "code" in error) {
    const { code, message } = error as ProjectSaveError;
    return new ProjectSaveError(code, message);
  }
  return error instanceof Error ? error : new Error(String(error));
}

/**
 * Asks for a project file and returns its contents, or null when cancelled.
 * Nothing changes until the contents are validated and `adoptProject` is called.
 */
export async function openProjectFile(): Promise<File | null> {
  try {
    const data = await invoke<ArrayBuffer | number[]>("open_project");
    const bytes = new Uint8Array(data);
    return bytes.length ? new File([bytes], "project.foliq") : null;
  } catch (error) {
    throw nativeError(error);
  }
}

/** Makes the file that was just opened this project's own file. */
export async function adoptProject(
  id: string,
  revision: number,
): Promise<{ name: string; revision: number } | null> {
  return invoke("adopt_project", { id, revision });
}

/** The file this project was last saved to, or null if it has none. */
export async function projectFile(
  id: string,
): Promise<{ name: string; revision: number } | null> {
  return invoke("project_file", { id });
}

/** Forgets the current file, so the next save asks for one. */
export async function releaseProject(): Promise<void> {
  await invoke("release_project");
}
