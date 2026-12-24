import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import {
  adoptProject,
  openProjectFile,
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
    modes.push(`${headers["x-save-mode"]} ${headers["x-project-format"]}`);
    return { status: "saved", name: "Album.foliq", revision: 7 };
  });
  const data = new Blob([new Uint8Array([0, 255, 7])]);
  assert.deepEqual(await saveProject(project, data, "save", "linked"), {
    status: "saved",
    name: "Album.foliq",
    revision: 7,
  });
  await saveProject(project, data, "saveAs", "portable");
  assert.deepEqual(modes, ["save linked", "saveAs portable"]);
});
test("cancelling a project save is not reported as saved", async () => {
  desktop(async () => ({ status: "cancelled" }));
  assert.deepEqual(
    await saveProject(project, new Blob(["x"]), "save", "portable"),
    {
      status: "cancelled",
    },
  );
});
test("a failed project save keeps its code and message", async () => {
  desktop(() => Promise.reject({ code: "changed", message: "Use Save As." }));
  await assert.rejects(
    saveProject(project, new Blob(["x"]), "save", "portable"),
    (error) =>
      error instanceof ProjectSaveError &&
      error.code === "changed" &&
      error.message === "Use Save As.",
  );
  desktop(() => Promise.reject("not allowed"));
  await assert.rejects(
    saveProject(project, new Blob(["x"]), "save", "portable"),
    {
      message: "not allowed",
    },
  );
});
test("opening returns the exact bytes, and nothing when cancelled", async () => {
  desktop(async (command) => {
    assert.equal(command, "open_project");
    return new Uint8Array([0, 255, 7]).buffer;
  });
  const file = await openProjectFile();
  assert.deepEqual([...new Uint8Array(await file!.arrayBuffer())], [0, 255, 7]);
  desktop(async () => new ArrayBuffer(0));
  assert.equal(await openProjectFile(), null);
  desktop(() => Promise.reject({ code: "invalid", message: "Empty." }));
  await assert.rejects(openProjectFile(), { code: "invalid" });
});
test("an opened project is adopted by its ID and revision", async () => {
  const calls: unknown[] = [];
  desktop(async (command, data) => {
    calls.push([command, data]);
    return { name: "Album.foliq", revision: 7 };
  });
  assert.equal((await adoptProject("p-1", 7))!.name, "Album.foliq");
  assert.deepEqual(calls, [["adopt_project", { id: "p-1", revision: 7 }]]);
});
test("opening another project releases the current file", async () => {
  const commands: string[] = [];
  desktop(async (command) => void commands.push(command));
  await releaseProject();
  assert.deepEqual(commands, ["release_project"]);
});
