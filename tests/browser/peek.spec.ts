import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const peek = (page: Page) => page.locator(".spread-peek");
const paper = (page: Page) => page.getByTestId("active-paper");
const current = (page: Page) =>
  page
    .locator(".spread-thumb")
    .evaluateAll((all) =>
      all.findIndex((e) => e.getAttribute("aria-current") === "true"),
    );
const choose = async (page: Page, name: string) => {
  await page.getByRole("button", { name: /^Workspace:/ }).click();
  await page
    .getByRole("menuitemradio", { name: new RegExp(name, "i") })
    .click();
};
test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByRole("heading", { name: "A day to remember" }).waitFor();
});

for (const workspace of ["Essentials", "Studio"])
  test(`the spreads beside the open one show and open in ${workspace}`, async ({
    page,
  }) => {
    if (workspace === "Studio") await choose(page, "Studio");
    const thumbs = page.locator(".spread-thumb");
    await thumbs.nth(1).click();
    await expect(peek(page)).toHaveCount(2);
    if (workspace === "Studio")
      await page.setViewportSize({ width: 1100, height: 900 });
    const wrap = (await page.locator(".canvas-wrap").boundingBox())!;
    const open = (await paper(page).boundingBox())!;
    for (const n of [0, 1]) {
      const b = (await peek(page).nth(n).boundingBox())!;
      expect(b.width).toBeCloseTo(open.width, 0);
      expect(b.height).toBeCloseTo(open.height, 0);
      expect(b.y).toBeCloseTo(open.y, 0);
      // Beside the open spread, and partly in view.
      if (n) expect(b.x).toBeGreaterThan(open.x + open.width);
      else expect(b.x + b.width).toBeLessThan(open.x);
      if (n) expect(b.x).toBeLessThan(wrap.x + wrap.width - 5);
      else expect(b.x + b.width).toBeGreaterThan(wrap.x + 5);
    }
    const middle = open.y + open.height / 2;
    await page.mouse.click(open.x + open.width + 18, middle);
    expect(await current(page)).toBe(2);
    await page.mouse.click(open.x - 18, middle);
    expect(await current(page)).toBe(1);
    // Nothing is beside the ends.
    await thumbs.first().click();
    await expect(peek(page)).toHaveCount(1);
    await thumbs.last().click();
    await expect(peek(page)).toHaveCount(1);
  });

test("Preview and Focus show one spread", async ({ page }) => {
  await page.locator(".spread-thumb").nth(1).click();
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(peek(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(peek(page)).toHaveCount(2);
  await choose(page, "Focus");
  await expect(peek(page)).toHaveCount(0);
});

test("the spread beside slides in, unless less motion is asked for", async ({
  page,
}) => {
  const moving = () =>
    page.evaluate(
      () =>
        document
          .querySelector(".canvas-wrap")!
          .getAnimations({ subtree: true })
          .filter((a) => a.effect?.getTiming().duration === 240).length,
    );
  await page.locator(".spread-thumb").nth(1).click();
  await page.keyboard.press("ArrowRight");
  expect(await moving()).toBe(0);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const start = (await paper(page).boundingBox())!;
  await page.keyboard.press("ArrowRight");
  expect(await moving()).toBe(3);
  await expect.poll(moving).toBe(0);
  expect((await paper(page).boundingBox())!).toEqual(start);
  // Not to a spread further away.
  await page.locator(".spread-thumb").first().click();
  expect(await moving()).toBe(0);
});
