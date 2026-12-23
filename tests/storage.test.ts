import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { blankProject } from "../src/model.ts";
import {
  portableBlob,
  readOriginal,
  readSnapshot,
  saveSnapshot,
} from "../src/storage.ts";
test("document, undo history, and original are saved together and recover intact", async () => {
  const p = blankProject(),
    past = blankProject("Previous"),
    snapshot = { project: p, past: [past], future: [] };
  await saveSnapshot(
    snapshot,
    new Map([["original-1", new Blob(["photo-data"], { type: "image/jpeg" })]]),
  );
  assert.deepEqual(await readSnapshot(), snapshot);
  assert.equal(await (await readOriginal("original-1"))!.text(), "photo-data");
});
test("failed original write aborts the entire document transaction", async () => {
  const before = await readSnapshot();
  assert.ok(before);
  const next = {
    ...before,
    project: { ...before.project, name: "Must not be committed" },
  };
  const files = new Map<string, Blob>([
    [null as unknown as string, new Blob(["invalid key"])],
  ]);
  await assert.rejects(() => saveSnapshot(next, files));
  assert.deepEqual(await readSnapshot(), before);
});
test("an album too large to reopen is refused before it is written", async () => {
  const project = blankProject();
  project.assets = [
    {
      id: "a",
      version: "large",
      filename: "large.jpg",
      path: "large.jpg",
      width: 1,
      height: 1,
      bytes: 1,
      fingerprint: "large",
      review: false,
    },
  ];
  // 400 MB of photos becomes more than 500 MB once encoded.
  const large = { size: 400 * 1024 * 1024 } as Blob;
  await assert.rejects(portableBlob(project, new Map([["large", large]])), {
    message: /above the 500 MB file limit/,
  });
});
