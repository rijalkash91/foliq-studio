import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const thumbs = (page: Page) => page.locator(".spread-thumb");
const order = (page: Page) =>
  thumbs(page).evaluateAll((all) =>
    all.map((e) => (e as HTMLElement).dataset.id!),
  );
const choose = async (page: Page, name: string) => {
  await page.getByRole("button", { name: /^Workspace:/ }).click();
  await page
    .getByRole("menuitemradio", { name: new RegExp(name, "i") })
    .click();
};
/** A point in a spread of the panel, as a share of its size. */
const point = async (page: Page, n: number, x: number, y: number) => {
  const box = (await thumbs(page).nth(n).boundingBox())!;
  return [box.x + box.width * x, box.y + box.height * y] as const;
};
const undo = (page: Page) =>
  page.getByRole("button", { name: "Undo · ⌘Z", exact: true });

for (const workspace of ["Essentials", "Studio"])
  test(`spreads are dragged into another order in ${workspace}`, async ({
    page,
  }) => {
    await page.goto("/");
    await page.getByRole("heading", { name: "A day to remember" }).waitFor();
    if (workspace === "Studio") await choose(page, "Studio");
    const down = workspace === "Studio";
    const at = (n: number, share: number) =>
      down ? point(page, n, 0.5, share) : point(page, n, share, 0.4);
    const before = await order(page);
    const [a, b, c, ...rest] = before;
    await thumbs(page).nth(1).click();
    const line = page.locator(".insert-before,.insert-after");

    // The line shows the place, and the open spread stays open.
    await page.mouse.move(...(await at(0, 0.5)));
    await page.mouse.down();
    await page.mouse.move(...(await at(1, 0.3)), { steps: 4 });
    await expect(line).toHaveCount(0);
    await page.mouse.move(...(await at(1, 0.8)), { steps: 4 });
    await expect(line).toHaveCount(1);
    await expect(page.locator(".drag-ghost .album-canvas")).toBeVisible();
    await page.mouse.up();
    expect(await order(page)).toEqual([b, a, c, ...rest]);
    await expect(line).toHaveCount(0);
    await expect(page.locator(".drag-ghost")).toHaveCount(0);
    await expect(thumbs(page).nth(0)).toHaveAttribute("aria-current", "true");

    // One step to undo.
    await undo(page).click();
    expect(await order(page)).toEqual(before);

    // Escape, and a release outside the panel, change nothing.
    for (const cancel of [true, false]) {
      await page.mouse.move(...(await at(0, 0.5)));
      await page.mouse.down();
      await page.mouse.move(...(await at(1, 0.8)), { steps: 4 });
      if (cancel) await page.keyboard.press("Escape");
      else {
        const paper = (await page.getByTestId("active-paper").boundingBox())!;
        await page.mouse.move(paper.x + 200, paper.y + 100, { steps: 4 });
        await expect(line).toHaveCount(0);
      }
      await page.mouse.up();
      expect(await order(page)).toEqual(before);
    }

    // The chosen spreads go together, wherever one of them is held.
    await thumbs(page).nth(0).click();
    await thumbs(page)
      .nth(1)
      .click({ modifiers: ["Shift"] });
    await page.mouse.move(...(await at(1, 0.5)));
    await page.mouse.down();
    await page.mouse.move(...(await at(2, 0.8)), { steps: 4 });
    await expect(page.locator(".drag-ghost b").last()).toHaveText("2");
    await page.mouse.up();
    expect(await order(page)).toEqual([c, a, b, ...rest]);
    await expect(page.locator(".spread-thumb.chosen")).toHaveCount(2);
  });

test("the open spread moves with Alt, Shift and the arrow keys", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("heading", { name: "A day to remember" }).waitFor();
  const before = await order(page);
  const [a, b, ...rest] = before;
  await thumbs(page).nth(0).click();
  await page.keyboard.press("Alt+Shift+ArrowLeft");
  expect(await order(page)).toEqual(before);
  await page.keyboard.press("Alt+Shift+ArrowRight");
  expect(await order(page)).toEqual([b, a, ...rest]);
  await expect(thumbs(page).nth(1)).toHaveAttribute("aria-current", "true");
  await page.keyboard.press("Alt+Shift+ArrowLeft");
  expect(await order(page)).toEqual(before);
});

for (const workspace of ["Essentials", "Studio"])
  test(`a spread is added between two others in ${workspace}`, async ({
    page,
  }) => {
    await page.goto("/");
    await page.getByRole("heading", { name: "A day to remember" }).waitFor();
    if (workspace === "Studio") await choose(page, "Studio");
    const before = await order(page);
    const [a, b, ...rest] = before;
    const first = (await thumbs(page).nth(0).boundingBox())!;
    const second = (await thumbs(page).nth(1).boundingBox())!;
    // The buttons take no room: the gap is as wide as before.
    const down = workspace === "Studio";
    const gap = down
      ? second.y - first.y - first.height
      : second.x - first.x - first.width;
    expect(Math.round(gap)).toBe(down ? 15 : 10);

    const plus = page.locator(".spread-gap button");
    await expect(plus).toHaveCount(before.length - 1);
    // It is seen only in the gap.
    await page.mouse.move(first.x + first.width / 2, first.y + 30);
    await expect(plus.first()).toHaveCSS("opacity", "0");
    if (down)
      await page.mouse.move(first.x + first.width / 2, second.y - gap / 2);
    else await page.mouse.move(second.x - gap / 2, first.y + 30);
    await expect(plus.first()).toHaveCSS("opacity", "1");
    await expect(plus.nth(1)).toHaveCSS("opacity", "0");
    await page.mouse.down();
    await page.mouse.up();

    const after = await order(page);
    expect(after).toHaveLength(before.length + 1);
    expect([after[0], ...after.slice(2)]).toEqual([a, b, ...rest]);
    await expect(thumbs(page).nth(1)).toHaveAttribute("aria-current", "true");
    await expect(thumbs(page).nth(1).locator(".photo-frame")).toHaveCount(0);
    await undo(page).click();
    expect(await order(page)).toEqual(before);

    // Not one more Tab for each gap, and nothing to add in Preview.
    await expect(plus.first()).toHaveAttribute("tabindex", "-1");
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    await expect(plus).toHaveCount(0);
  });
