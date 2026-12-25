import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const bar = (page: Page) => page.locator(".layout-bar");
const faint = (page: Page) => expect(bar(page)).toHaveCSS("opacity", "0.45");
const solid = (page: Page) => expect(bar(page)).toHaveCSS("opacity", "1");
const away = async (page: Page) => {
  const b = (await page.locator(".canvas-caption").boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + 5);
};

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByRole("heading", { name: "A day to remember" }).waitFor();
  await away(page);
});

for (const name of ["Essentials", "Studio", "Focus"])
  test(`${name}: the layout bar floats, faint until the pointer or the keyboard is on it`, async ({
    page,
  }) => {
    await page.getByRole("button", { name: /^Workspace:/ }).click();
    await page
      .getByRole("menuitemradio", { name: new RegExp(name, "i") })
      .click();
    await away(page);
    await faint(page);
    const wrap = (await page.locator(".canvas-wrap").boundingBox())!,
      box = (await bar(page).boundingBox())!;
    expect(box.y).toBeGreaterThan(wrap.y);
    expect(box.y + box.height).toBeLessThanOrEqual(wrap.y + wrap.height);
    // Its own room is over the canvas, not below it.
    await bar(page).hover();
    await solid(page);
    // An open menu keeps it, also when the pointer is elsewhere.
    await page.getByRole("button", { name: "Sort photos" }).click();
    await away(page);
    await page.waitForTimeout(900);
    await solid(page);
    await page.keyboard.press("Escape");
    // The keyboard is on Sort now.
    await solid(page);
    await page.locator(".canvas-stage").focus();
    await faint(page);
  });

test("what is dragged or arranged goes below the bar, and Preview hides it", async ({
  page,
}) => {
  const box = (await bar(page).boundingBox())!;
  const x = box.x + 3 + box.height / 2,
    y = box.y + 4;
  const under = () =>
    page.evaluate(
      ([x, y]) => !!document.elementFromPoint(x, y)?.closest(".layout-bar"),
      [x, y],
    );
  expect(await under()).toBe(true);
  const photo = page.locator(".active-paper .photo-frame").first();
  await photo.hover();
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 5 });
  expect(await under()).toBe(false);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  expect(await under()).toBe(true);
  await photo.dblclick();
  await expect(page.locator(".transform-box")).toBeVisible();
  expect(await under()).toBe(false);
  await page.keyboard.press("Escape");
  expect(await under()).toBe(true);
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(bar(page)).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(bar(page)).toBeVisible();
});
