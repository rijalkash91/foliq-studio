import { test, expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { unzipSync } from "fflate";
const snapshot = async (page: Page) =>
  page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open("foliq-studio-alpha", 1);
      r.onsuccess = () => resolve(r.result);
      r.onerror = reject;
    });
    return new Promise<any>((resolve, reject) => {
      const r = db
        .transaction("documents")
        .objectStore("documents")
        .get("active");
      r.onsuccess = () => {
        db.close();
        resolve(r.result);
      };
      r.onerror = reject;
    });
  });
const workspace = async (page: Page, name: string) => {
  await page.getByRole("button", { name: /^Workspace:/ }).click();
  await page
    .getByRole("menuitemradio", { name: new RegExp(name, "i") })
    .click();
};
const fileAction = async (page: Page, name: string) => {
  await page.getByLabel("Project menu", { exact: true }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
};
const saved = async (page: Page) =>
  expect(page.locator(".save-status")).toHaveText("All changes saved");
test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "A day to remember" }),
  ).toBeVisible();
  await saved(page);
});
test("opens an offline demo and switches workspaces without changing the document", async ({
  page,
}) => {
  const before = await snapshot(page);
  expect(before.project.assets).toHaveLength(8);
  expect(before.project.spreads).toHaveLength(6);
  const remote: string[] = [];
  page.on("request", (r) => {
    if (
      r.url().startsWith("http") &&
      !r.url().startsWith("http://127.0.0.1:1420")
    )
      remote.push(r.url());
  });
  await workspace(page, "studio");
  await expect(page.locator(".asset-panel.horizontal")).toBeVisible();
  await workspace(page, "focus");
  await expect(page.locator(".inspector")).not.toBeVisible();
  await workspace(page, "essentials");
  await page.getByRole("button", { name: "Switch to dark theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: "Switch to light theme" }).click();
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(page.locator(".canvas-stage .interactive")).toHaveCount(0);
  await page.getByRole("button", { name: "Editor", exact: true }).click();
  expect((await snapshot(page)).project).toEqual(before.project);
  expect(remote).toEqual([]);
  await page.screenshot({
    path: "test-results/foliq-studio-light.png",
    fullPage: true,
  });
});
test("recovers an edited crop after reload and keeps durable undo/redo", async ({
  page,
}) => {
  await page.locator(".active-paper .photo-frame").first().click();
  await page.getByLabel("Crop zoom").fill("2");
  await saved(page);
  const crop = (await snapshot(page)).project.spreads[1].frames[0].crop;
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "A day to remember" }),
  ).toBeVisible();
  await saved(page);
  expect((await snapshot(page)).project.spreads[1].frames[0].crop).toEqual(
    crop,
  );
  await page.getByRole("button", { name: "Undo · ⌘Z", exact: true }).click();
  await saved(page);
  expect((await snapshot(page)).project.spreads[1].frames[0].crop).not.toEqual(
    crop,
  );
  await page.getByRole("button", { name: "Redo · ⇧⌘Z", exact: true }).click();
  await saved(page);
  expect((await snapshot(page)).project.spreads[1].frames[0].crop).toEqual(
    crop,
  );
});
test("imports managed originals and carries them through portable backup and restore", async ({
  page,
}) => {
  await page
    .locator("input[type=file]")
    .first()
    .setInputFiles("public/demo/together.jpg");
  await expect(
    page.getByRole("status").filter({ hasText: "1 photo imported" }),
  ).toBeVisible();
  await saved(page);
  expect((await snapshot(page)).project.assets).toHaveLength(9);
  const downloadPromise = page.waitForEvent("download");
  await fileAction(page, "Download backup");
  const backup = await downloadPromise;
  const path = await backup.path();
  expect(path).toBeTruthy();
  const portable = JSON.parse(await readFile(path!, "utf8"));
  expect(portable.format).toBe("foliq-studio-portable");
  expect(Object.keys(portable.files)).toHaveLength(9);
  await fileAction(page, "New album");
  await page.getByLabel("Album name", { exact: true }).fill("A fresh start");
  await page
    .getByRole("button", { name: "Create album", exact: false })
    .click();
  await expect(
    page.getByRole("heading", { name: "A fresh start" }),
  ).toBeVisible();
  await saved(page);
  const open = () =>
    page
      .locator("input[type=file]")
      .nth(1)
      .setInputFiles({
        name: "test.foliq",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(portable)),
      });
  const dialog = page.getByRole("dialog", {
    name: "Replace the current album?",
  });
  const before = await snapshot(page);

  // Cancel and Escape both keep the album and its undo history.
  await open();
  await expect(dialog).toContainText("A fresh start");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await open();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  expect(await snapshot(page)).toEqual(before);

  // The current album can be backed up without leaving the dialog.
  await open();
  const currentBackup = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Save backup" }).click();
  expect((await currentBackup).suggestedFilename()).toBe("A fresh start.foliq");
  await expect(dialog).toBeVisible();

  await dialog.getByRole("button", { name: "Replace album" }).click();
  await expect(
    page.getByRole("heading", { name: "A day to remember" }),
  ).toBeVisible();
  await saved(page);
  expect((await snapshot(page)).project.assets).toHaveLength(9);
});
test("locks spreads against editing and links preflight findings to their photo", async ({
  page,
}) => {
  const before = await snapshot(page);
  await page
    .getByRole("button", { name: "Open inspector", exact: true })
    .click();
  await page.getByRole("button", { name: "Lock spread", exact: true }).click();
  await saved(page);
  await expect(
    page.getByRole("button", { name: "Next layout · ↓" }),
  ).toBeDisabled();
  await expect(page.locator(".canvas-stage .interactive")).toHaveCount(0);
  await page
    .getByRole("button", { name: "Unlock spread", exact: true })
    .click();
  await saved(page);
  await page.getByRole("button", { name: /^Preflight/ }).click();
  await expect(
    page.getByRole("heading", { name: "A little care before you share." }),
  ).toBeVisible();
  await page
    .locator(".finding-group summary")
    .filter({ hasText: "Low resolution" })
    .click();
  await page
    .locator(".finding.warning")
    .filter({ hasText: "Low resolution" })
    .first()
    .click();
  await expect(page.getByLabel("Crop zoom")).toBeVisible();
  expect((await snapshot(page)).project.spreads[1].frames).toEqual(
    before.project.spreads[1].frames,
  );
});
test("retouch preserves every crop for matching proportions and flags changed proportions", async ({
  page,
}) => {
  const before = await snapshot(page);
  const usages = before.project.spreads.flatMap((s: any) =>
    s.frames.filter((f: any) => f.assetId === "demo-2"),
  );
  expect(usages.length).toBeGreaterThan(1);
  await page.getByRole("button", { name: "Retouch", exact: true }).click();
  await page
    .locator(".table-row")
    .filter({ hasText: "AJ_0003.jpg" })
    .getByRole("button", { name: "Refresh", exact: true })
    .click();
  await page
    .locator("input[type=file]")
    .nth(2)
    .setInputFiles("public/demo/together.jpg");
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Original refreshed. All existing crops preserved." }),
  ).toBeVisible();
  await saved(page);
  const after = await snapshot(page);
  expect(
    after.project.spreads.flatMap((s: any) =>
      s.frames.filter((f: any) => f.assetId === "demo-2"),
    ),
  ).toEqual(usages);
  expect(after.project.assets.find((a: any) => a.id === "demo-2").review).toBe(
    false,
  );
  await page
    .locator(".table-row")
    .filter({ hasText: "together.jpg" })
    .getByRole("button", { name: "Refresh", exact: true })
    .click();
  await page
    .locator("input[type=file]")
    .nth(2)
    .setInputFiles("public/demo/the-details.jpg");
  await expect(
    page.getByRole("status").filter({ hasText: "Proportions changed." }),
  ).toBeVisible();
  await saved(page);
  expect(
    (await snapshot(page)).project.assets.find((a: any) => a.id === "demo-2")
      .review,
  ).toBe(true);
});
test("exports full spreads, opening/closing single pages and a revision report", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("menuitem", { name: /for Proof/ }).click();
  const promise = page.waitForEvent("download");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Export proof", exact: true })
    .click();
  const result = await promise;
  const zip = unzipSync(new Uint8Array(await readFile((await result.path())!)));
  expect(Object.keys(zip)).toHaveLength(7);
  const report = JSON.parse(new TextDecoder().decode(zip["proof-report.json"]));
  expect(report.iccVerified).toBe(false);
  expect(report.bleedIncluded).toBe(false);
  expect(report.type).toBe("screen-proof");
  const dimensions = async (bytes: Uint8Array) =>
    page.evaluate(async (encoded) => {
      const image = new Image();
      image.src = `data:image/jpeg;base64,${encoded}`;
      await image.decode();
      return [image.naturalWidth, image.naturalHeight];
    }, Buffer.from(bytes).toString("base64"));
  expect(await dimensions(zip["001-opening.jpg"])).toEqual([1200, 1200]);
  expect(await dimensions(zip["002-spread.jpg"])).toEqual([2400, 1200]);
  expect(await dimensions(zip["006-closing.jpg"])).toEqual([1200, 1200]);
});
test("reordering preserves stable IDs and exact crop data", async ({
  page,
}) => {
  const before = await snapshot(page);
  await page
    .getByRole("button", { name: "Storyboard", exact: true })
    .first()
    .click();
  const cards = page.locator(".story-card");
  await cards.nth(0).dragTo(cards.nth(2));
  await saved(page);
  const after = await snapshot(page);
  expect(after.project.spreads[2].id).toBe(before.project.spreads[0].id);
  expect(after.project.spreads[2].frames).toEqual(
    before.project.spreads[0].frames,
  );
});
test("canvas keeps its physical proportions at short and narrow window sizes", async ({
  page,
}) => {
  for (const [width, height] of [
    [1440, 800],
    [1100, 760],
    [800, 720],
    [600, 800],
  ]) {
    await page.setViewportSize({ width, height });
    const rect = await page.locator(".canvas-wrap>.album-canvas").boundingBox();
    expect(rect).not.toBeNull();
    expect(rect!.width).toBeGreaterThan(100);
    expect(Math.abs(rect!.width / rect!.height - 2)).toBeLessThan(0.01);
  }
  await page.screenshot({
    path: "test-results/foliq-studio-small.png",
    fullPage: true,
  });
});
test("dialog typing retains keyboard focus and preview ignores document shortcuts", async ({
  page,
}) => {
  const before = await snapshot(page);
  await fileAction(page, "Album settings");
  const name = page.getByLabel("Album name", { exact: true });
  await name.clear();
  await name.pressSequentially("A typed album", { delay: 20 });
  await expect(name).toHaveValue("A typed album");
  await expect(name).toBeFocused();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page
    .getByRole("button", { name: "Next layout · ↓", exact: true })
    .click();
  await saved(page);
  const edited = await snapshot(page);
  expect(edited.project.revision).toBeGreaterThan(before.project.revision);
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await page.keyboard.press("Meta+z");
  expect((await snapshot(page)).project).toEqual(edited.project);
});
test("a portable backup still includes unsaved originals when storage writes fail", async ({
  page,
}) => {
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === "originals")
        throw new DOMException("Simulated storage full", "QuotaExceededError");
      return original.apply(this, args);
    };
  });
  await page
    .locator("input[type=file]")
    .first()
    .setInputFiles("public/demo/together.jpg");
  await expect(page.locator(".save-status")).toHaveText(
    "Save failed · download a backup",
  );
  expect((await snapshot(page)).project.assets).toHaveLength(8);
  const promise = page.waitForEvent("download");
  await fileAction(page, "Download backup");
  const file = await promise;
  const portable = JSON.parse(await readFile((await file.path())!, "utf8"));
  expect(portable.project.assets).toHaveLength(9);
  expect(Object.keys(portable.files)).toHaveLength(9);
  expect(portable.files[portable.project.assets[8].version]).toMatch(
    /^data:image\/jpeg;base64,/,
  );
});

test("offers full bleed layouts and exports an optional bleed proof without resizing the trim", async ({
  page,
}) => {
  const before = await snapshot(page);
  await page.getByRole("button", { name: "All layouts", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const layoutCount = await dialog.locator(".layout-choice").count();
  expect(layoutCount).toBeGreaterThan(6);
  await dialog.getByRole("button", { name: "Full Bleed", exact: true }).click();
  const template = dialog
    .locator(".layout-choice")
    .filter({ hasText: /^Full Bleed$/ });
  await expect(template).toBeVisible();
  await template.click();
  await expect(
    page.getByTestId("active-paper").locator(".photo-frame").first(),
  ).toHaveCSS("top", "0px");
  await saved(page);
  const edited = await snapshot(page);
  expect(
    edited.project.spreads[1].frames.map((f: { id: string }) => f.id),
  ).toEqual(before.project.spreads[1].frames.map((f: { id: string }) => f.id));
  expect(edited.project.spreads[1].frames[0]).toMatchObject({
    x: 0,
    y: 0,
    height: 1,
  });
  expect(edited.project.spreads[1].frames[0].width).toBeLessThan(0.5);
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("menuitem", { name: /for Proof/ }).click();
  await dialog.getByRole("checkbox", { name: /Include bleed/ }).check();
  const download = page.waitForEvent("download");
  await dialog
    .getByRole("button", { name: "Export proof", exact: true })
    .click();
  const proof = await download;
  const zip = unzipSync(new Uint8Array(await readFile((await proof.path())!)));
  const report = JSON.parse(new TextDecoder().decode(zip["proof-report.json"]));
  expect(report).toMatchObject({
    bleedIncluded: true,
    bleedInchesPerEdge: 0.125,
    bleedPixelsPerEdge: 13,
    bleedMethod: "edge-extension",
  });
  for (const [name, width] of [
    ["001-opening.jpg", 1226],
    ["002-spread.jpg", 2426],
    ["006-closing.jpg", 1226],
  ] as const) {
    const result = await page.evaluate(async (encoded) => {
      const img = new Image();
      img.src = `data:image/jpeg;base64,${encoded}`;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(img, 0, 0);
      const outside = ctx.getImageData(2, 100, 1, 1).data;
      const edge = ctx.getImageData(13, 100, 1, 1).data;
      return {
        width: img.naturalWidth,
        height: img.naturalHeight,
        edgeDifference: Math.max(
          ...[0, 1, 2].map((i) => Math.abs(outside[i] - edge[i])),
        ),
      };
    }, Buffer.from(zip[name]).toString("base64"));
    expect(result).toMatchObject({ width, height: 1226 });
    expect(result.edgeDifference).toBeLessThan(30);
  }
});

const chosen = (page: Page) => page.locator(".asset-tile.chosen");
const tiles = (page: Page) => page.locator(".asset-tile");
test("Select All takes exactly the visible library photos and never edits the project", async ({
  page,
}) => {
  const before = await snapshot(page);
  for (const name of ["essentials", "studio"]) {
    await workspace(page, name);
    await tiles(page).first().click();
    await expect(chosen(page)).toHaveCount(1);
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("ControlOrMeta+a");
    await expect(chosen(page)).toHaveCount(8);
    await expect(
      page.getByText("8 selected", { exact: true }).filter({ visible: true }),
    ).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(chosen(page)).toHaveCount(0);
  }

  await workspace(page, "essentials");
  const search = page.getByLabel("Search photos").filter({ visible: true });
  const names = await tiles(page).locator("> span").allTextContents();
  const query = names[0].slice(0, -4);
  const matches = names.filter((n) =>
    n.toLowerCase().includes(query.toLowerCase()),
  );
  await search.fill(query);
  await expect(tiles(page)).toHaveCount(matches.length);
  // In a text field the shortcut still selects the text.
  await search.press("ControlOrMeta+a");
  await expect(chosen(page)).toHaveCount(0);
  expect(
    await search.evaluate((el: HTMLInputElement) => [
      el.selectionStart,
      el.selectionEnd,
    ]),
  ).toEqual([0, query.length]);
  await page.getByRole("button", { name: "All photos", exact: true }).focus();
  await page.keyboard.press("ControlOrMeta+a");
  await expect(
    page.getByText(`${matches.length} selected`, { exact: true }),
  ).toBeVisible();
  await search.fill("no such photo");
  await page.getByRole("button", { name: "All photos", exact: true }).focus();
  await page.keyboard.press("ControlOrMeta+a");
  await search.fill("");
  await expect(tiles(page)).toHaveCount(8);
  await expect(chosen(page)).toHaveCount(0);

  await page.waitForTimeout(900);
  expect(await snapshot(page)).toEqual(before);
});

test("Select All follows the Unused filter and leaves the canvas, dialogs and other views alone", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await page.getByRole("button", { name: /^Unused/ }).click();
  const unused = await tiles(page).count();
  expect(unused).toBeGreaterThan(0);
  expect(unused).toBeLessThan(8);
  await page.keyboard.press("ControlOrMeta+a");
  await expect(chosen(page)).toHaveCount(unused);
  await page.getByRole("button", { name: "All photos", exact: true }).click();
  await expect(chosen(page)).toHaveCount(unused);
  await page.keyboard.press("Escape");
  await expect(chosen(page)).toHaveCount(0);

  // Select All belongs to a panel; Escape deselects everything everywhere.
  await page.locator(".canvas-stage").focus();
  await page.keyboard.press("ControlOrMeta+a");
  await expect(chosen(page)).toHaveCount(0);
  await tiles(page).first().click();
  await page.locator(".canvas-stage").focus();
  await page.keyboard.press("Escape");
  await expect(chosen(page)).toHaveCount(0);
  await tiles(page).first().click();

  await page.getByRole("button", { name: "Help and storage" }).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Escape");
  await expect(chosen(page)).toHaveCount(1);

  // Focus hides the library, so nothing may be selected there unseen.
  await workspace(page, "focus");
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await page.keyboard.press("ControlOrMeta+a");
  await page.getByRole("button", { name: "Storyboard", exact: true }).click();
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await page.keyboard.press("ControlOrMeta+a");
  await page.getByRole("button", { name: "Editor", exact: true }).click();
  await workspace(page, "essentials");
  await expect(chosen(page)).toHaveCount(1);
});

const frames = (page: Page) => page.locator(".active-paper .photo-frame");
test("Delete and Backspace take only the selected photo off the spread, with exact undo", async ({
  page,
}) => {
  // The same photo is also used on another spread, and has its own crop here.
  await frames(page).first().click();
  await page.getByLabel("Crop zoom").fill("2");
  await saved(page);
  const before = (await snapshot(page)).project;
  const count = before.spreads[1].frames.length;
  for (const [mode, key] of [
    ["essentials", "Delete"],
    ["studio", "Backspace"],
    ["focus", "Delete"],
  ]) {
    await workspace(page, mode);
    await frames(page).first().click();
    await page.keyboard.press(key);
    await expect(frames(page)).toHaveCount(count - 1);
    // Nothing is selected any more, so a second press does nothing.
    await page.keyboard.press(key);
    await saved(page);
    const after = (await snapshot(page)).project;
    expect(after.assets).toEqual(before.assets);
    const ids = (frames: any[]) => frames.map((f) => f.id).sort();
    expect(ids(after.spreads[1].frames)).toEqual(
      ids(before.spreads[1].frames.slice(1)),
    );
    // The others fill the spread again, in the first layout for them.
    await expect(page.locator(".layout-bar")).toContainText(/1 \/ \d/);
    expect(after.spreads.filter((_: any, i: number) => i !== 1)).toEqual(
      before.spreads.filter((_: any, i: number) => i !== 1),
    );
    await page.keyboard.press("ControlOrMeta+z");
    await expect(frames(page)).toHaveCount(count);
    await saved(page);
    expect((await snapshot(page)).project.spreads).toEqual(before.spreads);
  }
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(frames(page)).toHaveCount(count - 1);
  await saved(page);
  await page.reload();
  await expect(frames(page)).toHaveCount(count - 1);
});

test("Delete does nothing without a selected photo, or in the library, fields, dialogs, preview and locked spreads", async ({
  page,
}) => {
  const count = await frames(page).count();
  const { project: before } = await snapshot(page);
  await page.locator(".canvas-stage").focus();
  await page.keyboard.press("Delete");

  await frames(page).first().click();
  await tiles(page).first().click();
  await page.keyboard.press("Delete");
  const search = page.getByLabel("Search photos").filter({ visible: true });
  await search.fill("ab");
  await search.press("Backspace");
  await expect(search).toHaveValue("a");
  await search.fill("");
  // Focus moved with the keyboard to a photo that is not the selected one.
  await frames(page).nth(1).focus();
  await page.keyboard.press("Delete");
  await page.getByRole("button", { name: "Help and storage" }).click();
  await page.keyboard.press("Delete");
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await page.locator(".canvas-stage").focus();
  await page.keyboard.press("Delete");
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(frames(page)).toHaveCount(count);
  await page.waitForTimeout(900);
  expect((await snapshot(page)).project).toEqual(before);

  await workspace(page, "studio");
  await page.locator(".canvas-stage").focus();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /^Lock spread/ }).click();
  await saved(page);
  await page.locator(".canvas-stage").focus();
  await page.keyboard.press("Delete");
  await expect(frames(page)).toHaveCount(count);
});

test("Auto design fills empty spreads before adding new ones, as one step", async ({
  page,
}) => {
  const counts = () =>
    page
      .locator(".spread-thumb")
      .evaluateAll((all) =>
        all.map((t) => t.querySelectorAll(".photo-frame").length),
      );
  const before = await counts();
  const dock = page.getByRole("group", { name: "Layout controls" });
  const auto = dock.getByRole("button", { name: "Auto design" });
  const title = page.locator(".spread-navigation strong");

  // Everything is placed: a message, and nothing to undo.
  await auto.click();
  await expect(page.locator(".toast")).toContainText("All photos are placed");
  await expect(page.getByRole("button", { name: "Undo · ⌘Z" })).toBeDisabled();

  // Spreads 2 and 4 are empty, and 4 is locked to stay blank.
  for (const number of [2, 4]) {
    await page
      .locator(".spread-thumb")
      .nth(number - 1)
      .click();
    await dock.getByRole("button", { name: "Clear", exact: true }).click();
  }
  await page
    .getByRole("button", { name: "Open inspector", exact: true })
    .click();
  await page.getByRole("button", { name: "Lock spread", exact: true }).click();
  await page.locator(".spread-thumb").first().click();

  await page.locator(".asset-tile").first().click();
  await page.keyboard.press("ControlOrMeta+a");
  const cleared = await counts();
  expect([cleared[1], cleared[3]]).toEqual([0, 0]);
  await auto.click();
  await expect(page.locator(".toast")).toContainText(
    "8 photos placed: 1 empty spread filled, 2 new spreads added.",
  );
  await expect(title).toContainText("02 / 8");
  await expect(page.locator(".asset-tile.chosen")).toHaveCount(0);
  expect(await counts()).toEqual([
    before[0],
    3,
    before[2],
    0,
    before[4],
    3,
    2,
    before[5],
  ]);

  await page.getByRole("button", { name: "Undo · ⌘Z" }).click();
  expect(await counts()).toEqual(cleared);
  await page.getByRole("button", { name: "Redo · ⇧⌘Z" }).click();
  await expect(title).toContainText("/ 8");
  await expect(page.locator(".save-status")).toHaveText("All changes saved");
  const designed = await counts();
  await page.reload();
  await expect(title).toContainText("/ 8");
  expect(await counts()).toEqual(designed);
});

test("an empty opening page takes one photo, and three once it is a full spread", async ({
  page,
}) => {
  const dock = page.getByRole("group", { name: "Layout controls" });
  const first = page.locator(".spread-thumb").first();
  const design = async () => {
    await page.locator(".asset-tile").first().click();
    await page.keyboard.press("ControlOrMeta+a");
    await dock.getByRole("button", { name: "Auto design" }).click();
    await expect(page.locator(".toast")).toContainText("8 photos placed");
  };
  await first.click();
  await dock.getByRole("button", { name: "Clear", exact: true }).click();
  await design();
  await expect(first.locator(".photo-frame")).toHaveCount(1);
  await page.getByRole("button", { name: "Undo · ⌘Z" }).click();
  await expect(first.locator(".photo-frame")).toHaveCount(0);

  await first.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Full spread" }).click();
  await design();
  await expect(first.locator(".photo-frame")).toHaveCount(3);
});

test("changing a full spread to an opening page keeps its first photo, with exact undo", async ({
  page,
}) => {
  const first = page.locator(".spread-thumb").first();
  const undo = page.getByRole("button", { name: "Undo · ⌘Z" });
  const choose = async (name: RegExp) => {
    await first.click({ button: "right" });
    await page.getByRole("menuitem", { name }).click();
  };
  await first.click();
  await choose(/^Full spread/);
  await page.locator(".asset-tile").nth(1).click();
  await page.locator(".asset-tile").nth(2).click();
  await page.getByRole("button", { name: /Add to spread/ }).click();
  await expect(first.locator(".photo-frame")).toHaveCount(3);
  await expect(page.locator(".save-status")).toHaveText("All changes saved");
  const before = (await snapshot(page)).project;

  // Nothing changes before the question is answered.
  await choose(/^Opening/);
  const question = page.getByRole("dialog", {
    name: "An opening page holds one photo",
  });
  await expect(question).toContainText("the other 2 photos?");
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(question).toHaveCount(0);
  await expect(first.locator(".photo-frame")).toHaveCount(3);

  await choose(/^Opening/);
  await question.getByRole("button", { name: "Take off" }).click();
  await expect(first.locator(".photo-frame")).toHaveCount(1);
  await expect(page.locator(".toast")).toContainText(
    "First photo kept. 2 other photos taken off this page",
  );
  await expect(page.locator(".asset-tile")).toHaveCount(before.assets.length);
  await undo.click();
  await expect(first.locator(".photo-frame")).toHaveCount(3);
  await expect(page.locator(".save-status")).toHaveText("All changes saved");
  expect((await snapshot(page)).project.spreads).toEqual(before.spreads);

  // The inspector does the same, and choosing the same type changes nothing.
  await page
    .getByRole("button", { name: "Open inspector", exact: true })
    .click();
  await page.getByLabel("Page type").last().selectOption("opening");
  await question.getByRole("button", { name: "Move to next spread" }).click();
  await expect(first.locator(".photo-frame")).toHaveCount(1);
  await expect(page.locator(".toast")).toContainText("Photos moved: ");
  await expect(page.locator(".save-status")).toHaveText("All changes saved");
  const moved = (await snapshot(page)).project.spreads;
  const photos = (spreads: any[]) =>
    spreads.flatMap((s) => s.frames.map((f: any) => f.id)).sort();
  expect(photos(moved)).toEqual(photos(before.spreads));
  await undo.click();
  await expect(first.locator(".photo-frame")).toHaveCount(3);
  await expect(page.locator(".save-status")).toHaveText("All changes saved");
  expect((await snapshot(page)).project.spreads).toEqual(before.spreads);
  await page.getByRole("button", { name: "Redo · ⇧⌘Z" }).click();
  await expect(first.locator(".photo-frame")).toHaveCount(1);
  const revision = async () => (await snapshot(page)).project.revision;
  await page.waitForTimeout(900);
  const saved = await revision();
  await choose(/^Opening/);
  await page.waitForTimeout(900);
  expect(await revision()).toBe(saved);
});

test("a second Auto design continues on the last spread", async ({ page }) => {
  const dock = page.getByRole("group", { name: "Layout controls" });
  const counts = () =>
    page
      .locator(".spread-thumb")
      .evaluateAll((all) =>
        all.map((t) => t.querySelectorAll(".photo-frame").length),
      );
  const before = await counts();
  const design = async (tiles: number[]) => {
    for (const tile of tiles)
      await page.locator(".asset-tile").nth(tile).click();
    await dock.getByRole("button", { name: "Auto design" }).click();
  };
  await design([0]);
  const started = [...before.slice(0, -1), 1, before.at(-1)];
  expect(await counts()).toEqual(started);
  await design([1, 2, 3]);
  await expect(page.locator(".toast")).toContainText(
    "3 photos placed: last spread continued, 1 new spread added.",
  );
  await expect(page.locator(".spread-navigation strong")).toContainText(
    "06 / 8",
  );
  expect(await counts()).toEqual([...before.slice(0, -1), 3, 1, before.at(-1)]);
  await page.getByRole("button", { name: "Undo · ⌘Z" }).click();
  expect(await counts()).toEqual(started);
});

test("Remove spread in the spread panel removes the selected spreads as one step", async ({
  page,
}) => {
  const thumbs = page.locator(".spread-thumb");
  const title = page.locator(".spread-navigation strong");
  const undo = page.getByRole("button", { name: "Undo · ⌘Z" });
  await expect(page.locator(".save-status")).toHaveText("All changes saved");
  const before = (await snapshot(page)).project;
  const count = before.spreads.length;
  const ids = async () => {
    await page.waitForTimeout(900);
    return (await snapshot(page)).project.spreads.map((s: any) => s.id);
  };
  const all = before.spreads.map((s: any) => s.id);
  const remove = page.getByRole("button", { name: "Remove spread" });

  await thumbs.nth(1).click();
  await remove.click();
  await expect(thumbs).toHaveCount(count - 1);
  await expect(title).toContainText(`02 / ${count - 1}`);
  await expect(page.locator(".toast")).toContainText("1 spread removed.");
  expect(await ids()).toEqual(all.filter((id: string) => id !== all[1]));
  await undo.click();
  await expect(thumbs).toHaveCount(count);

  // Several at once; the last one hands over to the one before it.
  await thumbs.nth(count - 2).click();
  await thumbs.nth(count - 1).click({ modifiers: ["Shift"] });
  await page.getByRole("button", { name: "Remove 2 spreads" }).click();
  await expect(title).toContainText(`0${count - 2} / ${count - 2}`);
  await undo.click();
  await page.waitForTimeout(900);
  const back = (await snapshot(page)).project;
  expect(back.spreads).toEqual(before.spreads);
  expect(back.assets).toEqual(before.assets);

  // A locked spread stays.
  await thumbs.first().click();
  await page
    .getByRole("button", { name: "Open inspector", exact: true })
    .click();
  await page.getByRole("button", { name: "Lock spread", exact: true }).click();
  await expect(remove).toBeDisabled();
  await thumbs.nth(1).click();
  await expect(remove).toBeEnabled();
});
