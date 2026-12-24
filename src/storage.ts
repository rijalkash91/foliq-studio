import { openDB } from "idb";
import type { Snapshot, Project, Asset } from "./model.ts";
import {
  uid,
  blankProject,
  makeSpread,
  validateProject,
  relayout,
} from "./model.ts";
const database = () =>
  openDB("foliq-studio-alpha", 1, {
    upgrade(db) {
      db.createObjectStore("documents");
      db.createObjectStore("originals");
    },
  });
export async function saveSnapshot(
  snapshot: Snapshot,
  files: Map<string, Blob> = new Map(),
) {
  const db = await database(),
    tx = db.transaction(["documents", "originals"], "readwrite");
  const completion = tx.done;
  void completion.catch(() => {});
  const writes: Promise<unknown>[] = [];
  try {
    writes.push(tx.objectStore("documents").put(snapshot, "active"));
    for (const [version, blob] of files)
      writes.push(tx.objectStore("originals").put(blob, version));
    await Promise.all(writes);
    await completion;
  } catch (error) {
    try {
      tx.abort();
    } catch {
      /* The transaction may already have aborted. */
    }
    await Promise.allSettled([...writes, completion]);
    throw error;
  } finally {
    db.close();
  }
}
export async function readSnapshot(): Promise<Snapshot | undefined> {
  const db = await database();
  const snapshot = await db.get("documents", "active");
  db.close();
  if (snapshot) {
    validateProject(snapshot.project);
    for (const p of [...snapshot.past, ...snapshot.future]) validateProject(p);
  }
  return snapshot;
}
export async function readOriginal(version: string): Promise<Blob | undefined> {
  const db = await database();
  try {
    return await db.get("originals", version);
  } finally {
    db.close();
  }
}
// Keep stored demo paths independent of the site URL so backups can move between builds.
function demoUrl(source: string): string {
  return `${import.meta.env.BASE_URL}${source.slice(1)}`;
}

/** Every asset that the project or its undo history refers to. */
export const allAssets = (snapshot: Snapshot): Asset[] =>
  [snapshot.project, ...snapshot.past, ...snapshot.future].flatMap(
    (p) => p.assets,
  );

/** URLs of stored and bundled originals. Versions in `skip` have their own. */
export async function loadUrls(
  snapshot: Snapshot,
  skip: object = {},
): Promise<Record<string, string>> {
  const urls: Record<string, string> = {};
  for (const a of allAssets(snapshot)) {
    if (urls[a.version] || a.version in skip) continue;
    const blob = await readOriginal(a.version);
    if (blob) urls[a.version] = URL.createObjectURL(blob);
    else if (a.source) urls[a.version] = demoUrl(a.source);
  }
  return urls;
}
export function readImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    // Otherwise WebKit shows a linked photograph but refuses to export it.
    if (/^(foliq-photo:|https?:\/\/foliq-photo\.)/.test(src))
      image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () =>
      reject(
        new Error("Unable to decode this image. Use a JPEG, PNG or WebP file."),
      );
    image.src = src;
  });
}
export function checkPixels(image: HTMLImageElement, name: string) {
  if (image.naturalWidth * image.naturalHeight > 120_000_000)
    throw new Error(
      `${name}: images above 120 megapixels are not supported in this alpha.`,
    );
}
export async function importImage(
  file: File,
): Promise<{ asset: Asset; blob: Blob; url: string }> {
  if (
    !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
    file.size > 100 * 1024 * 1024
  )
    throw new Error(
      `${file.name}: use a JPEG, PNG or WebP smaller than 100 MB.`,
    );
  const url = URL.createObjectURL(file);
  try {
    const image = await readImage(url);
    checkPixels(image, file.name);
    const digest = await crypto.subtle.digest(
      "SHA-256",
      await file.arrayBuffer(),
    );
    const fingerprint = Array.from(new Uint8Array(digest), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    return {
      asset: {
        id: uid(),
        version: uid(),
        filename: file.name,
        path: file.webkitRelativePath || file.name,
        width: image.naturalWidth,
        height: image.naturalHeight,
        bytes: file.size,
        fingerprint,
        review: false,
      },
      blob: file,
      url,
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}
export async function demoProject(): Promise<Project> {
  const names = [
    "celebration",
    "the-vows",
    "together",
    "the-details",
    "first-dance",
    "a-new-chapter",
    "golden-hour",
    "the-table",
  ];
  const project = blankProject(
    "A day to remember",
    "Amelia & James · Wedding collection",
  );
  project.assets = await Promise.all(
    names.map(async (name, i) => {
      const source = `/demo/${name}.jpg`,
        image = await readImage(demoUrl(source));
      return {
        id: `demo-${i}`,
        version: `demo-v1-${i}`,
        filename: `AJ_${String(i + 1).padStart(4, "0")}.jpg`,
        path: `Sample wedding/${name}.jpg`,
        width: image.naturalWidth,
        height: image.naturalHeight,
        bytes: 0,
        fingerprint: `bundled-${name}`,
        source,
        review: false,
      };
    }),
  );
  project.spreads = [
    makeSpread([project.assets[5]], project, "A new chapter"),
    makeSpread(
      [project.assets[1], project.assets[0], project.assets[2]],
      project,
      "The ceremony",
    ),
    makeSpread(
      [project.assets[3], project.assets[7]],
      project,
      "The little details",
    ),
    makeSpread(
      [project.assets[6], project.assets[2]],
      project,
      "Just the two of us",
    ),
    makeSpread(
      [project.assets[4], project.assets[0], project.assets[7]],
      project,
      "An evening to remember",
    ),
    makeSpread([project.assets[5]], project, "And so it begins"),
  ];
  project.spreads[0].side = "opening";
  project.spreads[5].side = "closing";
  project.spreads = project.spreads.map((s) => relayout(s, project, 0));
  return project;
}
export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export async function blobDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}
// Files above this cannot be opened again, so they must not be written either.
const portableLimit = 500 * 1024 * 1024;
export async function portableBlob(
  project: Project,
  pendingFiles: Map<string, Blob> = new Map(),
  readLinked?: (version: string) => Promise<Blob> | undefined,
): Promise<Blob> {
  const files: Record<string, string> = {};
  let encoded = 0;
  for (const a of project.assets) {
    const blob =
      pendingFiles.get(a.version) ||
      (await readLinked?.(a.version)) ||
      (await readOriginal(a.version)) ||
      (a.source ? await (await fetch(demoUrl(a.source))).blob() : undefined);
    if (!blob) throw new Error(`Original missing: ${a.filename}`);
    encoded += Math.ceil(blob.size / 3) * 4;
    if (encoded > portableLimit) throw tooLarge();
    files[a.version] = await blobDataUrl(blob);
  }
  const result = new Blob(
    [
      JSON.stringify({
        format: "foliq-studio-portable",
        version: 1,
        project,
        files,
      }),
    ],
    { type: "application/json" },
  );
  if (result.size > portableLimit) throw tooLarge();
  return result;
}
function tooLarge() {
  return new Error(
    "This album is above the 500 MB file limit of this alpha, so it was not saved to a file. Existing files are unchanged.",
  );
}
export async function parsePortable(file: File): Promise<{
  project: Project;
  blobs: Map<string, Blob>;
  urls: Record<string, string>;
}> {
  if (file.size > portableLimit)
    throw new Error(
      "Portable projects above 500 MB are not supported in this alpha.",
    );
  const text = await file.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("This file is damaged or is not a Foliq project.");
  }
  if (
    data?.format !== "foliq-studio-portable" ||
    data.version !== 1 ||
    !data.files ||
    typeof data.files !== "object"
  )
    throw new Error(
      "Unsupported project. This alpha opens Foliq Studio v1 portable files; V4–V6 migration needs a real fixture.",
    );
  const project = validateProject(data.project),
    blobs = new Map<string, Blob>(),
    urls: Record<string, string> = {};
  try {
    for (const a of project.assets) {
      const source = data.files[a.version];
      if (
        typeof source !== "string" ||
        !/^data:image\/(jpeg|png|webp);base64,/.test(source)
      )
        throw new Error(`Missing or unsupported original: ${a.filename}`);
      const blob = await (await fetch(source)).blob();
      if (blob.size > 100 * 1024 * 1024)
        throw new Error(`Original exceeds the 100 MB limit: ${a.filename}`);
      const url = URL.createObjectURL(blob);
      urls[a.version] = url;
      const image = await readImage(url);
      if (image.naturalWidth !== a.width || image.naturalHeight !== a.height)
        throw new Error(
          `Image dimensions do not match the document: ${a.filename}`,
        );
      blobs.set(a.version, blob);
      delete a.source;
    }
    return { project, blobs, urls };
  } catch (error) {
    Object.values(urls).forEach(URL.revokeObjectURL);
    throw error;
  }
}
