import { invoke, isTauri } from "@tauri-apps/api/core";
import { download } from "./storage.ts";

export type SaveResult = "saved" | "downloaded" | "cancelled";

/**
 * Desktop: asks where to save and resolves once the file is on disk.
 * Browser demo: hands the file to the browser's own download.
 * `name` must be ASCII because it travels in a request header.
 */
export async function saveFile(blob: Blob, name: string): Promise<SaveResult> {
  if (!isTauri()) {
    download(blob, name);
    return "downloaded";
  }
  try {
    const saved = await invoke<boolean>(
      "save_file",
      new Uint8Array(await blob.arrayBuffer()),
      { headers: { "x-file-name": name } },
    );
    return saved ? "saved" : "cancelled";
  } catch (error) {
    throw asError(error);
  }
}

// Rust errors arrive as plain strings.
const asError = (error: unknown) =>
  error instanceof Error ? error : new Error(String(error));
const call = <T>(...args: Parameters<typeof invoke>): Promise<T> =>
  invoke<T>(...args).catch((error) => {
    throw asError(error);
  });

/** Asks where a folder for a print export goes; false when cancelled. */
export const beginExport = (name: string) =>
  call<boolean>("begin_export", { name });

/** Writes one file into that folder. `name` must be ASCII. */
export const exportPage = (name: string, data: Uint8Array) =>
  call<void>("export_page", data, { headers: { "x-file-name": name } });

/** Names the folder once all `files` are there, and returns the name. */
export const finishExport = (files: number) =>
  call<string>("finish_export", { files });

/** Removes what was written of an export that is not finished. */
export const cancelExport = () => call<void>("cancel_export");
