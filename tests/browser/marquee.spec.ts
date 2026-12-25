import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

const tiles = (page: Page) => page.locator(".asset-tile");
const chosen = (page: Page) => page.locator(".asset-tile.chosen");
const names = async (page: Page) =>
  (await chosen(page).locator("> span").allTextContents()).map((name) =>
    Number(name.match(/\d+/)![0]),
  );
const picked = (page: Page) =>
  page.locator(".album-canvas.interactive .photo-frame.selected");
const frames = (page: Page) =>
  page.locator(".album-canvas.interactive .photo-frame");
const thumbs = (page: Page) => page.locator(".spread-thumb");
const cards = (page: Page) => page.locator(".story-card");
const box = async (l: Locator) => (await l.boundingBox())!;
type Point = [number, number];
/** Presses and draws, without letting go. */
async function draw(page: Page, from: Point, ...to: Point[]) {
  await page.mouse.move(...from);
  await page.mouse.down();
  for (const point of to) await page.mouse.move(...point, { steps: 5 });
}
async function marquee(page: Page, from: Point, ...to: Point[]) {
  await draw(page, from, ...to);
  await expect(page.locator(".marquee")).toHaveCount(1);
  await page.mouse.up();
  await expect(page.locator(".marquee")).toHaveCount(0);
  await expect(page.locator("[data-marquee]")).toHaveCount(0);
}
const workspace = async (page: Page, name: string) => {
  await page.getByRole("button", { name: /^Workspace:/ }).click();
  await page
    .getByRole("menuitemradio", { name: new RegExp(name, "i") })
    .click();
};
const storyboard = (page: Page) =>
  page.getByRole("button", { name: "Storyboard", exact: true }).click();
const undo = (page: Page) => page.getByRole("button", { name: "Undo · ⌘Z" });

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByRole("heading", { name: "A day to remember" }).waitFor();
});

test("draws around photos of the library in every direction, touching is enough", async ({
  page,
}) => {
  const [one, four] = [
    await box(tiles(page).nth(0)),
    await box(tiles(page).nth(3)),
  ];
  const gap = one.x + one.width + 4;
  // Two columns: the gap between them, and the edge at the left of them.
  const left = one.x - 8,
    top = one.y + 30,
    low = four.y + 20;
  for (const [from, to] of [
    [
      [left, top],
      [one.x + 9, low],
    ],
    [
      [left, low],
      [one.x + 9, top],
    ],
    [
      [gap, top],
      [gap - 12, low],
    ],
    [
      [gap, low],
      [gap - 12, top],
    ],
  ] as [Point, Point][]) {
    await marquee(page, from, to);
    expect(await names(page)).toEqual([1, 3]);
    await page.keyboard.press("Escape");
  }
  await marquee(page, [left, top], [four.x + 5, low]);
  expect(await names(page)).toEqual([1, 2, 3, 4]);
  // Nothing in it selects nothing, like a click on an empty area.
  await marquee(page, [gap, top], [gap, top + 40]);
  await expect(chosen(page)).toHaveCount(0);
  await expect(undo(page)).toBeDisabled();
});

test("Shift adds and Command turns around, from the selection before it", async ({
  page,
}) => {
  const [one, five] = [
    await box(tiles(page).nth(0)),
    await box(tiles(page).nth(4)),
  ];
  const left = one.x - 8,
    inside = one.x + 9;
  await tiles(page).nth(1).click();
  await tiles(page)
    .nth(2)
    .click({ modifiers: ["ControlOrMeta"] });
  await page.keyboard.down("Shift");
  await marquee(page, [left, one.y + 30], [inside, five.y + 9]);
  await page.keyboard.up("Shift");
  expect(await names(page)).toEqual([1, 2, 3, 5]);
  // Back and forth over the same photos turns each of them around once.
  await page.keyboard.down("ControlOrMeta");
  await marquee(
    page,
    [left, one.y + 30],
    [inside, five.y + 9],
    [inside, one.y + 50],
    [inside, five.y + 9],
  );
  await page.keyboard.up("ControlOrMeta");
  expect(await names(page)).toEqual([2]);
});

test("Escape, another window and a mere click leave the selection alone", async ({
  page,
}) => {
  const one = await box(tiles(page).nth(0));
  const from: Point = [one.x - 8, one.y + 30],
    to: Point = [one.x + 60, one.y + 60];
  await tiles(page).nth(4).click();
  for (const cancel of ["Escape", "blur"]) {
    await draw(page, from, to);
    await expect(tiles(page).nth(0)).toHaveAttribute("data-marquee", "in");
    await expect(tiles(page).nth(4)).toHaveAttribute("data-marquee", "out");
    if (cancel === "Escape") await page.keyboard.press("Escape");
    else await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await expect(page.locator(".marquee")).toHaveCount(0);
    await expect(page.locator("[data-marquee]")).toHaveCount(0);
    await page.mouse.up();
    expect(await names(page)).toEqual([5]);
  }
  // A photo that is pressed is dragged, as always.
  await draw(page, [one.x + 40, one.y + 40], [one.x + 80, one.y + 90]);
  await expect(page.locator(".drag-ghost")).toBeVisible();
  await expect(page.locator(".marquee")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  // The next click works again.
  await page.mouse.click(...from);
  await expect(chosen(page)).toHaveCount(0);
});

for (const name of ["Essentials", "Studio"])
  test(`${name}: the photo panel scrolls on while the marquee is at its end`, async ({
    page,
  }) => {
    await workspace(page, name);
    await page
      .locator("input[type=file][multiple]")
      .setInputFiles(Array(24).fill("public/demo/together.jpg"));
    await expect(tiles(page)).toHaveCount(32);
    await page.locator(".toast button").click();
    await page.keyboard.press("Escape");
    const list = page.locator(".photo-grid");
    const at = await box(list),
      one = await box(tiles(page).nth(0));
    const offset = () => list.evaluate((l) => l.scrollTop + l.scrollLeft);
    const from: Point =
      name === "Studio" ? [one.x - 6, one.y + 20] : [one.x - 8, one.y + 20];
    const middle: Point = [at.x + at.width / 2, at.y + at.height / 2];
    const end: Point =
      name === "Studio"
        ? [at.x + at.width - 4, at.y + 60]
        : [at.x + at.width - 30, at.y + at.height - 4];
    await draw(page, from, middle);
    await page.waitForTimeout(200);
    expect(await offset()).toBe(0);
    await page.mouse.move(...end, { steps: 4 });
    await expect(tiles(page).last()).toHaveAttribute("data-marquee", "in", {
      timeout: 15000,
    });
    await page.mouse.up();
    await expect(chosen(page)).toHaveCount(32);
    const stopped = await offset();
    expect(stopped).toBeGreaterThan(200);
    await page.waitForTimeout(150);
    expect(await offset()).toBe(stopped);
  });

for (const name of ["Essentials", "Studio", "Focus"])
  test(`${name}: draws around photos of the spread`, async ({ page }) => {
    await workspace(page, name);
    await expect(frames(page)).toHaveCount(3);
    const stage = await box(page.locator(".canvas-wrap")),
      paper = await box(page.getByTestId("active-paper"));
    // From the empty room above the paper, or its own edge.
    const top = Math.max(stage.y + 2, paper.y + 3);
    const all = await Promise.all(
      [0, 1, 2].map((n) => box(frames(page).nth(n))),
    );
    const right = all.filter((f) => f.x > paper.x + paper.width / 2);
    expect(right).toHaveLength(2);
    await marquee(
      page,
      [paper.x + paper.width - 4, top],
      [right[0].x + 20, paper.y + paper.height - 4],
    );
    await expect(picked(page)).toHaveCount(2);
    await page.keyboard.down("Shift");
    await marquee(page, [paper.x + 4, top], [paper.x + 60, paper.y + 200]);
    await page.keyboard.up("Shift");
    await expect(picked(page)).toHaveCount(3);
    await expect(page.locator(".spread-navigation")).toContainText("02 / 6");
    await expect(undo(page)).toBeDisabled();
    await page.keyboard.press("Delete");
    await expect(frames(page)).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(frames(page)).toHaveCount(3);
  });

test("draws around photos that lie over each other, but none of a locked spread", async ({
  page,
}) => {
  await workspace(page, "Studio");
  const paper = await box(page.getByTestId("active-paper"));
  const area: [Point, Point] = [
    [paper.x + 4, paper.y + 4],
    [paper.x + paper.width - 4, paper.y + paper.height - 4],
  ];
  // The second photo goes over the first one.
  const [a, b] = [
    await box(frames(page).nth(0)),
    await box(frames(page).nth(1)),
  ];
  await page.mouse.dblclick(b.x + 60, b.y + 60);
  await draw(page, [b.x + 60, b.y + 60], [a.x + 90, a.y + 90]);
  await page.mouse.up();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await marquee(page, ...area);
  await expect(picked(page)).toHaveCount(3);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /^Lock spread/ }).click();
  await marquee(page, ...area);
  await expect(page.locator(".photo-frame.selected")).toHaveCount(0);
});

for (const name of ["Essentials", "Studio"])
  test(`${name}: draws around spreads, also from between two of them`, async ({
    page,
  }) => {
    await workspace(page, name);
    const [two, three, four] = await Promise.all(
      [1, 2, 3].map((n) => box(thumbs(page).nth(n))),
    );
    const down = name === "Studio";
    const from: Point = down
      ? [two.x + 40, (two.y + two.height + three.y) / 2]
      : [(two.x + two.width + three.x) / 2, two.y + 30];
    await marquee(
      page,
      from,
      down ? [two.x + 60, four.y + 20] : [four.x + 20, two.y + 40],
    );
    // One of them opens, and no spread was added.
    await expect(thumbs(page)).toHaveCount(6);
    await expect(page.locator(".spread-thumb.chosen")).toHaveCount(2);
    await expect(page.locator(".spread-navigation")).toContainText("03 / 6");
    await page.keyboard.press("Delete");
    await expect(thumbs(page)).toHaveCount(4);
    await undo(page).click();
    await expect(thumbs(page)).toHaveCount(6);
    // Without moving, the same press still adds one.
    await page.mouse.click(...from);
    await expect(thumbs(page)).toHaveCount(7);
  });

test("draws around storyboard cards and scrolls to the ones below", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1200, height: 640 });
  await storyboard(page);
  await page.getByLabel("Storyboard columns").selectOption("2");
  const view = await box(page.locator(".content-view")),
    first = await box(cards(page).nth(0));
  await marquee(
    page,
    [first.x - 10, first.y + 20],
    [first.x + first.width + 60, first.y + 60],
  );
  await expect(page.locator(".story-card.chosen")).toHaveCount(2);
  await expect(page.locator(".story-density")).toContainText("2 of 6");
  await draw(
    page,
    [first.x - 10, first.y + 20],
    [first.x + 40, view.y + view.height - 5],
  );
  await expect(cards(page).nth(4)).toHaveAttribute("data-marquee", "in", {
    timeout: 10000,
  });
  await page.mouse.up();
  await expect(page.locator(".story-card.chosen")).toHaveCount(3);
  await expect(cards(page)).toHaveCount(6);
  await expect(undo(page)).toBeDisabled();
  await page.keyboard.press("Delete");
  await expect(cards(page)).toHaveCount(3);
});
