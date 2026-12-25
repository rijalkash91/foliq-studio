import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const tiles = (page: Page) => page.locator(".asset-tile");
const chosen = (page: Page) => page.locator(".asset-tile.chosen");
const names = (page: Page) => chosen(page).locator("> span").allTextContents();
const frames = (page: Page) =>
  page.locator(".album-canvas.interactive .photo-frame");
const picked = (page: Page) =>
  page.locator(".album-canvas.interactive .photo-frame.selected");
const cards = (page: Page) => page.locator(".story-card");
const card = (page: Page, n: number) =>
  cards(page).nth(n).locator(".story-preview");
const undo = (page: Page) => page.getByRole("button", { name: "Undo · ⌘Z" });
const toggle = { modifiers: ["ControlOrMeta" as const] };
const range = { modifiers: ["Shift" as const] };
/** The Mac app gives the focus to no button. */
const blur = (page: Page) =>
  page.evaluate(() => (document.activeElement as HTMLElement).blur());
const file = (...n: number[]) => n.map((i) => `AJ_000${i}.jpg`);
const storyboard = (page: Page) =>
  page.getByRole("button", { name: "Storyboard", exact: true }).click();

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByRole("heading", { name: "A day to remember" }).waitFor();
});

test("photos are selected as in Finder, in the order that is shown", async ({
  page,
}) => {
  await tiles(page).nth(1).click();
  await tiles(page).nth(3).click();
  expect(await names(page)).toEqual(file(4));
  await tiles(page).nth(1).click(toggle);
  expect(await names(page)).toEqual(file(2, 4));
  await tiles(page).nth(3).click(toggle);
  expect(await names(page)).toEqual(file(2));
  // The range starts at the same photo each time.
  await tiles(page).nth(2).click();
  await tiles(page).nth(5).click(range);
  expect(await names(page)).toEqual(file(3, 4, 5, 6));
  await tiles(page).nth(0).click(range);
  expect(await names(page)).toEqual(file(1, 2, 3));
  await tiles(page).nth(1).click();
  expect(await names(page)).toEqual(file(2));
  await expect(undo(page)).toBeDisabled();
});

for (const focus of ["the photo", "nothing"])
  test(`arrows go through selected photos with the focus on ${focus}`, async ({
    page,
  }) => {
    const press = async (key: string) => {
      if (focus === "nothing") await blur(page);
      await page.keyboard.press(key);
    };
    await tiles(page).nth(0).click();
    await press("ArrowRight");
    expect(await names(page)).toEqual(file(2));
    await press("ArrowDown");
    expect(await names(page)).toEqual(file(4));
    await press("Shift+ArrowDown");
    expect(await names(page)).toEqual(file(4, 5, 6));
    await press("Shift+ArrowUp");
    await press("Shift+ArrowUp");
    expect(await names(page)).toEqual(file(2, 3, 4));
    await expect(page.locator(".spread-navigation")).toContainText("02 / 6");
    // Without a selection the arrows open spreads, as before.
    await press("Escape");
    await press("ArrowRight");
    await expect(page.locator(".spread-navigation")).toContainText("03 / 6");
  });

test("several photos of the spread are selected and removed as one step", async ({
  page,
}) => {
  const count = await frames(page).count();
  await frames(page).nth(0).click();
  await frames(page).nth(1).click(toggle);
  await expect(picked(page)).toHaveCount(2);
  // Only one of them is what Photo settings would show.
  await expect(page.locator(".photo-frame.also")).toHaveCount(1);
  await expect(page.locator(".inspector")).toBeHidden();
  await frames(page).nth(1).click(toggle);
  await expect(picked(page)).toHaveCount(1);
  await frames(page).nth(2).click(range);
  await expect(picked(page)).toHaveCount(2);
  await frames(page).nth(2).click();
  await expect(picked(page)).toHaveCount(1);
  await page.keyboard.press("ControlOrMeta+a");
  await expect(picked(page)).toHaveCount(count);
  await expect(chosen(page)).toHaveCount(0);
  await frames(page).nth(0).click(toggle);
  await blur(page);
  await page.keyboard.press("Delete");
  await expect(frames(page)).toHaveCount(1);
  await expect(tiles(page)).toHaveCount(8);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(frames(page)).toHaveCount(count);
  await expect(picked(page)).toHaveCount(0);
  await expect(undo(page)).toBeDisabled();
});

test("the storyboard selects with a click and opens with two, or Enter", async ({
  page,
}) => {
  const navigation = page.locator(".spread-navigation");
  await storyboard(page);
  // Opened is not picked: nothing is removed yet.
  await page.keyboard.press("Delete");
  await expect(cards(page)).toHaveCount(6);
  await card(page, 3).click();
  await expect(cards(page)).toHaveCount(6);
  await expect(page.locator(".story-card.active")).toHaveCount(1);
  await card(page, 1).click(range);
  await expect(page.locator(".story-card.chosen")).toHaveCount(3);
  await expect(page.locator(".story-density")).toContainText("3 of 6 selected");
  await card(page, 5).click(toggle);
  await expect(page.locator(".story-card.chosen")).toHaveCount(4);
  await page.keyboard.press("Escape");
  await expect(page.locator(".story-card.chosen")).toHaveCount(0);
  await page.keyboard.press("Delete");
  await expect(cards(page)).toHaveCount(6);

  await card(page, 1).click();
  await blur(page);
  await page.keyboard.press("Shift+ArrowRight");
  await expect(page.locator(".story-card.chosen")).toHaveCount(2);
  await page.keyboard.press("Delete");
  await expect(cards(page)).toHaveCount(4);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(cards(page)).toHaveCount(6);
  await page.keyboard.press("ControlOrMeta+a");
  await expect(page.locator(".story-card.chosen")).toHaveCount(6);
  await page.keyboard.press("ControlOrMeta+d");
  await expect(page.locator(".story-card.chosen")).toHaveCount(0);
  await expect(undo(page)).toBeDisabled();

  await card(page, 2).click();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(navigation).toContainText("04 / 6");
  await storyboard(page);
  await card(page, 1).dblclick();
  await expect(navigation).toContainText("02 / 6");
});

test("Undo leaves nothing selected that is gone", async ({ page }) => {
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles("public/demo/together.jpg");
  await expect(tiles(page)).toHaveCount(9);
  await expect(chosen(page)).toHaveCount(1);
  await undo(page).click();
  await expect(tiles(page)).toHaveCount(8);
  await expect(page.getByText("1 selected")).toHaveCount(0);
});
