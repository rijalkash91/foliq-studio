import { test, expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { blankProject } from "../../src/model.ts";

// Stands in for the native side, which has its own Rust tests. Its state is kept
// in localStorage so that it survives a reload like the real one.
type Native = {
  dialogs: (string | null)[];
  asked: string[];
  saves: { mode: string; revision: number; name: string; format: string }[];
  file: { id: string; name: string; revision: number; linked: boolean } | null;
  error: { code: string; message: string } | null;
  /** Fails only autosave, which leaves work unsaved. */
  autoError: Native["error"];
  released: number;
  opens: ({ name: string; text: string } | null)[];
  opened: number;
  pending: string | null;
  pendingLinks: Native["links"];
  pendingLinked: boolean;
  unsaved: boolean;
  quits: number;
  chooses: string[][];
  chosen: string[];
  /** What was dropped on the window. */
  dropped: { names: string[]; refused: string[] };
  links: Record<string, { filename: string; status: string }>;
  checks: number;
  /** Counted by `checks`: right before it, this photograph is changed. */
  changes: { check: number; version: string } | null;
  /** Looks at the photographs wait until this is false. */
  hold: boolean;
  /** Exports that were written, or offered and refused. */
  files: { name: string; bytes: number }[];
  cancelsFile: boolean;
  /** The folder of a print export, until it is cancelled. */
  folder: {
    name: string;
    done: boolean;
    files: {
      name: string;
      text: string;
      picture: {
        size: number[];
        ppi: number;
        corner: number[];
        mark: number[];
      } | null;
    }[];
  } | null;
  /** The disk is full after so many files. */
  fullAfter: number;
  untagged: string[];
  cmyk: string[];
  copies: string[];
  target: string | null;
  failCopy: number;
  slowCopy: boolean;
  /** Recent files besides the open one; `text` is what is on disk. */
  recent: { id: string; name: string; text: string | null }[];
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
          autoError: null,
          released: 0,
          opens: [],
          opened: 0,
          pending: null,
          pendingLinks: {},
          pendingLinked: false,
          unsaved: false,
          quits: 0,
          chooses: [],
          chosen: [],
          dropped: { names: [], refused: [] },
          links: {},
          checks: 0,
          changes: null,
          hold: false,
          files: [],
          cancelsFile: false,
          folder: null,
          fullAfter: -1,
          untagged: [],
          cmyk: [],
          copies: [],
          target: null,
          failCopy: 0,
          slowCopy: false,
          recent: [],
        }),
      );
    if (!localStorage.getItem("foliq-projects-at-launch"))
      localStorage.setItem("foliq-projects-at-launch", "no");
    localStorage.setItem("foliq-workspace", "studio");
    // The window asks to close; Rust only forwards this while work is unsaved.
    const listeners: { event: string; handler: (e: any) => void }[] = [];
    scope.emit = (event: string, payload?: unknown) => {
      for (const listener of listeners)
        if (listener.event === event) listener.handler({ event, payload });
    };
    scope.requestClose = () => {
      const state = JSON.parse(localStorage.getItem("native")!) as Native;
      if (state.unsaved)
        (scope.emit as (event: string) => void)("close-requested");
      return state.unsaved;
    };
    const invoke = async (
      command: string,
      data: any,
      options: { headers: Record<string, string> },
    ) => {
      while (
        command === "check_photos" &&
        JSON.parse(localStorage.getItem("native")!).hold
      )
        await new Promise((resolve) => setTimeout(resolve, 20));
      const state = JSON.parse(localStorage.getItem("native")!) as Native;
      const done = <T>(value: T) => {
        localStorage.setItem("native", JSON.stringify(state));
        return value;
      };
      if (command === "plugin:event|listen") {
        listeners.push(data);
        return listeners.length;
      }
      if (command === "plugin:event|unlisten") return;
      if (command === "set_unsaved") {
        state.unsaved = data.unsaved;
        return done(undefined);
      }
      if (command === "quit_app") {
        state.quits++;
        return done(undefined);
      }
      if (command === "project_file")
        return state.file?.id === data.id ? state.file : null;
      if (command === "release_project") {
        state.file = null;
        state.released++;
        return done(undefined);
      }
      if (command === "recent_projects")
        return [
          ...(state.file
            ? [{ id: "open", name: state.file.name, text: "" }]
            : []),
          ...state.recent,
        ].map(({ id, name, text }) => ({
          id,
          name,
          folder: "Albums",
          modified: text === null ? null : 1_790_000_000_000,
          missing: text === null,
          current: id === "open" && state.file?.id === data.id,
        }));
      if (command === "forget_recent") {
        state.recent = state.recent.filter((item) => item.id !== data.id);
        return done(undefined);
      }
      if (command === "open_project" || command === "open_recent") {
        const known = state.recent.find((item) => item.id === data?.id);
        if (command === "open_recent" && !known?.text)
          throw { code: "missing", message: "The project file was moved." };
        const next = known
          ? { name: known.name, text: known.text! }
          : state.opens.shift();
        if (!known) state.opened++;
        state.pending = next?.name ?? null;
        state.pendingLinks = {};
        state.pendingLinked = !!next?.text.startsWith(
          '{"format":"foliq-studio-opened"',
        );
        if (next && state.pendingLinked) {
          const { project, photos } = JSON.parse(next.text);
          for (const a of project.assets)
            if (a.version in photos)
              state.pendingLinks[a.version] = {
                filename: a.filename,
                status: photos[a.version],
              };
        }
        return done(new TextEncoder().encode(next?.text ?? "").buffer);
      }
      if (command === "choose_photos") {
        state.chosen = state.chooses.shift() ?? [];
        return done(state.chosen);
      }
      if (command === "take_dropped") {
        const { dropped } = state;
        state.chosen = dropped.names;
        state.dropped = { names: [], refused: [] };
        return done(dropped);
      }
      if (command === "link_photo" || command === "refresh_photo") {
        const filename =
          command === "link_photo"
            ? state.chosen[data.index]
            : state.links[data.from].filename;
        state.links[data.id] = { filename, status: "ready" };
        return done({ filename, bytes: 9, fingerprint: `sha-${data.id}` });
      }
      if (command === "remember_photos") return;
      // What a photograph says about its colors; the start is enough.
      if (command === "read_photo" && data.limit) {
        const file = await fetch("/demo/together.jpg");
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (state.untagged.includes(data.id))
          // Turns the profile into an unknown note.
          for (let at = 0; at < 4000; at++)
            if (bytes[at] === 0xff && bytes[at + 1] === 0xe2)
              bytes[at + 1] = 0xed;
        if (state.cmyk.includes(data.id))
          for (let at = 2; bytes[at] === 0xff;)
            if (bytes[at + 1] === 0xc0 || bytes[at + 1] === 0xc2) {
              bytes[at + 9] = 4;
              break;
            } else at += 2 + bytes[at + 2] * 256 + bytes[at + 3];
        return bytes.buffer;
      }
      if (command === "begin_export") {
        if (state.cancelsFile) return false;
        state.folder = { name: data.name, files: [], done: false };
        return done(true);
      }
      if (command === "export_page") {
        const name = decodeURIComponent(options.headers["x-file-name"]);
        if (state.fullAfter === state.folder!.files.length)
          throw "The disk is full. The file was not saved.";
        let picture = null;
        if (name.endsWith(".jpg")) {
          const image = await createImageBitmap(
            new Blob([data], { type: "image/jpeg" }),
          );
          const canvas = new OffscreenCanvas(image.width, image.height);
          const context = canvas.getContext("2d")!;
          context.drawImage(image, 0, 0);
          const dot = (x: number, y: number) => [
            ...context
              .getImageData(
                Math.floor(x * image.width),
                Math.floor(y * image.height),
                1,
                1,
              )
              .data.slice(0, 3),
          ];
          picture = {
            size: [image.width, image.height],
            ppi: data[14] * 256 + data[15],
            corner: dot(0.001, 0.001),
            // Where proofs have their watermark.
            mark: dot(0.99, 0.995),
          };
        }
        state.folder!.files.push({
          name,
          picture,
          text: picture ? "" : new TextDecoder().decode(data),
        });
        return done(undefined);
      }
      if (command === "finish_export") {
        if (state.folder!.files.length !== data.files)
          throw "pages are missing";
        state.folder!.done = true;
        return done(state.folder!.name);
      }
      if (command === "cancel_export") {
        state.folder = null;
        return done(undefined);
      }
      if (command === "save_file") {
        const name = decodeURIComponent(options.headers["x-file-name"]);
        state.files.push({ name, bytes: data.length });
        return done(!state.cancelsFile);
      }
      if (command === "check_photos") {
        state.checks++;
        // Another app changes a photograph right before this look at it.
        if (state.changes?.check === state.checks)
          state.links[state.changes.version].status = "changed";
        if (data.forgetOthers)
          for (const id of Object.keys(state.links))
            if (!data.ids.includes(id)) delete state.links[id];
        return done(
          Object.fromEntries(
            data.ids
              .filter((id: string) => id in state.links)
              .map((id: string) => [id, state.links[id].status]),
          ),
        );
      }
      if (command === "begin_conversion") {
        state.asked.push(data.name);
        state.target = state.dialogs.shift() ?? null;
        return done(state.target && "Wedding Photos");
      }
      if (command === "convert_photo") {
        if (state.slowCopy) await new Promise((done) => setTimeout(done, 400));
        const id = decodeURIComponent(options.headers["x-photo-id"]),
          filename = decodeURIComponent(options.headers["x-file-name"]);
        if (state.copies.length + 1 === state.failCopy)
          throw { code: "failed", message: "The disk is full." };
        state.copies.push(filename);
        state.links[id] = { filename, status: "ready" };
        const digest = await crypto.subtle.digest("SHA-256", data);
        return done({
          bytes: data.length,
          fingerprint: Array.from(new Uint8Array(digest), (b) =>
            b.toString(16).padStart(2, "0"),
          ).join(""),
        });
      }
      if (command === "cancel_conversion") {
        state.copies = [];
        state.links = {};
        state.target = null;
        return done(undefined);
      }
      if (command === "read_photo")
        return (await fetch("/demo/celebration.jpg")).arrayBuffer();
      if (command === "adopt_project") {
        if (!state.pending) return null;
        state.links = state.pendingLinks;
        state.file = {
          id: data.id,
          name: state.pending,
          revision: data.revision,
          linked: state.pendingLinked,
        };
        state.pending = null;
        return done(state.file);
      }
      if (command !== "save_project") throw `unexpected ${command}`;
      const header = (name: string) =>
        decodeURIComponent(options.headers[name]);
      const id = header("x-project-id"),
        mode = header("x-save-mode"),
        revision = Number(header("x-project-revision"));
      const format = header("x-project-format"),
        contents = JSON.parse(new TextDecoder().decode(data)),
        saved = format === "linked" ? contents : contents.project;
      if (
        format === "linked" &&
        saved.assets.some((a: any) => !a.source && !(a.version in state.links))
      )
        throw "a photograph has no link";
      if (
        mode === "convert" &&
        saved.assets.some((a: any) => !/^[0-9a-f]{64}$/.test(a.fingerprint))
      )
        throw "a photograph has no checksum";
      if (saved.id !== id || saved.revision !== revision)
        throw "the headers do not describe the data";
      if (state.error) throw state.error;
      if (mode === "auto" && state.autoError) throw state.autoError;
      let name: string | null | false =
        mode === "convert"
          ? state.target
          : state.file?.id === id && mode !== "saveAs" && state.file.name;
      if (mode === "auto" && !(name && state.file!.linked))
        return done({ status: "cancelled" });
      if (!name) {
        state.asked.push(header("x-file-name"));
        name = state.dialogs.shift() ?? false;
        if (!name) return done({ status: "cancelled" });
      }
      state.file = { id, name, revision, linked: format === "linked" };
      state.saves.push({ mode, revision, name, format });
      return done({ status: "saved", name, revision });
    };
    scope.__TAURI_INTERNALS__ = {
      invoke,
      convertFileSrc: (id: string) => `/demo/celebration.jpg?photo=${id}`,
      transformCallback: (callback: unknown) => callback,
    };
    scope.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
      // IDs count from 1.
      unregisterListener: (_: string, id: number) =>
        (listeners[id - 1].event = ""),
    };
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
  await expect(status(page)).toHaveText("Saving…");
  // The recovery copy alone must not look like a saved project.
  await page.waitForTimeout(900);
  await expect(status(page)).toHaveText("Saving…");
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

const dialog = (page: Page) =>
  page.getByRole("dialog", { name: /^Save changes to/ });
const answer = (page: Page, name: string) =>
  dialog(page).getByRole("button", { name, exact: true }).click();
const moved = { code: "missing", message: "The project file was moved." };
const portable = (id: string, name: string, revision = 4) =>
  JSON.stringify({
    format: "foliq-studio-portable",
    version: 1,
    project: { ...blankProject(name), id, revision },
    files: {},
  });
const title = (page: Page, name: string) =>
  page.getByRole("heading", { name, exact: true });
const save = async (page: Page, name: string) => {
  const { dialogs } = await native(page);
  await setNative(page, { dialogs: [name, ...dialogs] });
  await page.keyboard.press("ControlOrMeta+s");
  await expect(status(page)).toHaveText("Saved");
};

test("a saved project opens another without asking, then saves to that file", async ({
  page,
}) => {
  await save(page, "Wedding.foliq");
  await setNative(page, {
    opens: [{ name: "Other.foliq", text: portable("other", "Other album") }],
  });
  await page.locator(".asset-tile").first().click();
  await expect(page.locator(".tray-selected")).toHaveText("1 selected");
  await menu(page, "Open project…");
  await expect(title(page, "Other album")).toBeVisible();
  await expect(dialog(page)).toHaveCount(0);
  // Selected photos belong to the project that was left.
  await expect(page.locator(".tray-selected")).toHaveCount(0);
  await expect(status(page)).toHaveText("Saved");
  await expect(status(page)).toHaveAttribute("title", "Saved to Other.foliq");
  await page.reload();
  await expect(title(page, "Other album")).toBeVisible();
  await expect(status(page)).toHaveText("Saved");

  await menu(page, "Album settings");
  await page.getByLabel("Album name", { exact: true }).fill("Renamed");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(status(page)).toHaveText("Unsaved changes");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(status(page)).toHaveText("Saved");
  const state = await native(page);
  expect(state.saves.map((item) => item.name)).toEqual([
    "Wedding.foliq",
    "Other.foliq",
  ]);
  expect(state.asked).toHaveLength(1);
});

test("unsaved work asks first: Cancel keeps it, Save writes it, Don't save skips it", async ({
  page,
}) => {
  await save(page, "Wedding.foliq");
  await setNative(page, { autoError: moved });
  await rename(page, "Edited");
  const other = { name: "Other.foliq", text: portable("other", "Other album") };
  await setNative(page, { opens: [other] });

  await page.keyboard.press("ControlOrMeta+o");
  await expect(dialog(page)).toContainText("Wedding.foliq does not contain");
  await answer(page, "Cancel");
  await expect(dialog(page)).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+o");
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByLabel("Spread name")).toHaveValue("Edited");
  expect((await native(page)).opened).toBe(0);
  expect((await native(page)).saves).toHaveLength(1);

  await page.keyboard.press("ControlOrMeta+o");
  await answer(page, "Save");
  await expect(title(page, "Other album")).toBeVisible();
  let state = await native(page);
  expect(state.saves).toHaveLength(2);
  expect(state.saves[1].name).toBe("Wedding.foliq");

  await menu(page, "Album settings");
  await page.getByLabel("Album name", { exact: true }).fill("Discarded");
  await page.getByRole("button", { name: "Save settings" }).click();
  await setNative(page, {
    opens: [{ name: "Third.foliq", text: portable("third", "Third album") }],
  });
  await menu(page, "Open project…");
  await answer(page, "Don’t save");
  await expect(title(page, "Third album")).toBeVisible();
  state = await native(page);
  expect(state.saves).toHaveLength(2);
  expect(state.file!.name).toBe("Third.foliq");
});

test("a cancelled or failed save stops the switch", async ({ page }) => {
  await setNative(page, { dialogs: [null] });
  await menu(page, "Open project…");
  await expect(dialog(page)).toContainText("not been saved to a file yet");
  await answer(page, "Save");
  await expect.poll(async () => (await native(page)).asked.length).toBe(1);
  await expect(dialog(page)).toBeVisible();
  await setNative(page, {
    error: { code: "failed", message: "The disk is full." },
  });
  await answer(page, "Save");
  await expect(page.locator(".toast")).toContainText("The disk is full.");
  await expect(dialog(page)).toBeVisible();
  expect((await native(page)).opened).toBe(0);
  await answer(page, "Cancel");
  await expect(title(page, "A day to remember")).toBeVisible();
});

test("a cancelled, damaged or unsupported file leaves the project and its file alone", async ({
  page,
}) => {
  await save(page, "Wedding.foliq");
  const missing = JSON.parse(portable("x", "Missing photo"));
  missing.project.assets = [
    {
      id: "a",
      version: "v",
      filename: "lost.jpg",
      width: 10,
      height: 10,
    },
  ];
  await setNative(page, {
    opens: [
      null,
      { name: "Bad.foliq", text: "{ not json" },
      { name: "Null.foliq", text: "null" },
      { name: "V6.foliq", text: '{"format":"foliq-v6","version":6}' },
      { name: "Missing.foliq", text: JSON.stringify(missing) },
    ],
  });
  for (const [index, message] of [
    "",
    "damaged or is not a Foliq project",
    "Unsupported project",
    "Unsupported project",
    "",
  ].entries()) {
    await menu(page, "Open project…");
    await expect.poll(async () => (await native(page)).opened).toBe(index + 1);
    if (message) await expect(page.locator(".toast")).toContainText(message);
    await expect(page.locator(".app")).not.toHaveAttribute("inert");
    await expect(title(page, "A day to remember")).toBeVisible();
    await expect(status(page)).toHaveAttribute(
      "title",
      "Saved to Wedding.foliq",
    );
  }
  await rename(page, "Still editable");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(status(page)).toHaveText("Saved");
  expect((await native(page)).saves.at(-1)!.name).toBe("Wedding.foliq");
});

test("the frozen v1 file opens with its exact design", async ({ page }) => {
  const fixture = (name: string) =>
    readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8");
  const text = fixture("portable-v1.foliq");
  await save(page, "Wedding.foliq");
  await setNative(page, {
    opens: [{ name: "Old.foliq", text }],
  });
  await menu(page, "Open project…");
  await expect(title(page, "Fixture album")).toBeVisible();
  await expect(status(page)).toHaveAttribute("title", "Saved to Old.foliq");
  expect(await stored(page)).toEqual(JSON.parse(text).project);
});

test("a copy with the same ID never saves over the first file", async ({
  page,
}) => {
  await save(page, "Wedding.foliq");
  const { id } = (await native(page)).file!;
  await setNative(page, {
    opens: [{ name: "Copy.foliq", text: portable(id, "The copy", 1) }],
  });
  await menu(page, "Open project…");
  await expect(title(page, "The copy")).toBeVisible();
  const state = await native(page);
  expect(state.released).toBe(1);
  expect(state.file).toMatchObject({ id, name: "Copy.foliq", revision: 1 });
});

test("a recovery write failure keeps the current project open", async ({
  page,
}) => {
  await setNative(page, {
    opens: [{ name: "Other.foliq", text: portable("other", "Other album") }],
  });
  await rename(page, "Kept");
  await page.evaluate(() => {
    const scope = window as unknown as { restore: () => void };
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = () => {
      throw new DOMException("Storage is full", "QuotaExceededError");
    };
    scope.restore = () => (IDBObjectStore.prototype.put = original);
  });
  await menu(page, "Open project…");
  await answer(page, "Don’t save");
  await expect.poll(async () => (await native(page)).opened).toBe(1);
  await expect(page.locator(".app")).not.toHaveAttribute("inert");
  await expect(title(page, "A day to remember")).toBeVisible();
  expect((await native(page)).file).toBeNull();
  await page.evaluate(() =>
    (window as unknown as { restore: () => void }).restore(),
  );
  await rename(page, "Kept after failure");
  await page.waitForTimeout(1200);
  await page.reload();
  await expect(page.getByLabel("Spread name")).toHaveValue(
    "Kept after failure",
  );
});

test("a new project asks about unsaved work and never inherits the file", async ({
  page,
}) => {
  await save(page, "Wedding.foliq");
  await setNative(page, { autoError: moved });
  await rename(page, "Edited");
  await page.locator(".canvas-stage").focus();
  await page.keyboard.press("ControlOrMeta+n");
  await answer(page, "Don’t save");
  const form = page.getByRole("dialog", { name: "Start a new story" });
  await expect(form).toContainText("Full spread: 24 × 12 inches.");
  // The note about Undo is only for the browser.
  await expect(form).not.toContainText("Undo");
  await page.getByLabel("Album name", { exact: true }).fill("Another");
  await page.getByRole("button", { name: "Create album" }).click();
  await expect(title(page, "Another")).toBeVisible();
  await expect(status(page)).toHaveText("Not saved yet");
  await save(page, "Another.foliq");
  expect((await native(page)).saves.map((item) => item.name)).toEqual([
    "Wedding.foliq",
    "Another.foliq",
  ]);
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

/** Returns whether the app was held open to ask. */
const requestClose = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { requestClose: () => boolean }).requestClose(),
  );
const unsaved = async (page: Page) => (await native(page)).unsaved;
const quits = async (page: Page) => (await native(page)).quits;
const failStorage = (page: Page) =>
  page.evaluate(() => {
    IDBObjectStore.prototype.put = () => {
      throw new DOMException("Storage is full", "QuotaExceededError");
    };
  });

test("quitting never asks about untouched or saved work", async ({ page }) => {
  await expect.poll(() => unsaved(page)).toBe(false);
  await rename(page, "Edited");
  await expect.poll(() => unsaved(page)).toBe(true);
  await save(page, "Wedding.foliq");
  await expect.poll(() => unsaved(page)).toBe(false);
  await page.reload();
  await expect(status(page)).toHaveText("Saved");
  await expect.poll(() => unsaved(page)).toBe(false);
  await rename(page, "Edited later");
  await expect.poll(() => unsaved(page)).toBe(true);
  // Still true once autosave has written only the recovery copy.
  await page.waitForTimeout(900);
  expect(await unsaved(page)).toBe(true);
});

test("quitting with unsaved work asks: Cancel stays, Save writes the file and quits", async ({
  page,
}) => {
  await save(page, "Wedding.foliq");
  await setNative(page, { autoError: moved });
  await rename(page, "Edited");
  await expect.poll(() => unsaved(page)).toBe(true);
  expect(await requestClose(page)).toBe(true);
  await expect(dialog(page)).toContainText("Wedding.foliq does not contain");
  await requestClose(page);
  await expect(dialog(page)).toHaveCount(1);
  await answer(page, "Cancel");
  await expect(dialog(page)).toHaveCount(0);
  expect(await quits(page)).toBe(0);

  await requestClose(page);
  await expect(dialog(page)).toBeVisible();
  await setNative(page, {
    error: { code: "failed", message: "The disk is full." },
  });
  await answer(page, "Save");
  await expect(page.locator(".toast")).toContainText("The disk is full.");
  await expect(dialog(page)).toBeVisible();
  expect(await quits(page)).toBe(0);
  await setNative(page, { error: null });
  await answer(page, "Save");
  await expect.poll(() => quits(page)).toBe(1);
  expect((await native(page)).saves).toHaveLength(2);
});

test("quitting without saving keeps the very latest edit for the next launch", async ({
  page,
}) => {
  await save(page, "Wedding.foliq");
  await setNative(page, { autoError: moved });
  await rename(page, "Edited just before quitting");
  await expect.poll(() => unsaved(page)).toBe(true);
  await requestClose(page);
  await expect(dialog(page)).toContainText("Foliq keeps this work on this Mac");
  await answer(page, "Quit without saving");
  await expect.poll(() => quits(page)).toBe(1);
  expect((await native(page)).saves).toHaveLength(1);
  await page.reload();
  await expect(page.getByLabel("Spread name")).toHaveValue(
    "Edited just before quitting",
  );
  await expect(status(page)).toHaveText("Save failed");
});

test("quitting warns when the recovery copy cannot be written either", async ({
  page,
}) => {
  await rename(page, "Edited");
  await failStorage(page);
  await expect.poll(() => unsaved(page)).toBe(true);
  await requestClose(page);
  await expect(dialog(page)).toContainText("your changes will be lost");
  expect(await quits(page)).toBe(0);
});

// The frozen linked album as Rust hands it over, without any path.
const opened = (photos: Record<string, string>) => {
  const { project } = JSON.parse(
    readFileSync(
      new URL("../fixtures/linked-v1/Album.foliq", import.meta.url),
      "utf8",
    ),
  );
  return JSON.stringify({ format: "foliq-studio-opened", project, photos });
};
const allReady = {
  "photo-1-v1": "ready",
  "photo-2-v1": "ready",
  "photo-3-v1": "ready",
};
const openLinked = async (page: Page, photos: Record<string, string>) => {
  await setNative(page, {
    opens: [{ name: "Album.foliq", text: opened(photos) }],
  });
  await menu(page, "Open project…");
  await answer(page, "Don’t save");
  await expect(title(page, "Fixture album")).toBeVisible();
};
const setPhoto = async (page: Page, version: string, status: string) => {
  const { links } = await native(page);
  links[version].status = status;
  await setNative(page, { links });
};
const refocus = (page: Page) =>
  page.evaluate(() => window.dispatchEvent(new Event("focus")));
const stored = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<any>((resolve, reject) => {
        const open = indexedDB.open("foliq-studio-alpha");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const read = db
            .transaction("documents")
            .objectStore("documents")
            .get("active");
          read.onerror = () => reject(read.error);
          read.onsuccess = () => {
            db.close();
            resolve(read.result.project);
          };
        };
      }),
  );
const tile = (page: Page, name: string) =>
  page.locator(".asset-tile", { hasText: name });
const view = (page: Page, name: RegExp) =>
  page.getByRole("button", { name }).first().click();

test("new photos are linked, saved without originals and kept after a restart", async ({
  page,
}) => {
  await setNative(page, { chooses: [[], ["DSC_1.jpg", "DSC_2.jpg"]] });
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect.poll(async () => (await native(page)).chooses.length).toBe(1);
  await expect(status(page)).toHaveText("Not saved yet");
  await expect(page.locator(".asset-tile")).toHaveCount(8);
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.locator(".toast")).toContainText("2 photos imported");
  await expect(tile(page, "DSC_2.jpg").locator("img")).toBeVisible();
  await save(page, "Wedding.foliq");
  expect((await native(page)).saves).toMatchObject([{ format: "linked" }]);

  await page.reload();
  await expect(tile(page, "DSC_1.jpg").locator("img")).toBeVisible();
  await expect(status(page)).toHaveText("Saved");
});

test("missing and changed photos are marked, block export and recover", async ({
  page,
}) => {
  await openLinked(page, {
    ...allReady,
    "photo-1-v1": "missing",
    "photo-2-v1": "changed",
  });
  await expect(page.locator(".toast")).toContainText("2 photos are missing");
  await expect(status(page)).toHaveText("Saved");
  await expect(tile(page, "Majlis é.jpg").locator("img")).toBeVisible();
  const tiles = tile(page, "DSC_0001.jpg");
  await expect(tiles.nth(0)).toContainText("Original missing");
  await expect(tiles.nth(1)).toContainText("Changed on disk");
  await expect(tiles.locator("img")).toHaveCount(0);

  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("menuitem", { name: /for Proof/ }).click();
  await expect(page.getByRole("dialog")).toContainText(
    "2 errors must be resolved",
  );
  await expect(
    page.getByRole("dialog").getByRole("button", { name: "Export proof" }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");

  // The drive is connected again, and the photo itself is the same one.
  await setPhoto(page, "photo-1-v1", "ready");
  await refocus(page);
  await expect(tiles.nth(0).locator("img")).toBeVisible();
  await expect(status(page)).toHaveText("Saved");
});

test("refreshing a changed photo uses the file in its place and keeps the crop", async ({
  page,
}) => {
  await openLinked(page, allReady);
  const before = JSON.parse(opened(allReady)).project;
  await setPhoto(page, "photo-1-v1", "changed");
  await refocus(page);
  await expect(page.locator(".toast")).toContainText("1 photo is missing");
  await view(page, /^Retouch/);
  const row = page.locator(".table-row", { hasText: "Camera A" });
  await expect(row).toContainText("Changed on disk");
  await row.getByRole("button", { name: "Refresh" }).click();
  await expect(page.locator(".toast")).toContainText("existing crops");
  await expect(row).toContainText("Original available");
  await expect(status(page)).toHaveText("Saved");
  expect((await native(page)).saves).toMatchObject([
    { mode: "auto", name: "Album.foliq" },
  ]);
  await expect
    .poll(async () => (await stored(page)).assets[0].version)
    .not.toBe("photo-1-v1");
  const after = await stored(page);
  expect(after.spreads).toEqual(before.spreads);
  expect(after.assets.slice(1)).toEqual(before.assets.slice(1));
});

test("a photo that changes just before export is not exported", async ({
  page,
}) => {
  await openLinked(page, allReady);
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("menuitem", { name: /for Proof/ }).click();
  await setPhoto(page, "photo-2-v1", "changed");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Export proof" })
    .click();
  await expect(page.locator(".toast")).toContainText(
    /Nothing was exported\. Spread \d, photo \d: .+ was changed outside Foliq/,
  );
  await expect(
    page.getByRole("dialog").getByRole("button", { name: "Export proof" }),
  ).toBeDisabled();
  expect((await native(page)).files).toEqual([]);
});

/** The linked album, with the dimensions of the picture the tests show. */
const openForExport = async (page: Page, photos: Record<string, string>) => {
  const next = JSON.parse(opened(photos));
  for (const a of next.project.assets)
    Object.assign(a, { width: 1600, height: 1067 });
  await setNative(page, {
    opens: [{ name: "Album.foliq", text: JSON.stringify(next) }],
  });
  await menu(page, "Open project…");
  await answer(page, "Don’t save");
  await expect(title(page, "Fixture album")).toBeVisible();
};
const openExport = async (page: Page) => {
  const { checks } = await native(page);
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("menuitem", { name: /for Proof/ }).click();
  // Opening the window looks at the photographs once.
  await expect
    .poll(async () => (await native(page)).checks)
    .toBeGreaterThan(checks);
};
const exportNow = (page: Page) =>
  page
    .getByRole("dialog")
    .getByRole("button", { name: "Export proof" })
    .click();

test("a photo that changes while the pages are made stops the export", async ({
  page,
}) => {
  await openForExport(page, allReady);
  await openExport(page);
  const { checks } = await native(page);
  // The first look is right before the pages are made, the second after.
  await setNative(page, {
    changes: { check: checks + 2, version: "photo-2-v1" },
  });
  await exportNow(page);
  await expect(page.locator(".toast")).toContainText(/changed outside Foliq/);
  const state = await native(page);
  expect(state.checks).toBe(checks + 2);
  expect(state.files).toEqual([]);

  // Put back, it is exported; giving up in the save window claims nothing.
  await setNative(page, { changes: null, cancelsFile: true });
  await setPhoto(page, "photo-2-v1", "ready");
  await refocus(page);
  await exportNow(page);
  await expect.poll(async () => (await native(page)).files.length).toBe(1);
  await expect(page.locator(".busy-indicator")).toHaveCount(0);
  await expect(page.locator(".toast")).not.toContainText("proof exported");
  await setNative(page, { cancelsFile: false });
  await exportNow(page);
  await expect(page.locator(".toast")).toContainText("screen proof exported");
});

test("a missing photo blocks only the spreads it is on", async ({ page }) => {
  await openForExport(page, { ...allReady, "photo-3-v1": "missing" });
  const { spreads, assets } = await stored(page);
  const gone = assets.find((a: any) => a.version === "photo-3-v1").id;
  const has = (s: any) => s.frames.some((f: any) => f.assetId === gone);
  const thumbs = page.locator(".spread-thumb");
  const check = page.locator(".export-check");
  for (const at of [
    spreads.findIndex((s: any) => !has(s)),
    spreads.findIndex(has),
  ]) {
    await thumbs.nth(at).click();
    await openExport(page);
    await expect(check).toContainText("must be resolved");
    await page.getByLabel("Export scope").selectOption("current");
    if (has(spreads[at])) await expect(check).toContainText("must be resolved");
    else {
      await expect(check).toContainText("Ready for a screen proof");
      await exportNow(page);
      await expect(page.locator(".toast")).toContainText("proof exported");
      expect((await native(page)).files[0].name).toMatch(/\.jpg$/);
      continue;
    }
    await page.keyboard.press("Escape");
  }
});

test("an original with other dimensions is not exported", async ({ page }) => {
  await openLinked(page, allReady);
  await openExport(page);
  await exportNow(page);
  await expect(page.locator(".toast")).toContainText(
    /Nothing was exported\. .+ on spread 1 no longer has the same dimensions/,
  );
  expect((await native(page)).files).toEqual([]);
});

test("an export can be stopped and then saves nothing", async ({ page }) => {
  await openForExport(page, allReady);
  await openExport(page);
  for (const stop of [
    () => page.getByRole("button", { name: "Stop", exact: true }).click(),
    () => page.keyboard.press("Escape"),
  ]) {
    await setNative(page, { hold: true });
    await exportNow(page);
    await expect(page.locator(".busy-indicator")).toBeVisible();
    await stop();
    await setNative(page, { hold: false });
    await expect(page.locator(".busy-indicator")).toHaveCount(0);
    await expect(page.locator(".toast")).toContainText("Export stopped");
    expect((await native(page)).files).toEqual([]);
  }
});

const openPrint = async (page: Page) => {
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("menuitem", { name: /for Print/ }).click();
  await expect(page.locator(".export-check")).not.toContainText("Checking");
};
const printNow = (page: Page) =>
  page
    .getByRole("dialog")
    .getByRole("button", { name: /^Export( anyway)?$/ })
    .click();

test("print export writes every page in full size to a folder, without a watermark", async ({
  page,
}) => {
  await openForExport(page, allReady);
  await openPrint(page);
  const check = page.locator(".export-check");
  // The photos have 1600 pixels: too few for a page, and it says so first.
  await expect(check).toContainText("Look at this before you print");
  await expect(check).toContainText("3 low resolution (spread 1, 2)");
  await expect(
    page.getByRole("dialog").getByRole("button", { name: "Export anyway" }),
  ).toBeEnabled();
  await printNow(page);
  await expect(page.locator(".toast")).toContainText(
    /2 pages for print saved in “Foliq-Fixture album-R\d+-print”/,
  );
  const { folder } = await native(page);
  expect(folder!.done).toBe(true);
  expect(folder!.files.map((f) => f.name)).toEqual([
    "001-opening.jpg",
    "002-spread.jpg",
    "export-report.json",
  ]);
  const [one, two, report] = folder!.files;
  expect(one.picture).toMatchObject({ size: [3600, 3600], ppi: 300 });
  expect(two.picture).toMatchObject({ size: [7200, 3600], ppi: 300 });
  const { background } = (await stored(page)).spreads[1];
  const color = [1, 3, 5].map((i) => parseInt(background.slice(i, i + 2), 16));
  for (const [i, value] of two.picture!.mark.entries())
    expect(Math.abs(value - color[i])).toBeLessThan(4);
  expect(JSON.parse(report.text)).toMatchObject({
    type: "print",
    ppi: 300,
    certifiedByLab: false,
    pages: [{ width: 3600 }, { width: 7200 }],
  });
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("the open spread is saved as one print file in another resolution", async ({
  page,
}) => {
  await openForExport(page, allReady);
  await page.locator(".spread-thumb").nth(1).click();
  await openPrint(page);
  const dialog = page.getByRole("dialog");
  const ppi = dialog.getByLabel("Resolution (PPI)");
  await expect(ppi).toHaveValue("300");
  for (const wrong of ["", "72", "300.5", "900"]) {
    await ppi.fill(wrong);
    await expect(dialog).toContainText("whole number from 150 to 600");
    await expect(
      dialog.getByRole("button", { name: /^Export/ }),
    ).toBeDisabled();
  }
  await ppi.fill("600");
  await expect(dialog).toContainText("Choose a lower resolution");
  await ppi.fill("200");
  await dialog.getByLabel("Export scope").selectOption("current");
  await printNow(page);
  await expect(page.locator(".toast")).toContainText("1 page for print saved");
  const { files, folder } = await native(page);
  expect(folder).toBeNull();
  expect(files[0].name).toMatch(/-print\.jpg$/);
});

test("photos with colors that cannot be handled stop print, not a proof", async ({
  page,
}) => {
  await openForExport(page, allReady);
  await setNative(page, { cmyk: ["photo-1-v1"], untagged: ["photo-2-v1"] });
  await openPrint(page);
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("1 error must be resolved");
  await expect(dialog).toContainText("is CMYK");
  await expect(dialog.getByRole("button", { name: /^Export/ })).toBeDisabled();
  await dialog.getByRole("button", { name: "Review" }).click();
  for (const found of ["CMYK photo", "No color profile"])
    await expect(page.locator(".findings")).toContainText(found);
  // It is on spread 2; the first page can be printed.
  await view(page, /^Editor/);
  await page.locator(".spread-thumb").first().click();
  await openPrint(page);
  await dialog.getByLabel("Export scope").selectOption("current");
  await expect(
    dialog.getByRole("button", { name: "Export anyway" }),
  ).toBeEnabled();
  await page.keyboard.press("Escape");
  await openExport(page);
  await expect(dialog).toContainText("Ready for a screen proof");
});

test("a print export that fails or is stopped leaves no folder", async ({
  page,
}) => {
  await openForExport(page, allReady);
  await openPrint(page);
  const toast = page.locator(".toast"),
    busy = page.locator(".busy-indicator");
  await setNative(page, { fullAfter: 1 });
  await printNow(page);
  await expect(toast).toContainText("The disk is full");
  await expect(busy).toHaveCount(0);
  expect((await native(page)).folder).toBeNull();

  // Changed after the pages were written: right before the folder is named.
  const { checks } = await native(page);
  await setNative(page, {
    fullAfter: -1,
    changes: { check: checks + 2, version: "photo-2-v1" },
  });
  await printNow(page);
  await expect(toast).toContainText("changed outside Foliq");
  await expect(busy).toHaveCount(0);
  expect((await native(page)).folder).toBeNull();
  await setPhoto(page, "photo-2-v1", "ready");
  await refocus(page);

  await printNow(page);
  await expect(busy).toContainText("Page 1 of 2");
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(toast).toContainText("Export stopped");
  await expect(busy).toHaveCount(0);
  expect((await native(page)).folder).toBeNull();

  // Giving up when asked for a folder says nothing and changes nothing.
  await setNative(page, { cancelsFile: true });
  await printNow(page);
  await expect(busy).toHaveCount(0);
  await expect(toast).not.toContainText("saved in");
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("a project that contains its originals keeps doing so", async ({
  page,
}) => {
  const text = readFileSync(
    new URL("../fixtures/portable-v1.foliq", import.meta.url),
    "utf8",
  );
  await setNative(page, { opens: [{ name: "Old.foliq", text }] });
  await menu(page, "Open project…");
  await answer(page, "Don’t save");
  await expect(title(page, "Fixture album")).toBeVisible();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await (await chooser).setFiles("public/demo/together.jpg");
  await expect(tile(page, "together.jpg").locator("img")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+s");
  await expect(status(page)).toHaveText("Saved");
  expect((await native(page)).saves).toMatchObject([
    { format: "portable", name: "Old.foliq" },
  ]);
});

const openOld = async (page: Page) => {
  const old = JSON.parse(
    readFileSync(
      new URL("../fixtures/portable-v1.foliq", import.meta.url),
      "utf8",
    ),
  );
  // As in projects that still contain the sample photos.
  Object.assign(old.project.assets[0], {
    bytes: 0,
    fingerprint: "bundled-celebration",
  });
  const text = JSON.stringify(old);
  await setNative(page, { opens: [{ name: "Old.foliq", text }] });
  await menu(page, "Open project…");
  await answer(page, "Don’t save");
  await expect(title(page, "Fixture album")).toBeVisible();
};
const convertNow = (page: Page) =>
  page
    .getByRole("button", { name: "Choose where to save…", exact: true })
    .click();
const linkedFooter = (page: Page) => page.getByText("Linked to your folders");

test("an old project becomes a linked one in a new file", async ({ page }) => {
  await openOld(page);
  await rename(page, "Before");
  await setNative(page, { dialogs: ["Wedding.foliq"] });
  await menu(page, "Convert to linked photos…");
  await expect(page.getByRole("dialog")).toContainText(
    "Old.foliq stays as it is",
  );
  await convertNow(page);
  await expect(page.locator(".toast")).toContainText(
    "Saved to Wedding.foliq. Its photos are in “Wedding Photos”.",
  );
  await expect(status(page)).toHaveText("Saved");
  await expect(linkedFooter(page)).toBeAttached();
  const state = await native(page);
  expect(state.asked).toEqual(["Fixture album linked.foliq"]);
  expect(state.copies.length).toBeGreaterThan(0);
  expect(state.saves).toMatchObject([
    { mode: "convert", format: "linked", name: "Wedding.foliq" },
  ]);
  // The same photos, so earlier edits can still be undone and saved.
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await native(page)).saves.length).toBe(2);
  await expect(status(page)).toHaveText("Saved");
  expect((await native(page)).saves[1]).toMatchObject({
    mode: "auto",
    format: "linked",
    name: "Wedding.foliq",
  });
  await page.reload();
  await expect(linkedFooter(page)).toBeAttached();
  await expect(status(page)).toHaveText("Saved");
  await page.getByLabel("Project menu", { exact: true }).click();
  await expect(
    page.getByRole("menuitem", { name: "Convert to linked photos…" }),
  ).toHaveCount(0);
});

test("a cancelled, failed or stopped conversion leaves the project alone", async ({
  page,
}) => {
  await openOld(page);
  const unchanged = async () => {
    await expect(page.getByText("Stored locally")).toBeAttached();
    await expect(status(page)).toHaveText("Saved");
    await expect(status(page)).toHaveAttribute("title", "Saved to Old.foliq");
    expect(await native(page)).toMatchObject({ copies: [], saves: [] });
  };
  await menu(page, "Convert to linked photos…");
  await convertNow(page);
  await expect(
    page.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeVisible();
  await unchanged();

  await setNative(page, { dialogs: ["Wedding.foliq"], failCopy: 2 });
  await convertNow(page);
  await expect(page.locator(".toast")).toContainText("The disk is full.");
  await unchanged();

  await setNative(page, {
    dialogs: ["Wedding.foliq"],
    failCopy: 0,
    slowCopy: true,
  });
  await convertNow(page);
  await expect(page.getByRole("dialog")).toContainText("Copying photo 1 of");
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeVisible();
  await unchanged();
});

const saves = async (page: Page) => (await native(page)).saves;

test("later edits reach the project file on their own", async ({ page }) => {
  await rename(page, "Before the first save");
  await page.waitForTimeout(2600);
  expect(await native(page)).toMatchObject({ saves: [], asked: [] });
  await expect(status(page)).toHaveText("Not saved yet");

  await save(page, "Wedding.foliq");
  await page.waitForTimeout(2600);
  expect(await saves(page)).toHaveLength(1);
  for (const name of ["One", "One two", "One two three"]) {
    await rename(page, name);
    await page.waitForTimeout(300);
  }
  await expect(status(page)).toHaveText("Saving…");
  await expect(status(page)).toHaveText("Saved");
  // One write after the pause, with the last edit, and no message in the way.
  const { file, saves: written, asked } = await native(page);
  expect(written.map((item) => item.mode)).toEqual(["save", "auto"]);
  expect(file!.revision).toBe((await stored(page)).revision);
  expect(asked).toHaveLength(1);
  await expect(page.getByLabel("Spread name")).toBeFocused();
});

test("a project that contains its photos is saved only when asked", async ({
  page,
}) => {
  const old = { name: "Empty.foliq", text: portable("old", "Empty album") };
  await setNative(page, { opens: [old] });
  await menu(page, "Open project…");
  await answer(page, "Don’t save");
  await expect(title(page, "Empty album")).toBeVisible();
  await menu(page, "Album settings");
  await page.getByLabel("Album name", { exact: true }).fill("Renamed");
  await page.getByRole("button", { name: "Save settings" }).click();
  await page.waitForTimeout(2600);
  await expect(status(page)).toHaveText("Unsaved changes");
  expect(await saves(page)).toHaveLength(0);
});

test("a failed autosave says so once, then recovers with the next edit", async ({
  page,
}) => {
  await save(page, "Wedding.foliq");
  await setNative(page, { autoError: moved });
  await rename(page, "First");
  await expect(page.locator(".toast")).toContainText("was moved");
  await expect(status(page)).toHaveText("Save failed");
  await page.locator(".toast").getByRole("button").click();
  await rename(page, "Second");
  await page.waitForTimeout(2600);
  await expect(page.locator(".toast")).toBeHidden();
  await expect(status(page)).toHaveText("Save failed");
  await setNative(page, { autoError: null });
  await rename(page, "Third");
  await expect(status(page)).toHaveText("Saved");
  expect(await saves(page)).toHaveLength(2);
});

test("quitting or switching saves the last edit instead of asking", async ({
  page,
}) => {
  await save(page, "Wedding.foliq");
  await rename(page, "Just before quitting");
  await expect.poll(() => unsaved(page)).toBe(true);
  expect(await requestClose(page)).toBe(true);
  await expect.poll(() => quits(page)).toBe(1);
  expect(await saves(page)).toHaveLength(2);
  await expect(dialog(page)).toHaveCount(0);

  await rename(page, "Just before opening");
  await setNative(page, {
    opens: [{ name: "Other.foliq", text: portable("other", "Other album") }],
  });
  await page.keyboard.press("ControlOrMeta+o");
  await expect(title(page, "Other album")).toBeVisible();
  expect((await saves(page)).map((item) => item.name)).toEqual(
    Array(3).fill("Wedding.foliq"),
  );
  expect((await native(page)).file!.name).toBe("Other.foliq");
});

test("work recovered after a crash reaches the project file", async ({
  page,
}) => {
  await save(page, "Wedding.foliq");
  await rename(page, "Before the crash");
  await expect
    .poll(async () => JSON.stringify(await stored(page)))
    .toContain("Before the crash");
  await page.reload();
  await expect(status(page)).toHaveText("Saved");
  expect((await saves(page)).map((item) => item.mode)).toEqual([
    "save",
    "auto",
  ]);
});

const start = (page: Page) =>
  page.getByRole("dialog", { name: "Foliq Studio" });
const launch = async (page: Page) => {
  await page.evaluate(() =>
    localStorage.setItem("foliq-projects-at-launch", "yes"),
  );
  await page.reload();
  await expect(start(page)).toBeVisible();
};

test("Foliq opens with the recent projects, and one click opens another", async ({
  page,
}) => {
  await save(page, "Wedding.foliq");
  await setNative(page, {
    recent: [
      { id: "r1", name: "Other.foliq", text: portable("other", "Other album") },
      { id: "r2", name: "Gone.foliq", text: null },
    ],
  });
  await launch(page);
  await expect(start(page)).toContainText("Continue with “A day to remember”");
  await expect(start(page)).toContainText("Saved to Wedding.foliq");
  await expect(start(page).getByRole("listitem")).toHaveCount(3);
  // The open project is marked, cannot be removed, and is not read again.
  const open = start(page).getByRole("button", { name: /^Wedding Open now/ });
  await expect(
    start(page).getByRole("button", { name: "Remove Wedding" }),
  ).toHaveCount(0);
  await open.click();
  await expect(start(page)).toHaveCount(0);
  await expect(title(page, "A day to remember")).toBeVisible();
  await menu(page, "Recent projects…");
  await expect(
    start(page).getByRole("button", { name: /^Gone Not found/ }),
  ).toBeDisabled();
  await start(page).getByRole("button", { name: "Remove Gone" }).click();
  await expect(start(page).getByRole("listitem")).toHaveCount(2);
  expect((await native(page)).recent.map((item) => item.id)).toEqual(["r1"]);

  await start(page)
    .getByRole("button", { name: /^Other Albums/ })
    .click();
  await expect(title(page, "Other album")).toBeVisible();
  await expect(start(page)).toHaveCount(0);
  await expect(status(page)).toHaveAttribute("title", "Saved to Other.foliq");
  expect((await native(page)).opened).toBe(0);
});

test("continuing changes nothing, and the start screen can be turned off", async ({
  page,
}) => {
  await rename(page, "Edited");
  await page.waitForTimeout(900);
  await launch(page);
  await expect(start(page)).toContainText("Not saved yet");
  await expect(start(page)).toContainText("Projects you save or open");
  await start(page).getByLabel("Show this screen when Foliq opens").uncheck();
  await start(page)
    .getByRole("button", { name: /^Continue with/ })
    .click();
  await expect(start(page)).toHaveCount(0);
  await expect(page.getByLabel("Spread name")).toHaveValue("Edited");
  await page.reload();
  await expect(status(page)).toHaveText("Not saved yet");
  await expect(start(page)).toHaveCount(0);
  expect((await native(page)).saves).toEqual([]);
  // It is always available from the menu.
  await menu(page, "Recent projects…");
  await expect(start(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(start(page)).toHaveCount(0);
});

test("a recent project never replaces unsaved work without asking", async ({
  page,
}) => {
  await rename(page, "Edited");
  await setNative(page, {
    recent: [
      { id: "r1", name: "Other.foliq", text: portable("other", "Other album") },
    ],
  });
  await menu(page, "Recent projects…");
  await start(page)
    .getByRole("button", { name: /^Other Albums/ })
    .click();
  await answer(page, "Cancel");
  await expect(title(page, "A day to remember")).toBeVisible();
  await expect(page.getByLabel("Spread name")).toHaveValue("Edited");

  await setNative(page, { dialogs: ["Wedding.foliq"] });
  await menu(page, "Recent projects…");
  await start(page)
    .getByRole("button", { name: /^Other Albums/ })
    .click();
  await answer(page, "Save");
  await expect(title(page, "Other album")).toBeVisible();
  expect((await native(page)).saves.map((item) => item.name)).toEqual([
    "Wedding.foliq",
  ]);
});

test("the start screen stays when nothing is opened", async ({ page }) => {
  await save(page, "Wedding.foliq");
  await setNative(page, {
    opens: [null],
    recent: [
      { id: "r1", name: "Other.foliq", text: portable("other", "Other album") },
      { id: "r2", name: "Broken.foliq", text: "not a project" },
    ],
  });
  await launch(page);
  await start(page).getByRole("button", { name: "Open project…" }).click();
  await expect.poll(async () => (await native(page)).opened).toBe(1);
  await expect(start(page)).toBeVisible();
  await start(page)
    .getByRole("button", { name: /^Broken/ })
    .click();
  await expect(page.locator(".toast")).toBeVisible();
  await expect(start(page)).toBeVisible();
  // The file disappears after the list was shown.
  await setNative(page, {
    recent: [{ id: "r1", name: "Other.foliq", text: null }],
  });
  await start(page)
    .getByRole("button", { name: /^Other Albums/ })
    .click();
  await expect(page.locator(".toast")).toContainText("was moved");
  await expect(
    start(page).getByRole("button", { name: /^Other Not found/ }),
  ).toBeDisabled();
  await expect(start(page)).toContainText("Saved to Wedding.foliq");
  await page.keyboard.press("ControlOrMeta+n");
  await expect(
    page.getByRole("dialog", { name: "Start a new story" }),
  ).toBeVisible();
});

const emit = (page: Page, event: string, payload?: unknown) =>
  page.evaluate(([event, payload]) => (window as any).emit(event, payload), [
    event,
    payload,
  ] as const);

test("photos and folders dropped from Finder are linked, in every view", async ({
  page,
}) => {
  const hint = page.locator(".files-over");
  await expect(hint).toHaveCount(0);
  await emit(page, "files-over", true);
  await expect(hint).toBeVisible();
  await emit(page, "files-over", false);
  await expect(hint).toHaveCount(0);

  await setNative(page, {
    dropped: { names: ["DSC_1.jpg", "DSC_2.jpg"], refused: ["notes.txt"] },
  });
  await emit(page, "files-over", true);
  await emit(page, "files-dropped");
  await expect(page.locator(".toast")).toContainText(
    "2 photos imported; 1 skipped, such as notes.txt",
  );
  await expect(hint).toHaveCount(0);
  await expect(tile(page, "DSC_2.jpg").locator("img")).toBeVisible();
  await expect(page.locator(".asset-tile")).toHaveCount(10);

  await page
    .getByRole("button", { name: "Storyboard", exact: true })
    .first()
    .click();
  await setNative(page, { dropped: { names: ["DSC_3.jpg"], refused: [] } });
  await emit(page, "files-dropped");
  await expect(page.locator(".toast")).toContainText("1 photo imported");
  await page.getByRole("button", { name: "Editor", exact: true }).click();
  await expect(page.locator(".asset-tile")).toHaveCount(11);
  await save(page, "Wedding.foliq");
  expect((await native(page)).saves).toMatchObject([{ format: "linked" }]);
});

test("dropped photos are copied into a project that contains its originals", async ({
  page,
}) => {
  await openOld(page);
  const before = await page.locator(".asset-tile").count();
  await setNative(page, { dropped: { names: ["DSC_9.jpg"], refused: [] } });
  await emit(page, "files-dropped");
  await expect(page.locator(".toast")).toContainText("1 photo imported");
  await expect(tile(page, "DSC_9.jpg").locator("img")).toBeVisible();
  await expect(page.locator(".asset-tile")).toHaveCount(before + 1);
  await page.keyboard.press("ControlOrMeta+s");
  await expect(status(page)).toHaveText("Saved");
  expect((await native(page)).saves).toMatchObject([{ format: "portable" }]);
});

test("a drop without photos, or behind an open window, changes nothing", async ({
  page,
}) => {
  await setNative(page, { dropped: { names: [], refused: ["album.pdf"] } });
  await emit(page, "files-dropped");
  await expect(page.locator(".toast")).toContainText("album.pdf is no photo");
  await emit(page, "files-dropped");
  await expect(page.locator(".toast")).toContainText("no JPEG, PNG or WebP");

  await menu(page, "New project");
  await expect(page.getByRole("dialog")).toBeVisible();
  await setNative(page, { dropped: { names: ["DSC_1.jpg"], refused: [] } });
  await emit(page, "files-over", true);
  await expect(page.locator(".files-over")).toHaveCount(0);
  await emit(page, "files-dropped");
  await expect(page.locator(".toast")).toContainText("Close this window first");
  await page.keyboard.press("Escape");
  await expect(page.locator(".asset-tile")).toHaveCount(8);
  await expect(status(page)).toHaveText("Not saved yet");
});
