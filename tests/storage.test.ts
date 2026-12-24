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
test("a backup of a linked project contains the linked originals", async () => {
  const project = blankProject();
  project.assets = [
    {
      id: "a",
      version: "linked-1",
      filename: "a.jpg",
      path: "a.jpg",
      width: 1,
      height: 1,
      bytes: 5,
      fingerprint: "a",
      review: false,
    },
  ];
  // Node has no FileReader, which is all that is replaced here.
  const scope = globalThis as unknown as Record<string, unknown>;
  scope.FileReader = class {
    result = "";
    onload = () => {};
    async readAsDataURL(blob: Blob) {
      this.result = `data:${blob.type};base64,${Buffer.from(await blob.arrayBuffer()).toString("base64")}`;
      this.onload();
    }
  };
  try {
    const backup = await portableBlob(project, new Map(), async (version) => {
      assert.equal(version, "linked-1");
      return new Blob(["photo"], { type: "image/jpeg" });
    });
    assert.deepEqual(JSON.parse(await backup.text()).files, {
      "linked-1": `data:image/jpeg;base64,${btoa("photo")}`,
    });
    await assert.rejects(portableBlob(project), /Original missing: a.jpg/);
  } finally {
    delete scope.FileReader;
  }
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
