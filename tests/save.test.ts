import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { saveFile } from "../src/save.ts";

type Invoke = (
  command: string,
  data: Uint8Array,
  options: { headers: Record<string, string> },
) => Promise<unknown>;
const scope = globalThis as Record<string, unknown>;
function desktop(invoke: Invoke) {
  scope.isTauri = true;
  scope.window = { __TAURI_INTERNALS__: { invoke } };
}
afterEach(() => {
  delete scope.isTauri;
  delete scope.window;
});

test("desktop save sends the exact bytes and name, then reports saved", async () => {
  desktop(async (command, data, options) => {
    assert.equal(command, "save_file");
    assert.deepEqual([...data], [0, 255, 7]);
    assert.equal(options.headers["x-file-name"], "Album.foliq");
    return true;
  });
  const blob = new Blob([new Uint8Array([0, 255, 7])]);
  assert.equal(await saveFile(blob, "Album.foliq"), "saved");
});
test("cancelling the save dialog is not reported as saved", async () => {
  desktop(async () => false);
  assert.equal(await saveFile(new Blob(["x"]), "a.zip"), "cancelled");
});
test("a failed desktop save is an error with the native message", async () => {
  desktop(() => Promise.reject("The disk is full. The file was not saved."));
  await assert.rejects(saveFile(new Blob(["x"]), "a.zip"), {
    name: "Error",
    message: "The disk is full. The file was not saved.",
  });
});
