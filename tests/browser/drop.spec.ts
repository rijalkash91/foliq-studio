import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

test("files dropped on the page are imported, not opened", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("heading", { name: "A day to remember" }).waitFor();
  const data = readFileSync("public/demo/together.jpg").toString("base64");
  const files = await page.evaluateHandle(async (data) => {
    const blob = await (await fetch(`data:image/jpeg;base64,${data}`)).blob();
    const transfer = new DataTransfer();
    for (const name of ["one.jpg", "two.jpg"])
      transfer.items.add(new File([blob], name, { type: "image/jpeg" }));
    return transfer;
  }, data);
  const before = await page.locator(".asset-tile").count();
  await page.dispatchEvent(".canvas-stage", "dragover", {
    dataTransfer: files,
  });
  await expect(page.locator(".files-over")).toBeVisible();
  await page.dispatchEvent(".canvas-stage", "drop", { dataTransfer: files });
  await expect(page.locator(".toast")).toContainText("2 photos imported");
  await expect(page.locator(".files-over")).toHaveCount(0);
  await expect(page.locator(".asset-tile")).toHaveCount(before + 2);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator(".asset-tile")).toHaveCount(before);
});

test("a storyboard card is dragged with the pointer, and still opens", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("heading", { name: "A day to remember" }).waitFor();
  await page
    .getByRole("button", { name: "Storyboard", exact: true })
    .first()
    .click();
  const cards = page.locator(".story-card");
  const ids = () =>
    cards.evaluateAll((all) => all.map((c) => (c as HTMLElement).dataset.id));
  const before = await ids();
  await cards.nth(2).locator(".story-preview").hover();
  await page.mouse.down();
  await cards.nth(0).hover({ position: { x: 20, y: 40 } });
  await expect(cards.nth(0)).toHaveClass(/insert-before/);
  await cards.nth(0).hover({ position: { x: 300, y: 40 } });
  await expect(cards.nth(0)).toHaveClass(/insert-after/);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  expect(await ids()).toEqual(before);

  await cards
    .nth(2)
    .locator(".story-preview")
    .dragTo(cards.nth(0), {
      targetPosition: { x: 20, y: 40 },
    });
  const [a, b, c, ...rest] = before;
  expect(await ids()).toEqual([c, a, b, ...rest]);
  // Chosen cards go together, also behind the last one.
  await cards.nth(0).locator(".story-preview").click();
  await cards.nth(1).click({ modifiers: ["Shift"] });
  const last = (await cards.last().boundingBox())!;
  await cards.nth(1).locator(".story-preview").hover();
  await page.mouse.down();
  await page.mouse.move(last.x + last.width - 20, last.y + 50, { steps: 5 });
  await expect(page.locator(".drag-ghost b")).toHaveText("2");
  await page.mouse.up();
  expect(await ids()).toEqual([b, ...rest, c, a]);
  await expect(page.locator(".story-card.chosen")).toHaveCount(2);
  // On its own place nothing changes, and Undo takes one step back.
  await page.keyboard.press("ControlOrMeta+z");
  expect(await ids()).toEqual([c, a, b, ...rest]);
  // The drag itself opened nothing; a double click does.
  await expect(page.locator(".storyboard-grid")).toBeVisible();
  await cards.nth(1).locator(".story-preview").dblclick();
  await expect(page.locator(".canvas-stage")).toBeVisible();
});
