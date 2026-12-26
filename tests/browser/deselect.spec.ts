import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const photos = (page: Page) => page.locator(".asset-tile.chosen");
const spreads = (page: Page) => page.locator(".spread-thumb.chosen");
const frame = (page: Page) => page.locator(".photo-frame.selected");
const undo = (page: Page) => page.getByRole("button", { name: "Undo · ⌘Z" });
/** Two photos, a photo on the spread and three spreads. */
async function selectAll(page: Page) {
  const thumbs = page.locator(".spread-thumb");
  await thumbs.nth(1).click();
  await page.locator(".asset-tile").nth(0).click();
  await page
    .locator(".asset-tile")
    .nth(1)
    .click({ modifiers: ["ControlOrMeta"] });
  await thumbs.nth(3).click({ modifiers: ["Shift"] });
  await page.locator(".album-canvas.interactive .photo-frame").first().click();
  await expectSelected(page, true);
}
async function expectSelected(page: Page, yes: boolean) {
  await expect(photos(page)).toHaveCount(yes ? 2 : 0);
  await expect(spreads(page)).toHaveCount(yes ? 3 : 0);
  await expect(frame(page)).toHaveCount(yes ? 1 : 0);
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByRole("heading", { name: "A day to remember" }).waitFor();
});

for (const workspace of ["essentials", "studio"])
  test(`⌘D, Escape and a click on any empty area deselect everything in ${workspace}`, async ({
    page,
  }) => {
    await page.evaluate(
      (w) => localStorage.setItem("foliq-workspace", w),
      workspace,
    );
    await page.reload();
    for (const key of ["ControlOrMeta+d", "Escape"]) {
      await selectAll(page);
      await page.keyboard.press(key);
      await expectSelected(page, false);
    }
    // After the zoom slider was used, which keeps the focus.
    for (const key of ["ControlOrMeta+d", "Escape"]) {
      await selectAll(page);
      await page.locator('.inspector input[type="range"]').first().focus();
      await page.keyboard.press(key);
      await expectSelected(page, false);
    }
    // Around the paper, on the paper beside the photos, and in both panels.
    const areas: [string, "start" | "end"][] = [
      [".canvas-wrap", "start"],
      [".album-canvas.interactive", "start"],
      [".filmstrip", "start"],
      [".filmstrip", "end"],
    ];
    for (const [selector, corner] of areas) {
      await selectAll(page);
      const box = (await page.locator(selector).boundingBox())!;
      await page.mouse.click(
        corner === "start" ? box.x + 4 : box.x + box.width - 4,
        corner === "start" ? box.y + 4 : box.y + box.height - 4,
      );
      await expectSelected(page, false);
    }
    await selectAll(page);
    const tile = (await page.locator(".asset-tile").first().boundingBox())!;
    const next = (await page.locator(".asset-tile").nth(1).boundingBox())!;
    // The gap between two photos of the library.
    await page.mouse.click((tile.x + tile.width + next.x) / 2, tile.y + 20);
    await expectSelected(page, false);
    await expect(undo(page)).toBeDisabled();
  });

test("controls, menus and drags keep the selection", async ({ page }) => {
  await selectAll(page);
  // Closing the menu with a click elsewhere is not also a deselect.
  await page.getByRole("button", { name: "Sort photos" }).click();
  const wrap = (await page.locator(".canvas-wrap").boundingBox())!;
  await page.mouse.click(wrap.x + 4, wrap.y + 4);
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expectSelected(page, true);
  await page.getByLabel("Project menu").first().click();
  await page.mouse.click(wrap.x + 4, wrap.y + 4);
  await expectSelected(page, true);
  // The bars and the inspector, which comes a moment later, work on it.
  await expect(page.locator(".inspector")).toBeVisible();
  for (const selector of [".layout-bar", ".inspector .panel-title"]) {
    const box = (await page.locator(selector).boundingBox())!;
    // Not on the edge that resizes the panel beside it.
    await page.mouse.click(box.x + 12, box.y + box.height / 2);
  }
  await page.mouse.move(wrap.x + 4, wrap.y + 4);
  await page.mouse.down();
  await page.mouse.move(wrap.x + 4, wrap.y + 60, { steps: 3 });
  await page.mouse.up();
  await page.getByRole("button", { name: "Help and storage" }).click();
  await page.keyboard.press("ControlOrMeta+d");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expectSelected(page, true);

  // A click on a photo of the spread leaves the Spreads panel, for ⌘A too.
  await page.locator(".spread-thumb").nth(1).click();
  await page.locator(".album-canvas.interactive .photo-frame").first().click();
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await page.keyboard.press("ControlOrMeta+a");
  await expect(frame(page)).toHaveCount(3);
  await expect(photos(page)).toHaveCount(2);
  await expect(spreads(page)).toHaveCount(0);
});
