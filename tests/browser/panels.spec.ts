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
    // Photos in Studio make room for another row instead of growing.
    const pictured = (await box(picture)).height;
    if (studio)
      expect(pictured * 2).toBeLessThan((await box(bottom)).height - 90);
    else expect(pictured).toBeGreaterThan(small.height + 20);
    const paper2 = await box(paper);
    expect(paper2.width).toBeLessThan(page1.width);
    expect(paper2.width / paper2.height).toBeCloseTo(
      page1.width / page1.height,
      1,
    );
    const dock = await box(page.getByTestId("layout-dock"));
    expect(paper2.y + paper2.height).toBeLessThanOrEqual(dock.y);
    expect(dock.y + dock.height).toBeLessThanOrEqual((await box(bottom)).y + 1);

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

for (const workspace of ["Essentials", "Studio"])
  test(`the pictures fit the panels of ${workspace} at every size, without a scroll bar`, async ({
    page,
  }) => {
    const studio = workspace === "Studio";
    for (const [width, height] of [
      [1440, 900],
      [1100, 720],
    ])
      for (const [left, bottom] of [
        [0, 0],
        [140, 150],
        [300, 240],
        [480, 420],
      ]) {
        await page.setViewportSize({ width, height });
        await page.evaluate(
          ([name, left, bottom]) =>
            localStorage.setItem(
              "foliq-panels",
              JSON.stringify(left ? { [name]: { left, bottom } } : {}),
            ),
          [workspace.toLowerCase(), left, bottom] as const,
        );
        await page.reload();
        await page
          .getByRole("heading", { name: "A day to remember" })
          .waitFor();
        await choose(page, workspace);
        const lists = await page.evaluate(() =>
          [".spread-list", ".photo-grid"].map((name) => {
            const list = document.querySelector<HTMLElement>(name)!;
            const at = list.getBoundingClientRect();
            const first = list
              .querySelector(".spread-thumb, .asset-tile")!
              .getBoundingClientRect();
            return {
              wider: list.scrollWidth - list.clientWidth,
              higher: list.scrollHeight - list.clientHeight,
              // A bar takes room from the content.
              bar:
                list.offsetWidth -
                list.clientWidth +
                list.offsetHeight -
                list.clientHeight,
              // The number and the name below the picture included.
              below: at.bottom - first.bottom,
              left: first.left - at.left,
              // All pictures of photos are square.
              square: [...list.querySelectorAll(".asset-image")].every((p) => {
                const { width, height } = p.getBoundingClientRect();
                return Math.abs(width - height) < 1;
              }),
              // The rows that show are whole, so nothing is cut off.
              rows: new Set(
                [...list.querySelectorAll<HTMLElement>(".asset-tile")].map(
                  (tile) => tile.offsetTop,
                ),
              ).size,
              tile: first.height,
              size: Math.min(first.width, first.height),
            };
          }),
        );
        const [column, row] = studio ? lists : [lists[1], lists[0]];
        const where = `${width} ${left} ${bottom}`;
        expect(column.wider, where).toBe(0);
        // Room for the line around the open spread.
        expect(column.left, where).toBeGreaterThanOrEqual(1);
        if (studio && bottom === 420 && height === 900) {
          expect(row.rows, where).toBeGreaterThan(1);
          expect(row.tile, where).toBeLessThan(130);
        } else expect(row.higher, where).toBe(0);
        expect(row.below, where).toBeGreaterThanOrEqual(0);
        for (const list of lists) {
          expect(list.bar, where).toBe(0);
          expect(list.square, where).toBe(true);
          expect(list.size, where).toBeGreaterThan(40);
        }
      }
  });

test("a mouse wheel moves a row of spreads sideways", async ({ page }) => {
  await drag(page, page.getByRole("separator").nth(1), 0, -200);
  const list = page.locator(".spread-list");
  await list.hover();
  await page.mouse.wheel(0, 300);
  await expect.poll(() => list.evaluate((el) => el.scrollLeft)).toBe(300);
});
