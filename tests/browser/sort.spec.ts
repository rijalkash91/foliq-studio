import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { withExif } from "../fixtures/exif.ts";

const sort = async (page: Page, name: RegExp) => {
  await page.getByRole("button", { name: "Sort photos" }).click();
  await page.getByRole("menuitem", { name }).click();
};
const toast = (page: Page) => page.locator(".toast");
const undo = (page: Page) => page.getByRole("button", { name: "Undo · ⌘Z" });
/** The filenames of the open spread, left to right. */
const names = (page: Page) =>
  page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const r = indexedDB.open("foliq-studio-alpha", 1);
      r.onsuccess = () => resolve(r.result);
    });
    const { project } = await new Promise<any>((resolve) => {
      const r = db
        .transaction("documents")
        .objectStore("documents")
        .get("active");
      r.onsuccess = () => resolve(r.result);
    });
    db.close();
    const spread = project.spreads.at(-1);
    return [...spread.frames]
      .sort((a, b) => a.x - b.x || a.y - b.y)
      .map((f) => project.assets.find((a: any) => a.id === f.assetId).filename);
  });
const saved = async (page: Page) => {
  await page.waitForTimeout(700);
  await expect(page.locator(".save-status")).toHaveText("All changes saved");
};

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByRole("heading", { name: "A day to remember" }).waitFor();
  await saved(page);
});

test("sorts one spread by capture time and by file name, as one step each", async ({
  page,
}) => {
  const jpeg = readFileSync("public/demo/celebration.jpg");
  const file = (name: string, date?: string) => ({
    name,
    mimeType: "image/jpeg",
    buffer: date ? withExif(jpeg, { date }) : jpeg,
  });
  // The last spread is a closing page; leave it alone by using a new spread.
  await page
    .locator("input[type=file]")
    .first()
    .setInputFiles([
      file("IMG_10.jpg", "2026:06:20 09:00:00"),
      file("IMG_9.jpg", "2026:06:20 11:00:00"),
      file("undated.jpg"),
      file("IMG_2.jpg", "2026:06:20 08:00:00"),
    ]);
  await expect(toast(page)).toContainText("4 photos imported");
  // Imported photos are selected.
  await page.getByRole("button", { name: "New spread" }).click();
  await saved(page);
  const imported = await names(page);
  expect(imported).toEqual([
    "IMG_10.jpg",
    "IMG_9.jpg",
    "undated.jpg",
    "IMG_2.jpg",
  ]);

  await sort(page, /Capture time Earliest/);
  await expect(toast(page)).toContainText(
    "Photos sorted by capture time. 1 without a capture time is last, in import order.",
  );
  await saved(page);
  const byTime = ["IMG_2.jpg", "IMG_10.jpg", "IMG_9.jpg", "undated.jpg"];
  expect(await names(page)).toEqual(byTime);

  await sort(page, /Capture time Earliest/);
  await expect(toast(page)).toContainText("already in this order");
  await sort(page, /File name A to Z/);
  await expect(toast(page)).toContainText("sorted by file name");
  await saved(page);
  expect(await names(page)).toEqual([
    "IMG_2.jpg",
    "IMG_9.jpg",
    "IMG_10.jpg",
    "undated.jpg",
  ]);
  await undo(page).click();
  await saved(page);
  expect(await names(page)).toEqual(byTime);
  await undo(page).click();
  await saved(page);
  expect(await names(page)).toEqual(imported);

  // The original is read again after a reload, also for photos imported before.
  await page.reload();
  await page.locator(".spread-thumb").last().click();
  await sort(page, /Capture time Latest/);
  await saved(page);
  expect(await names(page)).toEqual([
    "IMG_9.jpg",
    "IMG_10.jpg",
    "IMG_2.jpg",
    "undated.jpg",
  ]);
});

test("the Sort menu follows the keyboard and is off where it cannot sort", async ({
  page,
}) => {
  const button = page.getByRole("button", { name: "Sort photos" });
  await page.locator(".spread-thumb").first().click();
  await expect(button).toBeDisabled();
  await page.locator(".spread-thumb").nth(4).click();
  await expect(button).toBeEnabled();

  await button.click();
  await expect(page.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem").nth(1)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(button).toBeFocused();
  await expect(undo(page)).toBeDisabled();

  // The demo photos have no capture time.
  await sort(page, /Capture time Earliest/);
  await expect(toast(page)).toContainText("No capture times were found");

  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(button).toBeDisabled();
  await page.keyboard.press("Escape");
  await page
    .getByRole("button", { name: "Open inspector", exact: true })
    .click();
  await page.getByRole("button", { name: "Lock spread", exact: true }).click();
  await expect(button).toBeDisabled();
});

test("an original that cannot be read stops the sort by time, not by name", async ({
  page,
}) => {
  const buffer = readFileSync("public/demo/celebration.jpg");
  await page
    .locator("input[type=file]")
    .first()
    .setInputFiles(
      ["b.jpg", "a.jpg"].map((name) => ({
        name,
        mimeType: "image/jpeg",
        buffer,
      })),
    );
  await expect(toast(page)).toContainText("2 photos imported");
  await page.getByRole("button", { name: "New spread" }).click();
  await saved(page);
  await page.reload();
  await page.locator(".spread-thumb").last().click();
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const r = indexedDB.open("foliq-studio-alpha", 1);
      r.onsuccess = () => resolve(r.result);
    });
    await new Promise((resolve) => {
      const tx = db.transaction("originals", "readwrite");
      tx.objectStore("originals").clear();
      tx.oncomplete = resolve;
    });
    db.close();
  });
  await sort(page, /Capture time Earliest/);
  await expect(toast(page)).toContainText(
    "b.jpg cannot be read, so its capture time is unknown. Nothing was changed.",
  );
  expect(await names(page)).toEqual(["b.jpg", "a.jpg"]);
  await sort(page, /File name A to Z/);
  await saved(page);
  expect(await names(page)).toEqual(["a.jpg", "b.jpg"]);
});
