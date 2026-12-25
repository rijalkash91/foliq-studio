import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const paper = (page: Page) => page.getByTestId("active-paper");
const frames = (page: Page) => paper(page).locator(".photo-frame");
const fit = (page: Page) => page.locator(".fit-label");
const undo = (page: Page) => page.getByRole("button", { name: "Undo · ⌘Z" });
const at = (page: Page, n: number) =>
  expect(page.locator(".spread-navigation strong")).toHaveText(
    `Spread 0${n} / 6`,
  );
const box = async (page: Page) => (await paper(page).boundingBox())!;
/** Wheel events over the middle, or over a place given in shares of the paper. */
const wheel = async (
  page: Page,
  events: WheelEventInit[],
  place = { x: 0.5, y: 0.5 },
) => {
  const b = await box(page);
  const point = {
    clientX: b.x + b.width * place.x,
    clientY: b.y + b.height * place.y,
  };
  await paper(page).evaluate(
    (element, [events, point]) => {
      for (const e of events)
        element.dispatchEvent(
          new WheelEvent("wheel", {
            ...point,
            ...e,
            bubbles: true,
            cancelable: true,
          }),
        );
    },
    [events, point] as const,
  );
};
const pinch = (page: Page, by: number, place?: { x: number; y: number }) =>
  wheel(page, Array(8).fill({ deltaY: -by / 8, ctrlKey: true }), place);

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByRole("heading", { name: "A day to remember" }).waitFor();
  await at(page, 2);
});

for (const name of ["Essentials", "Studio", "Focus"])
  test(`${name}: a pinch zooms the spread at the pointer, and Fit returns`, async ({
    page,
  }) => {
    await page.getByRole("button", { name: /^Workspace:/ }).click();
    await page
      .getByRole("menuitemradio", { name: new RegExp(name, "i") })
      .click();
    await page.waitForTimeout(400);
    const before = await box(page);
    const header = await page.locator(".app-header").boundingBox();
    await expect(fit(page)).toHaveText("Fit");
    await expect(fit(page)).toBeDisabled();
    const place = { x: 0.7, y: 0.5 };
    await pinch(page, 80, place);
    await expect(fit(page)).toHaveText("223% · Fit");
    const after = await box(page);
    expect(after.width / before.width).toBeCloseTo(2.23, 1);
    // Larger than its room, the same place of it stays below the pointer.
    await pinch(page, 40, place);
    const more = await box(page);
    expect(more.width).toBeGreaterThan(after.width * 1.4);
    expect(more.x + more.width * place.x).toBeCloseTo(
      after.x + after.width * place.x,
      0,
    );
    expect(more.y + more.height * place.y).toBeCloseTo(
      after.y + after.height * place.y,
      0,
    );
    // Nothing else grows, and the paper stays in its room.
    expect(await page.locator(".app-header").boundingBox()).toEqual(header);
    await expect(page.locator(".spread-peek")).toHaveCount(0);
    expect(
      await page
        .locator(".canvas-stage")
        .evaluate((s) => [s.scrollLeft, s.scrollTop]),
    ).toEqual([0, 0]);
    await fit(page).click();
    await expect(fit(page)).toHaveText("Fit");
    expect(await box(page)).toEqual(before);
    // The photos and the history know nothing of it.
    await expect(undo(page)).toBeDisabled();
  });

test("two fingers move a zoomed spread, and change it only at Fit", async ({
  page,
}) => {
  await pinch(page, 80);
  const before = await box(page);
  await wheel(page, [{ deltaX: 60, deltaY: 30 }]);
  let now = await box(page);
  expect(now.x).toBeCloseTo(before.x - 60, 0);
  expect(now.y).toBeCloseTo(before.y - 30, 0);
  // Far beyond the end it stops there, and the spread stays the same.
  await wheel(page, Array(20).fill({ deltaX: 300 }));
  const wrap = (await page.locator(".canvas-wrap").boundingBox())!;
  now = await box(page);
  expect(now.x + now.width).toBeGreaterThan(wrap.x + wrap.width - 80);
  expect(now.x + now.width).toBeLessThanOrEqual(wrap.x + wrap.width);
  await wheel(page, [{ deltaY: 100, shiftKey: true }]);
  await at(page, 2);
  // Pinched back to Fit; fingers that still glide turn nothing.
  await pinch(page, -200);
  await wheel(page, [{ deltaX: 60 }, { deltaX: 60 }]);
  await expect(fit(page)).toHaveText("Fit");
  await at(page, 2);
  await page.waitForTimeout(400);
  await wheel(page, [{ deltaX: 60 }, { deltaX: 60 }]);
  await at(page, 3);
  // The keys still turn a zoomed one, and the next opens at Fit.
  await pinch(page, 80);
  await page.keyboard.press("ArrowRight");
  await at(page, 4);
  await expect(fit(page)).toHaveText("Fit");
});

test("Space and drag moves a zoomed spread, and nothing on it", async ({
  page,
}) => {
  const photo = frames(page).first();
  await photo.click();
  await pinch(page, 80);
  const before = await box(page);
  const wrap = (await page.locator(".canvas-wrap").boundingBox())!;
  const x = wrap.x + wrap.width / 2,
    y = wrap.y + wrap.height / 2;
  await page.mouse.move(x, y);
  await page.keyboard.down(" ");
  await expect(page.locator(".canvas-wrap")).toHaveClass(/hand-ready/);
  await page.mouse.down();
  await page.mouse.move(x - 80, y - 40, { steps: 4 });
  await expect(page.locator(".drag-ghost,.marquee")).toHaveCount(0);
  await page.mouse.up();
  await page.keyboard.up(" ");
  await expect(page.locator(".canvas-wrap")).not.toHaveClass(/hand/);
  const after = await box(page);
  expect(after.x).toBeCloseTo(before.x - 80, 0);
  expect(after.y).toBeCloseTo(before.y - 40, 0);
  await expect(photo).toHaveClass(/selected/);
  await expect(page.locator(".photo-frame.selected")).toHaveCount(1);
  await expect(undo(page)).toBeDisabled();
  // Without Space the photo is dragged as before, and turns no spread.
  await page.mouse.move(wrap.x + 150, y);
  await page.mouse.down();
  await page.mouse.move(wrap.x + wrap.width - 3, y, { steps: 5 });
  await expect(page.locator(".drag-ghost")).toBeVisible();
  await page.waitForTimeout(900);
  await at(page, 2);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  // Space alone selects the photo with the focus.
  await page.keyboard.press("ControlOrMeta+d");
  await photo.focus();
  await page.keyboard.press(" ");
  await expect(photo).toHaveClass(/selected/);
});

test("a photo moves as far as the pointer while zoomed", async ({ page }) => {
  // The first one is as high as the spread; this one has room below it.
  // Moved over another one it comes last, so it is told by its ID.
  const id = await frames(page).nth(1).getAttribute("data-id");
  const photo = paper(page).locator(`.photo-frame[data-id="${id}"]`);
  const place = () =>
    photo.evaluate((f) => [
      parseFloat(f.style.left),
      parseFloat(f.style.top),
      parseFloat(f.style.width),
    ]);
  await photo.dblclick();
  const f = (await photo.boundingBox())!,
    b = await box(page);
  await pinch(page, 60, {
    x: (f.x + f.width / 2 - b.x) / b.width,
    y: (f.y + f.height / 2 - b.y) / b.height,
  });
  const from = await place(),
    big = await box(page);
  const x = f.x + f.width / 2,
    y = f.y + f.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 40, y + 63, { steps: 5 });
  await page.mouse.up();
  const to = await place();
  // As far as the pointer went, give or take what a line pulls.
  expect(Math.abs(((to[0] - from[0]) / 100) * big.width - 40)).toBeLessThan(8);
  expect(Math.abs(((to[1] - from[1]) / 100) * big.height - 63)).toBeLessThan(8);
  expect(to[2]).toBeCloseTo(from[2], 3);
  await undo(page).click();
  await expect.poll(place).toEqual(from);
  // The zoom of the canvas is no step of its own, and stays.
  await expect(undo(page)).toBeDisabled();
  await expect(fit(page)).toHaveText("182% · Fit");
});
