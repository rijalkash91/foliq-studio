import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

const box = async (l: Locator) => (await l.boundingBox())!;
const choose = async (page: Page, name: string) => {
  await page.getByRole("button", { name: /^Workspace:/ }).click();
  await page
    .getByRole("menuitemradio", { name: new RegExp(name, "i") })
    .click();
};
const open = async (page: Page) => {
  await page.goto("/");
  await page.getByRole("heading", { name: "A day to remember" }).waitFor();
};
const drag = async (page: Page, handle: Locator, x: number, y: number) => {
  const b = await box(handle);
  const at = [b.x + b.width / 2, b.y + b.height / 2];
  await page.mouse.move(at[0], at[1]);
  await page.mouse.down();
  await page.mouse.move(at[0] + x, at[1] + y, { steps: 5 });
  await page.mouse.up();
};

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
});

for (const workspace of ["Essentials", "Studio"])
  test(`the panels are resized in ${workspace}`, async ({ page }) => {
    const studio = workspace === "Studio";
    if (studio) await choose(page, "Studio");
    const spreads = page.locator(".filmstrip"),
      photos = page.locator(".asset-panel");
    const left = studio ? spreads : photos,
      bottom = studio ? photos : spreads;
    const paper = page.getByTestId("active-paper");
    const handles = page.getByRole("separator");
    await expect(handles).toHaveCount(2);
    const [wide, high, page1] = [
      (await box(left)).width,
      (await box(bottom)).height,
      await box(paper),
    ];
    const picture = bottom
      .locator(studio ? ".asset-image" : ".spread-thumb")
      .first();
    const small = await box(picture);
    const selected = await page
      .locator(".spread-thumb.active")
      .getAttribute("data-id");

    await drag(page, handles.nth(0), 60, 0);
    expect((await box(left)).width).toBeCloseTo(wide + 60, 0);
    await drag(page, handles.nth(1), 0, -90);
    expect((await box(bottom)).height).toBeCloseTo(high + 90, 0);
    // The pictures use the room, and the spread stays whole.
    expect((await box(picture)).height).toBeGreaterThan(small.height + 20);
    const paper2 = await box(paper);
    expect(paper2.width).toBeLessThan(page1.width);
    expect(paper2.width / paper2.height).toBeCloseTo(
      page1.width / page1.height,
      1,
    );
    const dock = await box(page.getByTestId("layout-dock"));
    expect(paper2.y + paper2.height).toBeLessThanOrEqual(dock.y);

    // Not so far that the spread has no room, also in a smaller window.
    await drag(page, handles.nth(0), 1200, 0);
    await drag(page, handles.nth(1), 0, -800);
    for (const [width, height] of [
      [1440, 900],
      [1200, 720],
    ]) {
      await page.setViewportSize({ width, height });
      const column = await box(page.locator(".canvas-column"));
      expect(column.width).toBeGreaterThan(660);
      expect(column.height).toBeGreaterThan(400);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBe(width);
    }
    await page.setViewportSize({ width: 1440, height: 900 });

    // Kept after opening again, and the usual size after a double click.
    const size = (await box(left)).width;
    await page.reload();
    await page.getByRole("heading", { name: "A day to remember" }).waitFor();
    expect((await box(left)).width).toBeCloseTo(size, 0);
    await handles.nth(0).dblclick();
    await handles.nth(1).dblclick();
    expect((await box(left)).width).toBeCloseTo(wide, 0);
    expect((await box(bottom)).height).toBeCloseTo(high, 0);
    expect((await box(picture)).height).toBeCloseTo(small.height, 0);

    // The arrow keys resize, and go nowhere else.
    await handles.nth(0).focus();
    await page.keyboard.press("ArrowRight");
    expect((await box(left)).width).toBeCloseTo(wide + 16, 0);
    await handles.nth(1).focus();
    await page.keyboard.press("ArrowUp");
    expect((await box(bottom)).height).toBeCloseTo(high + 16, 0);
    await expect(page.locator(".spread-thumb.active")).toHaveAttribute(
      "data-id",
      selected!,
    );
  });

test("each workspace has sizes of its own, and Focus and Preview none", async ({
  page,
}) => {
  const handles = page.getByRole("separator");
  await drag(page, handles.nth(0), 80, 0);
  await choose(page, "Studio");
  const studio = (await box(page.locator(".filmstrip"))).width;
  expect(studio).toBeLessThan(220);
  await choose(page, "Focus");
  await expect(handles).toHaveCount(0);
  await choose(page, "Essentials");
  expect((await box(page.locator(".asset-panel"))).width).toBeCloseTo(350, 0);
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(handles.first()).not.toBeVisible();
});
