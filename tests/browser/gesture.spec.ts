import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const frames = (page: Page) =>
  page.locator(".album-canvas.interactive .photo-frame");
const undo = (page: Page) => page.getByRole("button", { name: "Undo · ⌘Z" });
const look = (page: Page) =>
  frames(page).evaluateAll((all) =>
    all.map((f) => [
      f.getAttribute("style"),
      f.querySelector("img")?.getAttribute("style"),
    ]),
  );
const middle = async (page: Page, n = 0) => {
  const b = (await frames(page).nth(n).boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByRole("heading", { name: "A day to remember" }).waitFor();
});

for (const gesture of ["crop", "move", "resize", "drag"])
  test(`${gesture}: Escape, a lost pointer and another window change nothing`, async ({
    page,
  }) => {
    const at = await middle(page);
    if (gesture === "crop") {
      await page.keyboard.down("Alt");
    } else if (gesture !== "drag") {
      await page.mouse.dblclick(at.x, at.y);
      await expect(page.locator(".transform-box")).toBeVisible();
    }
    if (gesture === "resize") {
      const corner = (await page.locator(".frame-edge.se").boundingBox())!;
      at.x = corner.x + corner.width / 2;
      at.y = corner.y + corner.height / 2;
    }
    const before = await look(page);
    for (const end of ["Escape", "blur", "pointercancel"]) {
      await page.mouse.move(at.x, at.y);
      await page.mouse.down();
      await page.mouse.move(at.x - 60, at.y - 40, { steps: 4 });
      if (gesture === "drag")
        await expect(page.locator(".drag-ghost")).toBeVisible();
      else expect(await look(page)).not.toEqual(before);
      if (end === "Escape") await page.keyboard.press("Escape");
      else
        await page.evaluate(
          (type) =>
            window.dispatchEvent(
              type === "blur"
                ? new Event("blur")
                : new PointerEvent("pointercancel", { pointerId: 1 }),
            ),
          end,
        );
      await expect(page.locator(".drag-ghost,.snap-line")).toHaveCount(0);
      expect(await look(page)).toEqual(before);
      // Moving on and letting go does nothing any more.
      await page.mouse.move(at.x - 90, at.y - 70, { steps: 2 });
      await page.mouse.up();
      expect(await look(page)).toEqual(before);
    }
    await expect(undo(page)).toBeDisabled();
    // The next one works.
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    if (gesture === "drag") {
      const other = await middle(page, 1);
      await page.keyboard.down("Control");
      await page.mouse.move(other.x, other.y, { steps: 4 });
      await page.mouse.up();
      await page.keyboard.up("Control");
    } else {
      await page.mouse.move(at.x - 60, at.y - 40, { steps: 4 });
      await page.mouse.up();
    }
    await expect(undo(page)).toBeEnabled();
    await undo(page).click();
    await expect(undo(page)).toBeDisabled();
    await expect.poll(() => look(page)).toEqual(before);
  });

test("the zoom slider and held keys are one undo step", async ({ page }) => {
  await frames(page).first().click();
  const before = await look(page);
  const zoom = page.getByLabel("Crop zoom");
  // The settings fade in first.
  await expect(zoom).toBeVisible();
  await zoom.focus();
  for (let i = 0; i < 12; i++) await page.keyboard.press("ArrowRight");
  await expect(zoom).toHaveValue("1.6");
  // Later it is another step.
  await page.waitForTimeout(900);
  await page.keyboard.press("ArrowRight");
  await undo(page).click();
  await expect(zoom).toHaveValue("1.6");
  await undo(page).click();
  await expect(undo(page)).toBeDisabled();
  await expect.poll(() => look(page)).toEqual(before);

  await frames(page).first().click();
  for (let i = 0; i < 8; i++) await page.keyboard.press("Alt+Shift+ArrowRight");
  expect(await look(page)).not.toEqual(before);
  await undo(page).click();
  await expect(undo(page)).toBeDisabled();
  await expect.poll(() => look(page)).toEqual(before);
});
