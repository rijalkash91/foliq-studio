import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

const tiles = (page: Page) => page.locator(".asset-tile");
const thumbs = (page: Page) => page.locator(".spread-thumb");
const cards = (page: Page) => page.locator(".story-card");
const frames = (page: Page) =>
  page.locator(".album-canvas.interactive .photo-frame");
const toast = (page: Page) => page.locator(".toast");
const undo = (page: Page) => page.getByRole("button", { name: "Undo · ⌘Z" });
const right = { button: "right" as const };
const range = { modifiers: ["Shift" as const] };
const toggle = { modifiers: ["ControlOrMeta" as const] };
const item = (page: Page, name: string) =>
  page.getByRole("menuitem", { name, exact: true });
const counts = (list: Locator) =>
  list.evaluateAll((all) =>
    all.map((one) => one.querySelectorAll(".photo-frame").length),
  );

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByRole("heading", { name: "A day to remember" }).waitFor();
});

for (const view of ["Spreads panel", "Storyboard"])
  test(`${view}: the menu works on all chosen spreads, as one step each`, async ({
    page,
  }) => {
    const story = view === "Storyboard";
    if (story)
      await page.getByRole("button", { name: view, exact: true }).click();
    const list = story ? cards(page) : thumbs(page);
    const before = await counts(list);
    const [a, b, c, ...rest] = before;
    await list.nth(1).click();
    await list.nth(2).click(range);
    const menu = async (name: string) => {
      await list.nth(2).click(right);
      await item(page, name).click();
      await expect(page.getByRole("menu")).toHaveCount(0);
    };
    await menu("Duplicate 2 spreads");
    await expect(list).toHaveCount(8);
    expect(await counts(list)).toEqual([a, b, b, c, c, ...rest]);
    await undo(page).click();
    await expect(list).toHaveCount(6);

    await menu("Clear photos of 2 spreads");
    expect(await counts(list)).toEqual([a, 0, 0, ...rest]);
    await expect(toast(page)).toContainText("still in the library");
    await undo(page).click();
    await expect.poll(() => counts(list)).toEqual(before);

    await menu("Lock 2 spreads");
    await list.nth(1).click(right);
    await expect(item(page, "Remove 2 spreads")).toBeDisabled();
    await expect(item(page, "Clear photos of 2 spreads")).toBeDisabled();
    await item(page, "Unlock 2 spreads").click();
    await menu("Remove 2 spreads");
    await expect(list).toHaveCount(4);
    expect(await counts(list)).toEqual([a, ...rest]);
    await undo(page).click();
    await expect(list).toHaveCount(6);

    // Another one than the chosen ones is on its own, and stays unopened.
    await list.nth(1).click();
    await list.nth(4).click(right);
    await item(page, "Remove spread").click();
    await expect(list).toHaveCount(5);
    await expect(list.nth(1)).toHaveClass(/active/);
  });

test("the menu follows the keys, and stays inside the window", async ({
  page,
}) => {
  await thumbs(page).nth(2).click(right);
  const menu = page.getByRole("menu", { name: "Spread" });
  const box = (await menu.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(900);
  await page.keyboard.press("ArrowUp");
  await expect(item(page, "Remove spread")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(item(page, "Duplicate spread")).toBeFocused();
  // Delete and the like are for the menu now.
  await page.keyboard.press("Delete");
  await expect(thumbs(page)).toHaveCount(6);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  // The focus goes back to where it was.
  await expect(thumbs(page).nth(2)).toBeFocused();
  await thumbs(page).nth(2).click(right);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(thumbs(page)).toHaveCount(7);
  // Not in Preview.
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await page.getByTestId("active-paper").click(right);
  await expect(page.getByRole("menu")).toHaveCount(0);
});

test("placed photos and photos of the library have their own menu", async ({
  page,
}) => {
  await frames(page).nth(0).click();
  await frames(page).nth(1).click(toggle);
  await frames(page).nth(0).click(right);
  await expect(item(page, "Bring Forward")).toHaveCount(0);
  await item(page, "Remove 2 photos").click();
  await expect(frames(page)).toHaveCount(1);
  await undo(page).click();
  await expect(frames(page)).toHaveCount(3);
  // A photo outside the selection replaces it.
  await frames(page).nth(0).click();
  await frames(page).nth(1).click(toggle);
  await frames(page).nth(2).click(right);
  await item(page, "Remove from spread").click();
  await expect(frames(page)).toHaveCount(2);
  await undo(page).click();

  await tiles(page).nth(3).click(right);
  await expect(page.locator(".asset-tile.chosen")).toHaveCount(1);
  await item(page, "Add to spread").click();
  await expect(frames(page)).toHaveCount(4);
  await tiles(page).nth(0).click();
  await tiles(page).nth(1).click(toggle);
  await tiles(page).nth(1).click(right);
  await item(page, "Remove 2 photos from album").click();
  await page.getByRole("button", { name: "Remove 2 photos" }).click();
  await expect(tiles(page)).toHaveCount(6);
  await undo(page).click();
  await expect(tiles(page)).toHaveCount(8);
});

test("unused photos leave the album without a question", async ({ page }) => {
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles("public/demo/together.jpg");
  await expect(tiles(page)).toHaveCount(9);
  await tiles(page).nth(8).click();
  await page.keyboard.press("Delete");
  await expect(tiles(page)).toHaveCount(8);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(toast(page)).toContainText("1 photo removed from the album.");
});

test("Clear works on the chosen spreads and keeps locked ones", async ({
  page,
}) => {
  const before = await counts(thumbs(page));
  await thumbs(page).nth(3).click();
  await thumbs(page).nth(3).click(right);
  await item(page, "Lock spread").click();
  await thumbs(page).nth(1).click();
  await thumbs(page).nth(3).click(range);
  await page.locator(".layout-bar").getByText("Clear").click();
  await expect(toast(page)).toContainText(
    "Photos cleared from 2 spreads, 1 locked and kept.",
  );
  expect(await counts(thumbs(page))).toEqual(
    before.map((n, i) => (i === 1 || i === 2 ? 0 : n)),
  );
});
