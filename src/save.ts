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
    // Rust errors arrive as plain strings.
    throw error instanceof Error ? error : new Error(String(error));
  }
}
