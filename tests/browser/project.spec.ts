import { test, expect } from "@playwright/test";
import type { Page } from "@playwright/test";

// Stands in for the native side, which has its own Rust tests. Its state is kept
// in localStorage so that it survives a reload like the real one.
type Native = {
  dialogs: (string | null)[];
  asked: string[];
  saves: { mode: string; revision: number; name: string }[];
  file: { id: string; name: string; revision: number } | null;
  error: { code: string; message: string } | null;
  released: number;
};
const native = (page: Page) =>
  page.evaluate(
    () => JSON.parse(localStorage.getItem("native")!) as unknown,
  ) as Promise<Native>;
const setNative = (page: Page, change: Partial<Native>) =>
  page.evaluate((change) => {
    const state = JSON.parse(localStorage.getItem("native")!);
    localStorage.setItem("native", JSON.stringify({ ...state, ...change }));
  }, change);
const status = (page: Page) => page.locator(".save-status");
const menu = async (page: Page, name: string) => {
  await page.getByLabel("Project menu", { exact: true }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
};
const rename = (page: Page, name: string) =>
  page.getByLabel("Spread name").fill(name);

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const scope = window as unknown as Record<string, unknown>;
    scope.isTauri = true;
    if (!localStorage.getItem("native"))
      localStorage.setItem(
        "native",
        JSON.stringify({
          dialogs: [],
          asked: [],
          saves: [],
          file: null,
          error: null,
          released: 0,
        }),
      );
    localStorage.setItem("foliq-workspace", "studio");
    const invoke = async (
      command: string,
      data: any,
      options: { headers: Record<string, string> },
    ) => {
      const state = JSON.parse(localStorage.getItem("native")!) as Native;
      const done = <T>(value: T) => {
        localStorage.setItem("native", JSON.stringify(state));
        return value;
      };
      if (command === "project_file")
        return state.file?.id === data.id ? state.file : null;
      if (command === "release_project") {
        state.file = null;
        state.released++;
        return done(undefined);
      }
      if (command !== "save_project") throw `unexpected ${command}`;
      const header = (name: string) =>
        decodeURIComponent(options.headers[name]);
      const id = header("x-project-id"),
        mode = header("x-save-mode"),
        revision = Number(header("x-project-revision"));
      const saved = JSON.parse(new TextDecoder().decode(data)).project;
      if (saved.id !== id || saved.revision !== revision)
        throw "the headers do not describe the data";
      if (state.error) throw state.error;
      let name = state.file?.id === id && mode === "save" && state.file.name;
      if (!name) {
        state.asked.push(header("x-file-name"));
        name = state.dialogs.shift() ?? false;
        if (!name) return done({ status: "cancelled" });
      }
      state.file = { id, name, revision };
      state.saves.push({ mode, revision, name });
      return done({ status: "saved", name, revision });
    };
    scope.__TAURI_INTERNALS__ = { invoke };
  });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "A day to remember" }),
  ).toBeVisible();
  await expect(status(page)).toHaveText("Not saved yet");
});

test("Cmd+S asks once, then saves to the same file, even after a restart", async ({
  page,
}) => {
  await setNative(page, { dialogs: ["Wedding.foliq"] });
  await page.keyboard.press("ControlOrMeta+s");
  await expect(status(page)).toHaveText("Saved");
  await expect(status(page)).toHaveAttribute("title", "Saved to Wedding.foliq");
  await rename(page, "First look");
  await expect(status(page)).toHaveText("Unsaved changes");
  // Autosave to the recovery copy must not look like a saved project.
  await page.waitForTimeout(900);
  await expect(status(page)).toHaveText("Unsaved changes");
  // The shortcut also works while the cursor is in a field.
  await page.getByLabel("Spread name").press("ControlOrMeta+s");
  await expect(status(page)).toHaveText("Saved");

  await page.reload();
  await expect(status(page)).toHaveText("Saved");
  await rename(page, "Second look");
  await menu(page, "Save project");
  await expect(status(page)).toHaveText("Saved");
  const state = await native(page);
  expect(state.asked).toEqual(["A day to remember.foliq"]);
  expect(state.saves.map((save) => save.name)).toEqual(
    Array(3).fill("Wedding.foliq"),
  );
});

test("cancelling never claims a save, and Save As changes the file", async ({
  page,
}) => {
  await setNative(page, { dialogs: [null, "One.foliq", null, "Two.foliq"] });
  await menu(page, "Save project");
  await expect.poll(async () => (await native(page)).asked.length).toBe(1);
  await expect(status(page)).toHaveText("Not saved yet");
  await expect(page.locator(".toast")).toBeHidden();
  await menu(page, "Save project");
  await expect(status(page)).toHaveText("Saved");

  await rename(page, "Edited");
  await page.locator(".canvas-stage").focus();
  await page.keyboard.press("ControlOrMeta+Shift+s");
  await expect.poll(async () => (await native(page)).asked.length).toBe(3);
  await expect(status(page)).toHaveText("Unsaved changes");
  expect((await native(page)).file!.name).toBe("One.foliq");
  await menu(page, "Save as…");
  await expect(status(page)).toHaveAttribute("title", "Saved to Two.foliq");
});

test("a failed save stays visible until a save succeeds", async ({ page }) => {
  await setNative(page, { dialogs: ["Wedding.foliq"] });
  await page.keyboard.press("ControlOrMeta+s");
  await expect(status(page)).toHaveText("Saved");
  await rename(page, "Edited");
  await setNative(page, {
    error: { code: "failed", message: "The disk is full." },
  });
  await page.keyboard.press("ControlOrMeta+s");
  await expect(status(page)).toHaveText("Save failed");
  await expect(page.locator(".toast")).toContainText("The disk is full.");
  await rename(page, "Edited again");
  await page.waitForTimeout(900);
  await expect(status(page)).toHaveText("Save failed");
  await setNative(page, { error: null });
  await page.keyboard.press("ControlOrMeta+s");
  await expect(status(page)).toHaveText("Saved");
});

test("a new or opened album never inherits the current file", async ({
  page,
}) => {
  await setNative(page, { dialogs: ["Wedding.foliq", "Copy.foliq"] });
  await page.keyboard.press("ControlOrMeta+s");
  await expect(status(page)).toHaveText("Saved");
  await menu(page, "New album");
  await page.getByLabel("Album name", { exact: true }).fill("Another");
  await page.getByRole("button", { name: "Create album" }).click();
  await expect(status(page)).toHaveText("Not saved yet");
  await page.locator(".canvas-stage, body").first().focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(status(page)).toHaveText("Unsaved changes");

  // A copy with the same ID, as a backup of this album would have.
  const project = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open("foliq-studio-alpha", 1);
      r.onsuccess = () => resolve(r.result);
      r.onerror = reject;
    });
    return new Promise<any>((resolve) => {
      const r = db
        .transaction("documents")
        .objectStore("documents")
        .get("active");
      r.onsuccess = () => {
        db.close();
        resolve(r.result.past[0] ?? r.result.project);
      };
    });
  });
  const portable = {
    format: "foliq-studio-portable",
    version: 1,
    project: { ...project, assets: [], spreads: [] },
    files: {},
  };
  await page
    .locator("input[type=file]")
    .nth(1)
    .setInputFiles({
      name: "copy.foliq",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(portable)),
    });
  await page.getByRole("button", { name: "Replace album" }).click();
  await expect(status(page)).toHaveText("Not saved yet");
  expect((await native(page)).released).toBe(1);
  await menu(page, "Save project");
  await expect(status(page)).toHaveAttribute("title", "Saved to Copy.foliq");
});

test("a file newer than the recovered album is not overwritten", async ({
  page,
}) => {
  await setNative(page, { dialogs: ["Wedding.foliq"] });
  await page.keyboard.press("ControlOrMeta+s");
  await expect(status(page)).toHaveText("Saved");
  const { file } = await native(page);
  await setNative(page, { file: { ...file!, revision: file!.revision + 5 } });
  await page.reload();
  await expect(status(page)).toHaveText("Not saved yet");
  expect((await native(page)).file).toBeNull();
});
