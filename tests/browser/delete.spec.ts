import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const tiles = (page: Page) => page.locator(".asset-tile");
const thumbs = (page: Page) => page.locator(".spread-thumb");
const toast = (page: Page) => page.locator(".toast");
const undo = (page: Page) => page.keyboard.press("ControlOrMeta+z");
const choose = async (page: Page, name: string) => {
  await page.getByRole("button", { name: /^Workspace:/ }).click();
  await page
    .getByRole("menuitemradio", { name: new RegExp(name, "i") })
    .click();
};
const blur = (page: Page) =>
  page.evaluate(() => (document.activeElement as HTMLElement).blur());

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByRole("heading", { name: "A day to remember" }).waitFor();
});

for (const [name, key] of [
  ["Essentials", "Delete"],
  ["Studio", "Backspace"],
])
  test(`${name}: ${key} removes the selected photos of the panel, as one step`, async ({
    page,
  }) => {
    await choose(page, name);
    // A photo on the spread stays selected; the panel was used last.
    await page.locator(".active-paper .photo-frame").first().click();
    await tiles(page).nth(2).click();
    await tiles(page)
      .nth(3)
      .click({ modifiers: ["ControlOrMeta"] });
    // The Mac app puts the focus on no control at all.
    if (key === "Backspace") await blur(page);
    const all = await page.locator(".spread-thumb .photo-frame").count();
    // These are on spreads, so it asks first. Cancel and Escape change nothing.
    for (const answer of ["Cancel", "Escape", "Remove 2 photos"]) {
      await page.keyboard.press(key);
      const dialog = page.getByRole("dialog");
      await expect(dialog).toContainText(
        /2 of these 2 photos are on \d spreads/,
      );
      await expect(tiles(page)).toHaveCount(8);
      if (answer === "Escape") await page.keyboard.press("Escape");
      else await dialog.getByRole("button", { name: answer }).click();
      await expect(dialog).toHaveCount(0);
      if (key === "Backspace") await blur(page);
    }
    await expect(tiles(page)).toHaveCount(6);
    await expect(toast(page)).toContainText("2 photos removed from the album");
    await expect(toast(page)).toContainText("original files stay");
    expect(
      await page.locator(".spread-thumb .photo-frame").count(),
    ).toBeLessThan(all);
    await expect(page.locator(".missing-image")).toHaveCount(0);
    // Nothing is selected any more.
    await page.keyboard.press(key);
    await expect(tiles(page)).toHaveCount(6);
    await undo(page);
    await expect(tiles(page)).toHaveCount(8);
    await expect(page.locator(".spread-thumb .photo-frame")).toHaveCount(all);
    await expect(tiles(page).nth(2).locator("img")).toBeVisible();
  });

for (const name of ["Essentials", "Studio"])
  test(`${name}: Delete removes the spreads chosen in the panel, as one step`, async ({
    page,
  }) => {
    await choose(page, name);
    await thumbs(page).nth(2).click();
    if (name === "Studio") await blur(page);
    await page.keyboard.press("Delete");
    await expect(thumbs(page)).toHaveCount(5);
    await expect(toast(page)).toContainText("1 spread removed");
    await expect(tiles(page)).toHaveCount(8);
    await undo(page);
    await expect(thumbs(page)).toHaveCount(6);

    await thumbs(page).nth(1).click();
    await thumbs(page)
      .nth(3)
      .click({ modifiers: ["Shift"] });
    await page.keyboard.press("Delete");
    await expect(thumbs(page)).toHaveCount(3);
    await undo(page);
    await expect(thumbs(page)).toHaveCount(6);
  });

test("Delete keeps hidden photos, and what is locked", async ({ page }) => {
  await choose(page, "Studio");
  await tiles(page).nth(0).click();
  await tiles(page)
    .nth(1)
    .click({ modifiers: ["ControlOrMeta"] });
  const search = page.getByLabel("Search photos").filter({ visible: true });
  await search.fill("0002");
  await expect(tiles(page)).toHaveCount(1);
  // In the field the key only edits the text.
  await search.press("Backspace");
  await search.fill("0002");
  await tiles(page).first().focus();
  await page.keyboard.press("Delete");
  await page.getByRole("button", { name: "Remove photo" }).click();
  await search.fill("");
  await expect(tiles(page)).toHaveCount(7);
  await expect(tiles(page).nth(0)).toHaveClass(/chosen/);
  await blur(page);
  await undo(page);

  await thumbs(page).nth(1).click();
  await page.getByRole("button", { name: "Lock spread", exact: true }).click();
  await thumbs(page).nth(1).click();
  await page.keyboard.press("Delete");
  await expect(toast(page)).toContainText("This spread is locked");
  await expect(thumbs(page)).toHaveCount(6);
  await page.keyboard.press("Escape");
  await tiles(page).nth(0).click();
  await page.keyboard.press("Delete");
  await expect(toast(page)).toContainText("on a locked spread");
  await expect(tiles(page)).toHaveCount(8);
});
