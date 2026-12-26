import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const bar = (page: Page) => page.locator(".layout-bar");
const place = async (page: Page, selector: string) =>
  (await page.locator(selector).boundingBox())!;
const choose = async (page: Page, name: string) => {
  await page.getByRole("button", { name: /^Workspace:/ }).click();
  await page
    .getByRole("menuitemradio", { name: new RegExp(name, "i") })
    .click();
};
/** Fully readable, and where and as high as it was. */
const steady = async (page: Page, box: object) => {
  await expect(bar(page)).toHaveCSS("opacity", "1");
  expect(await place(page, ".layout-bar")).toEqual(box);
};

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByRole("heading", { name: "A day to remember" }).waitFor();
});

for (const name of ["Essentials", "Studio", "Focus"])
  test(`${name}: the layout bar has a row of its own below the paper`, async ({
    page,
  }) => {
    await choose(page, name);
    for (const [width, height] of [
      [900, 700],
      [1280, 800],
      [1440, 900],
      [1600, 1000],
      [1920, 1080],
    ]) {
      await page.setViewportSize({ width, height });
      // The paper follows the window a moment later.
      await expect(async () => {
        const stage = await place(page, ".canvas-stage"),
          wrap = await place(page, ".canvas-wrap"),
          paper = await place(page, ".active-paper"),
          box = await place(page, ".layout-bar");
        expect(box.height).toBeGreaterThanOrEqual(40);
        expect(box.height).toBeLessThanOrEqual(44);
        expect(box.x).toBeCloseTo(stage.x, 0);
        expect(box.width).toBeCloseTo(stage.width, 0);
        expect(box.y + box.height).toBeCloseTo(stage.y + stage.height, 0);
        expect(box.y).toBeGreaterThanOrEqual(wrap.y + wrap.height - 0.5);
        expect(paper.y).toBeGreaterThanOrEqual(wrap.y);
        expect(paper.y + paper.height).toBeLessThanOrEqual(box.y);
      }).toPass();
      for (const control of [
        "Previous layout · ↑",
        "Next layout · ↓",
        "All layouts",
        "Clear",
        "Sort photos",
        "Auto design",
      ]) {
        const button = bar(page).getByRole("button", {
          name: control,
          exact: true,
        });
        await expect(button).toBeEnabled();
        await expect(button).toBeInViewport({ ratio: 1 });
      }
      expect(
        await bar(page).evaluate((e) => e.scrollWidth - e.clientWidth),
      ).toBeLessThanOrEqual(0);
    }
  });

test("the layout bar stays as it is while it is used, and beside a selection, a drag or free transform", async ({
  page,
}) => {
  const box = await place(page, ".layout-bar");
  const wrap = await place(page, ".canvas-wrap");
  await page.mouse.move(wrap.x + 5, wrap.y + 5);
  await steady(page, box);
  await bar(page).hover();
  await steady(page, box);
  const sort = page.getByRole("button", { name: "Sort photos" });
  await sort.click();
  await expect(page.getByRole("menu")).toBeInViewport({ ratio: 1 });
  await steady(page, box);
  await page.keyboard.press("Escape");
  await expect(sort).toBeFocused();
  await steady(page, box);

  const photo = page.locator(".active-paper .photo-frame").first();
  const layout = await page.locator(".layout-stepper span").textContent();
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await photo.click();
  await steady(page, box);
  await photo.hover();
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 5 });
  await steady(page, box);
  // Dropped on it, the photo stays where it was and no control is used.
  await page.mouse.up();
  await expect(page.locator(".layout-stepper span")).toHaveText(layout!);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: /^Undo/ }).first(),
  ).toBeDisabled();

  await photo.dblclick();
  await expect(page.locator(".transform-box")).toBeVisible();
  await steady(page, box);
  await page.keyboard.press("Escape");

  // A press on its empty part draws no rectangle and keeps the selection.
  await photo.click();
  await page.mouse.move(box.x + 20, y);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, y - 200, { steps: 5 });
  await expect(page.locator("body")).not.toHaveClass(/drawing-marquee/);
  await page.mouse.up();
  await expect(photo).toHaveClass(/selected/);
  await steady(page, box);
});

test("a photo that is held over the layout bar turns no spread", async ({
  page,
}) => {
  const box = await place(page, ".layout-bar");
  const title = page.locator(".spread-navigation strong");
  const before = await title.textContent();
  await page.locator(".active-paper .photo-frame").first().hover();
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 6, box.y + 20, { steps: 5 });
  await page.waitForTimeout(700);
  await expect(title).toHaveText(before!);
  await page.keyboard.press("Escape");
  await page.mouse.up();
});

for (const name of ["Essentials", "Focus"])
  test(`${name}: Preview gives the room of the layout bar to the canvas`, async ({
    page,
  }) => {
    await choose(page, name);
    const stage = () => place(page, ".canvas-stage");
    const before = await place(page, ".layout-bar");
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    await expect(bar(page)).toBeHidden();
    await expect(async () => {
      const wrap = await place(page, ".canvas-wrap"),
        all = await stage();
      // Only the dots of Focus are below it.
      expect(all.y + all.height - wrap.y - wrap.height).toBeLessThanOrEqual(
        name === "Focus" ? 30.5 : 0.5,
      );
    }).toPass();
    await page.keyboard.press("Escape");
    await expect(bar(page)).toBeVisible();
    await expect(async () =>
      expect(await place(page, ".layout-bar")).toEqual(before),
    ).toPass();
  });
