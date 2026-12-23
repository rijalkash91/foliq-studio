import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import {
  ProjectSaveError,
  releaseProject,
  saveProject,
} from "../src/project.ts";

type Invoke = (
  command: string,
  data?: Uint8Array,
  options?: { headers: Record<string, string> },
) => Promise<unknown>;
const scope = globalThis as Record<string, unknown>;
const desktop = (invoke: Invoke) => {
  scope.window = { __TAURI_INTERNALS__: { invoke } };
};
const project = { id: "p-1", name: "Aisyah & Amir é", revision: 7 };
afterEach(() => {
  delete scope.window;
});

test("project save sends exact bytes with an ASCII-safe identity, revision and mode", async () => {
  const modes: string[] = [];
  desktop(async (command, data, options) => {
    assert.equal(command, "save_project");
    assert.deepEqual([...data!], [0, 255, 7]);
    const headers = options!.headers;
    assert.match(Object.values(headers).join(""), /^[\x20-\x7e]+$/);
    assert.equal(headers["x-project-id"], "p-1");
    assert.equal(headers["x-project-revision"], "7");
    assert.equal(
      decodeURIComponent(headers["x-file-name"]),
      "Aisyah & Amir é.foliq",
    );
    modes.push(headers["x-save-mode"]);
    return { status: "saved", name: "Album.foliq", revision: 7 };
  });
  const data = new Blob([new Uint8Array([0, 255, 7])]);
  assert.deepEqual(await saveProject(project, data), {
    status: "saved",
    name: "Album.foliq",
    revision: 7,
  });
  await saveProject(project, data, "saveAs");
  assert.deepEqual(modes, ["save", "saveAs"]);
});
test("cancelling a project save is not reported as saved", async () => {
  desktop(async () => ({ status: "cancelled" }));
  assert.deepEqual(await saveProject(project, new Blob(["x"])), {
    status: "cancelled",
  });
});
test("a failed project save keeps its code and message", async () => {
  desktop(() => Promise.reject({ code: "changed", message: "Use Save As." }));
  await assert.rejects(
    saveProject(project, new Blob(["x"])),
    (error) =>
      error instanceof ProjectSaveError &&
      error.code === "changed" &&
      error.message === "Use Save As.",
  );
  desktop(() => Promise.reject("not allowed"));
  await assert.rejects(saveProject(project, new Blob(["x"])), {
    message: "not allowed",
  });
});
test("opening another project releases the current file", async () => {
  const commands: string[] = [];
  desktop(async (command) => void commands.push(command));
  await releaseProject();
  assert.deepEqual(commands, ["release_project"]);
});
