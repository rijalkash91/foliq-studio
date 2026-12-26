import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Asset, PhotoStatus, Project } from "./model.ts";
import { uid } from "./model.ts";
import { checkPixels, importImage, readImage } from "./storage.ts";

/**
 * Desktop only. Linked photographs stay in the photographer's own folders. They
 * are known here by their asset version; their paths stay in Rust.
 */
export type LinkedPhotos = Record<string, PhotoStatus>;

export const photoUrl = (version: string): string =>
  convertFileSrc(version, "foliq-photo");

/** How large a photo is shown; print and export always use the original. */
export type PhotoSize = "small" | "medium" | "original";
/** Many originals at once would fill the memory of the computer. */
export const sizedUrl = (url: string, size: PhotoSize): string =>
  size !== "original" && /^(foliq-photo:|https?:\/\/foliq-photo\.)/.test(url)
    ? `${url}?${size}`
    : url;

/**
 * Linked, unless the project already contains originals of its own. Those come
 * from older files and have no known place on disk.
 */
export const isLinked = (project: Project, photos: LinkedPhotos): boolean =>
  project.assets.every((a) => a.source || a.version in photos);

/** Asks for photographs and returns their file names. */
export const choosePhotos = (multiple: boolean): Promise<string[]> =>
  invoke("choose_photos", { multiple });

/** Files from Finder are held over the window, or no longer. */
export const onFilesOver = (handler: (over: boolean) => void) =>
  listen<boolean>("files-over", (e) => handler(e.payload));
/** Files from Finder were dropped; `takeDropped` tells which photographs. */
export const onFilesDropped = (handler: () => void) =>
  listen("files-dropped", handler);

/** The photographs in what was dropped, also in folders, to link by position. */
export const takeDropped = (): Promise<{
  names: string[];
  /** Other files, and folders that cannot be read. */
  refused: string[];
}> => invoke("take_dropped");

/** One of the photographs that were just chosen, as a copy instead of a link. */
export async function copyPhoto(index: number, name: string) {
  // A link that no project uses is forgotten with the next launch.
  const version = uid();
  await invoke("link_photo", { index, id: version });
  const data = await readPhoto(version);
  return importImage(new File([data], name, { type: data.type }));
}

/** Links one of the photographs that were just chosen. */
export const linkPhoto = (index: number) =>
  linkedAsset((id) => invoke("link_photo", { index, id }));

/** Links the file that is now in the place of `version`. */
export const refreshPhoto = (version: string) =>
  linkedAsset((id) => invoke("refresh_photo", { from: version, id }));

async function linkedAsset(
  link: (
    id: string,
  ) => Promise<{ filename: string; bytes: number; fingerprint: string }>,
): Promise<{ asset: Asset; url: string }> {
  const version = uid(),
    file = await link(version),
    url = photoUrl(version);
  const image = await readImage(url).catch((error: Error) => {
    throw new Error(`${file.filename}: ${error.message}`);
  });
  checkPixels(image, file.filename);
  return {
    asset: {
      id: uid(),
      version,
      ...file,
      path: file.filename,
      width: image.naturalWidth,
      height: image.naturalHeight,
      review: false,
    },
    url,
  };
}

/** Keeps new links for the next launch. Call before the project uses them. */
export const rememberPhotos = (): Promise<void> => invoke("remember_photos");

/**
 * Looks for photographs on disk. Versions that are not linked are left out.
 * `forgetOthers` drops every other link.
 */
export const checkPhotos = (
  ids: string[],
  forgetOthers = false,
): Promise<LinkedPhotos> => invoke("check_photos", { ids, forgetOthers });

/** The original bytes of a linked photograph, or only the first `limit`. */
export async function readPhoto(
  version: string,
  limit?: number,
): Promise<Blob> {
  const data = await invoke<ArrayBuffer>("read_photo", {
    id: version,
    limit,
  }).catch((error) => {
    throw new Error(String(error));
  });
  const start = new Uint8Array(data, 0, 1)[0];
  return new Blob([data], {
    type:
      start === 0xff
        ? "image/jpeg"
        : start === 0x89
          ? "image/png"
          : "image/webp",
  });
}
