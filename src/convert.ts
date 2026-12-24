import { invoke } from "@tauri-apps/api/core";
import type { Asset, Project, Snapshot } from "./model.ts";
import { nativeError, saveProject } from "./project.ts";
import type { LinkedPhotos } from "./photos.ts";

/**
 * Desktop only. Turns a project that contains its originals into a linked one:
 * the originals are copied to a new folder beside a new project file. The old
 * file stays as it is, and cancelling removes the copies that were made.
 * Resolves to null when the user cancels or `stopped` returns true.
 */
export async function convertProject(
  { project, past, future }: Snapshot,
  photos: LinkedPhotos,
  readOriginal: (version: string) => Promise<Blob | undefined>,
  progress: (done: number, total: number) => void,
  stopped: () => boolean,
) {
  const assets = project.assets.filter(
    (a) => !a.source && !(a.version in photos),
  );
  let folder: string | null;
  try {
    folder = await invoke<string | null>("begin_conversion", {
      name: `${project.name} linked.foliq`,
    });
  } catch (error) {
    throw nativeError(error);
  }
  if (!folder) return null;
  let saved = false;
  try {
    const links = { ...photos },
      described = new Map<string, Pick<Asset, "bytes" | "fingerprint">>();
    for (const [i, a] of assets.entries()) {
      if (stopped()) return null;
      progress(i, assets.length);
      const blob = await readOriginal(a.version);
      if (!blob) throw new Error(`Original missing: ${a.filename}`);
      // One photo at a time, so a large album does not fill the memory.
      const copy = await invoke<{ bytes: number; fingerprint: string }>(
        "convert_photo",
        new Uint8Array(await blob.arrayBuffer()),
        {
          headers: {
            "x-photo-id": encodeURIComponent(a.version),
            "x-file-name": encodeURIComponent(a.filename),
          },
        },
      );
      // Sample photos in older projects have a label instead of a checksum.
      if (!/^[0-9a-f]{64}$/.test(a.fingerprint))
        described.set(a.version, {
          bytes: copy.bytes,
          fingerprint: copy.fingerprint,
        });
      else if (copy.fingerprint !== a.fingerprint)
        throw new Error(
          `The stored original of ${a.filename} is damaged, so the project was not converted.`,
        );
      links[a.version] = "ready";
    }
    if (stopped()) return null;
    progress(assets.length, assets.length);
    const describe = (p: Project): Project => ({
      ...p,
      assets: p.assets.map((a) => ({ ...a, ...described.get(a.version) })),
    });
    const converted = describe(project);
    const file = await saveProject(
      converted,
      new Blob([JSON.stringify(converted)]),
      "convert",
      "linked",
    );
    if (file.status === "cancelled") return null;
    saved = true;
    // Undo must not return to a photo that was not copied: a project never
    // mixes linked photos with stored ones.
    const usable = (p: Project) =>
      p.assets.every((a) => a.source || a.version in links);
    const firstBad = future.findIndex((p) => !usable(p));
    const snapshot: Snapshot = {
      project: converted,
      past: past.slice(past.findLastIndex((p) => !usable(p)) + 1).map(describe),
      future: (firstBad < 0 ? future : future.slice(0, firstBad)).map(describe),
    };
    return { snapshot, photos: links, file, folder };
  } catch (error) {
    throw nativeError(error);
  } finally {
    if (!saved) await invoke("cancel_conversion").catch(() => {});
  }
}
