import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

/** The project in the browser's recovery copy, once it is saved. */
async function project(page: Page) {
  await page.waitForTimeout(700);
  await expect(page.locator(".save-status")).toHaveText("All changes saved");
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const r = indexedDB.open("foliq-studio-alpha", 1);
      r.onsuccess = () => resolve(r.result);
    });
    const { project } = await new Promise<any>((resolve) => {
      const r = db
        .transaction("documents")
        .objectStore("documents")
        .get("active");
      r.onsuccess = () => resolve(r.result);
    });
    db.close();
    return project;
  });
}
const last = async (page: Page) => (await project(page)).spreads.at(-1);
/** How much is cropped, with portrait photos in landscape frames counted. */
async function misfit(page: Page) {
  const p = await project(page);
  return p.spreads.at(-1).frames.reduce((sum: number, f: any) => {
    const a = p.assets.find((a: any) => a.id === f.assetId);
    const photo = a.width / a.height,
      frame = (f.width * p.pageWidth * 2) / (f.height * p.pageHeight);
    const turned = (photo < 0.9 && frame > 1.1) || (photo > 1.1 && frame < 0.9);
    return (
      sum + 1 - Math.min(photo / frame, frame / photo) + (turned ? 0.5 : 0)
    );
  }, 0);
}
/** The photos in reading order. */
const order = (spread: any) =>
  [...spread.frames]
    .sort(
      (a, b) =>
        Number(a.x >= 0.5) - Number(b.x >= 0.5) ||
        (Math.abs(a.y - b.y) > 0.02 ? a.y - b.y : a.x - b.x),
    )
    .map((f) => f.assetId);
const layouts = (page: Page) =>
  page.getByRole("button", { name: "All layouts", exact: true }).click();
const choices = (page: Page) => page.locator(".layout-choice");
const next = (page: Page) =>
  page.getByRole("button", { name: "Next layout · ↓" });
const undo = (page: Page) => page.getByRole("button", { name: "Undo · ⌘Z" });

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByRole("heading", { name: "A day to remember" }).waitFor();
  // Landscape, portrait, landscape and portrait photos.
  const { assets } = await project(page);
  const wide = assets.filter((a: any) => a.width > a.height);
  const tall = assets.filter((a: any) => a.width < a.height);
  for (const a of [wide[0], tall[0], wide[1], tall[1]])
    await page
      .locator(".asset-tile", { hasText: a.filename })
      .click({ modifiers: ["ControlOrMeta"] });
  await page.getByRole("button", { name: "New spread" }).click();
});

test("the best match comes first, looks as it is applied, and is one undo step", async ({
  page,
}) => {
  const before = await last(page);
  const misfitBefore = await misfit(page);
  await layouts(page);
  const first = choices(page).first();
  await expect(first).toContainText("Best match");
  await expect(page.locator(".layout-choice em")).toHaveCount(1);
  const shown = await first
    .locator(".photo-frame")
    .evaluateAll((frames) =>
      frames.map((f) => [
        (f as HTMLElement).style.cssText,
        f.querySelector("img")!.style.cssText,
      ]),
    );
  await first.click();
  expect(await misfit(page)).toBeLessThan(misfitBefore);
  expect(
    await page
      .locator('[data-testid="active-paper"] .photo-frame')
      .evaluateAll((frames) =>
        frames.map((f) => [
          (f as HTMLElement).style.cssText,
          f.querySelector("img")!.style.cssText,
        ]),
      ),
  ).toEqual(shown);
  await layouts(page);
  await expect(first).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await undo(page).click();
  expect((await last(page)).frames).toEqual(before.frames);
});

test("stepping through all layouts keeps the list stable and comes back exactly", async ({
  page,
}) => {
  await layouts(page);
  const count = await choices(page).count();
  const names = await choices(page).allTextContents();
  await choices(page).first().click();
  const best = await last(page);
  const position = page.locator(".layout-stepper > span");
  for (let i = 0; i < count; i++) {
    await expect(position).toHaveText(`${i + 1} / ${count}`);
    await next(page).click();
  }
  await expect(position).toHaveText(`1 / ${count}`);
  expect((await last(page)).frames).toEqual(best.frames);
  await undo(page).click();
  await expect(position).toHaveText(`${count} / ${count}`);
  await layouts(page);
  expect(
    (await choices(page).allTextContents()).map((t) => t.replace("✓", "")),
  ).toEqual(names);
});

test("Keep order never exchanges photos, is remembered, and follows a sort", async ({
  page,
}) => {
  const before = order(await last(page));
  const button = (name: string) =>
    page.getByRole("dialog").getByRole("button", { name, exact: true });
  await layouts(page);
  await expect(button("Best fit")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("dialog")).toContainText("may change places");
  await button("Keep order").click();
  await expect(page.getByRole("dialog")).toContainText("order stays the same");
  await choices(page).first().click();
  for (let i = 0; i < 5; i++) {
    expect(order(await last(page))).toEqual(before);
    await next(page).click();
  }
  await page.reload();
  await page.locator(".spread-thumb").last().click();
  await layouts(page);
  await expect(button("Keep order")).toHaveAttribute("aria-pressed", "true");
  // Choosing a mode alone changes nothing on the spread.
  const spread = await last(page);
  await button("Best fit").click();
  expect(await last(page)).toEqual(spread);
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Sort photos" }).click();
  await page.getByRole("menuitem", { name: /File name Z to A/ }).click();
  await expect(page.locator(".toast")).toContainText(
    "Other layouts now keep this order.",
  );
  const sorted = order(await last(page));
  await next(page).click();
  expect(order(await last(page))).toEqual(sorted);
  await layouts(page);
  await expect(button("Keep order")).toHaveAttribute("aria-pressed", "true");
});

test("Auto design uses the best match and follows Best fit or Keep order", async ({
  page,
}) => {
  const before = await project(page);
  const design = async () => {
    await page.locator(".asset-tile").first().click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.getByRole("button", { name: "Auto design" }).click();
    await expect(page.locator(".toast")).toContainText("photos placed");
    const { spreads } = await project(page);
    return spreads.filter(
      (s: any) =>
        JSON.stringify(s) !==
        JSON.stringify(before.spreads.find((old: any) => old.id === s.id)),
    );
  };
  const designed = await design();
  expect(designed.length).toBeGreaterThan(1);

  // The design is the first choice, and stepping through all comes back to it.
  await layouts(page);
  await expect(choices(page).first()).toContainText("Best match");
  await expect(choices(page).first()).toHaveAttribute("aria-pressed", "true");
  const count = await choices(page).count();
  await page.keyboard.press("Escape");
  for (let i = 0; i < count; i++) await next(page).click();
  const after = (await project(page)).spreads;
  expect(after.find((s: any) => s.id === designed[0].id)).toEqual(designed[0]);
  for (let i = 0; i <= count; i++) await undo(page).click();
  expect((await project(page)).spreads).toEqual(before.spreads);

  // Keep order: the photos of all designed spreads follow the album.
  await layouts(page);
  await page.getByRole("button", { name: "Keep order", exact: true }).click();
  await page.keyboard.press("Escape");
  const kept = await design();
  expect(kept.flatMap(order)).toEqual(before.assets.map((a: any) => a.id));
});
