import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { blankProject } from "../src/model.ts";
import { saveSnapshot, readSnapshot, readOriginal } from "../src/storage.ts";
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
