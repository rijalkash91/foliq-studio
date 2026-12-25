import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const canvas = ".album-canvas.interactive";
const frame = (id: string) => `${canvas} .photo-frame[data-id="${id}"]`;
const saved = async (page: Page) => {
  await page.waitForTimeout(700);
  await expect(page.locator(".save-status")).toHaveText("All changes saved");
};
const stored = (page: Page) =>
  page.evaluate(async () => {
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
const choose = async (page: Page, name: string) => {
  await page.getByRole("button", { name: /^Workspace:/ }).click();
  await page
    .getByRole("menuitemradio", { name: new RegExp(name, "i") })
    .click();
};
const at = (page: Page, n: number) =>
  expect(page.locator(".spread-navigation strong")).toContainText(
    `Spread ${String(n + 1).padStart(2, "0")} /`,
  );
const take = async (page: Page, id: string) => {
  const box = (await page.locator(frame(id)).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
};
/** Just beside the paper, or at its end when it fills the canvas. */
const beside = async (page: Page, side: 1 | -1) => {
  const paper = (await page.getByTestId("active-paper").boundingBox())!;
  const stage = (await page.locator(".canvas-stage").boundingBox())!;
  const x =
    side < 0
      ? Math.max(paper.x - 12, stage.x + 12)
      : Math.min(paper.x + paper.width + 12, stage.x + stage.width - 12);
  await page.mouse.move(x, paper.y + paper.height / 2, { steps: 5 });
};
/** Two neighbouring spreads with photos, the first of them open. */
const open = async (page: Page) => {
  const project = await stored(page);
  const n = project.spreads.findIndex(
    (s: any, i: number) =>
      s.frames.length > 1 && project.spreads[i + 1]?.frames.length,
  );
  expect(n).toBeGreaterThanOrEqual(0);
  await page.locator(".spread-thumb").nth(n).click();
  await at(page, n);
  return n;
};
const ids = (project: any, n: number) =>
  project.spreads[n].frames.map((f: any) => f.id);

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByRole("heading", { name: "A day to remember" }).waitFor();
  await saved(page);
});

for (const name of ["Essentials", "Studio", "Focus"])
  test(`${name}: held beside the spread, a photo goes to the next one and swaps there`, async ({
    page,
  }) => {
    const n = await open(page);
    await choose(page, name);
    await saved(page);
    const before = await stored(page);
    const [a] = before.spreads[n].frames,
      [b] = before.spreads[n + 1].frames;
    await take(page, a.id);
    await beside(page, 1);
    await at(page, n + 1);
    await expect(page.locator(".drag-ghost")).toBeVisible();
    const box = (await page.locator(frame(b.id)).boundingBox())!;
    await page.keyboard.down("Control");
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, {
      steps: 5,
    });
    await expect(page.locator(".drop-target")).toHaveAttribute("data-id", b.id);
    await page.mouse.up();
    await page.keyboard.up("Control");
    await expect(page.locator(".toast")).toContainText(
      `swapped with spread ${String(n + 1).padStart(2, "0")}`,
    );
    await at(page, n + 1);
    await saved(page);
    const after = await stored(page);
    expect(after.revision).toBe(before.revision + 1);
    expect(ids(after, n)).toEqual([b.id, ...ids(before, n).slice(1)]);
    expect(ids(after, n + 1)).toEqual([a.id, ...ids(before, n + 1).slice(1)]);
    await page.keyboard.press("ControlOrMeta+z");
    await saved(page);
    expect((await stored(page)).spreads).toEqual(before.spreads);
  });

test("beside the photos of the other spread it is added there", async ({
  page,
}) => {
  const n = await open(page);
  // An empty spread is all free room.
  await page.getByRole("button", { name: "Add spread" }).click();
  await saved(page);
  const before = await stored(page);
  const last = before.spreads.length - 1;
  expect(ids(before, last)).toEqual([]);
  let from = last - 1;
  while (!before.spreads[from].frames.length) from--;
  await page.locator(".spread-thumb").nth(from).click();
  const [a] = before.spreads[from].frames;
  await take(page, a.id);
  await beside(page, 1);
  // Held there, it goes on through the spreads.
  await at(page, last);
  const paper = (await page.getByTestId("active-paper").boundingBox())!;
  await page.mouse.move(paper.x + paper.width / 3, paper.y + paper.height / 2, {
    steps: 5,
  });
  await expect(page.locator(`${canvas}.drop-target`)).toHaveCount(1);
  await page.mouse.up();
  await expect(page.locator(".toast")).toContainText(
    `moved to spread ${String(last + 1).padStart(2, "0")}`,
  );
  await at(page, last);
  await saved(page);
  const after = await stored(page);
  expect(after.revision).toBe(before.revision + 1);
  expect(ids(after, last)).toEqual([a.id]);
  expect(ids(after, from)).not.toContain(a.id);
  expect(n).toBeLessThan(last);
});

test("without a drop the first spread opens again and nothing changes", async ({
  page,
}) => {
  const n = await open(page);
  const before = await stored(page);
  const [a] = before.spreads[n].frames;

  await take(page, a.id);
  await beside(page, 1);
  await at(page, n + 1);
  await page.keyboard.press("Escape");
  await at(page, n);
  await expect(page.locator(".drag-ghost")).toHaveCount(0);
  await page.mouse.up();

  // Let go beside the spread.
  await take(page, a.id);
  await beside(page, 1);
  await at(page, n + 1);
  await page.mouse.up();
  await at(page, n);

  // Passing by, on the way to somewhere else, turns nothing.
  await take(page, a.id);
  await beside(page, 1);
  await page.mouse.move(700, 20, { steps: 3 });
  await page.waitForTimeout(700);
  await at(page, n);
  await page.keyboard.press("Escape");
  await page.mouse.up();

  await saved(page);
  expect((await stored(page)).revision).toBe(before.revision);
});

test("there and back again, and a locked spread takes nothing", async ({
  page,
}) => {
  const n = await open(page);
  await page
    .locator(".spread-thumb")
    .nth(n + 1)
    .click();
  await choose(page, "Studio");
  await page.getByRole("button", { name: "Lock spread", exact: true }).click();
  await page.locator(".spread-thumb").nth(n).click();
  await saved(page);
  const before = await stored(page);
  const [a, b] = before.spreads[n].frames;
  const paper = (await page.getByTestId("active-paper").boundingBox())!;
  const middle = [paper.x + paper.width / 4, paper.y + paper.height / 2];

  await take(page, a.id);
  await beside(page, 1);
  await at(page, n + 1);
  await page.mouse.move(middle[0], middle[1], { steps: 4 });
  await expect(page.locator(".drop-target")).toHaveCount(0);
  await page.mouse.up();
  await expect(page.locator(".toast")).toContainText("is locked");
  await at(page, n);

  await take(page, a.id);
  await beside(page, 1);
  await at(page, n + 1);
  await beside(page, -1);
  await at(page, n);
  const box = (await page.locator(frame(b.id)).boundingBox())!;
  await page.keyboard.down("Control");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, {
    steps: 5,
  });
  await page.mouse.up();
  await page.keyboard.up("Control");
  await saved(page);
  const after = await stored(page);
  expect(after.revision).toBe(before.revision + 1);
  expect(ids(after, n).slice(0, 2)).toEqual([b.id, a.id]);
});

test("let go while the next spread still slides in, the photo goes nowhere", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const n = await open(page);
  await page.waitForTimeout(400);
  const before = await stored(page);
  const [a] = before.spreads[n].frames;
  // Holds the movement where it starts, so that the paper is below the pointer.
  await page.evaluate(() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      const made = animate.apply(this, args);
      made.pause();
      made.currentTime = 100;
      return made;
    };
  });
  await take(page, a.id);
  await beside(page, 1);
  await at(page, n + 1);
  await expect(page.locator(".drop-target")).toHaveCount(0);
  await page.mouse.up();
  await at(page, n);
  await saved(page);
  expect((await stored(page)).revision).toBe(before.revision);
});

test("selected photos move to another spread together, as one step", async ({
  page,
}) => {
  await page.locator(".spread-thumb").nth(1).click();
  const before = await stored(page);
  const [a, b, c] = ids(before, 1);
  const together = async () => {
    await page.locator(frame(a)).click();
    await page.locator(frame(b)).click({ modifiers: ["ControlOrMeta"] });
    await take(page, a);
  };
  // On a picture in the panel.
  await together();
  await page.locator(".spread-thumb").nth(3).hover();
  await expect(page.locator(".drag-ghost b")).toHaveText("2");
  await page.mouse.up();
  await expect(page.locator(".toast")).toContainText(
    "2 photos moved to spread 04.",
  );
  await saved(page);
  let after = await stored(page);
  expect(after.revision).toBe(before.revision + 1);
  expect(ids(after, 1)).toEqual([c]);
  expect(ids(after, 3).slice().sort()).toEqual(
    [...ids(before, 3), a, b].sort(),
  );
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator(`${canvas} .photo-frame`)).toHaveCount(3);

  // Held beside the spread, and let go over a photo of the next one: they swap
  // with none.
  await together();
  await beside(page, 1);
  await at(page, 2);
  const paper = (await page.getByTestId("active-paper").boundingBox())!;
  await page.mouse.move(paper.x + paper.width / 4, paper.y + paper.height / 2, {
    steps: 4,
  });
  await expect(page.locator(`${canvas}.drop-target`)).toHaveCount(1);
  await page.mouse.up();
  await at(page, 2);
  await saved(page);
  after = await stored(page);
  expect(ids(after, 2)).toHaveLength(ids(before, 2).length + 2);
  await page.keyboard.press("ControlOrMeta+z");
  await page.locator(".spread-thumb").nth(1).click();

  // Escape on the way opens the first spread, where they are still selected.
  await together();
  await beside(page, 1);
  await at(page, 2);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await at(page, 1);
  await expect(page.locator(`${canvas} .photo-frame.selected`)).toHaveCount(2);

  // Seven photos leave room for one: nothing moves.
  await page.locator(".spread-thumb").nth(3).click();
  await page.locator(".asset-tile").nth(0).click();
  await page
    .locator(".asset-tile")
    .nth(4)
    .click({ modifiers: ["Shift"] });
  await page.getByRole("button", { name: "Add to spread" }).click();
  await expect(page.locator(`${canvas} .photo-frame`)).toHaveCount(7);
  await page.locator(".spread-thumb").nth(1).click();
  await saved(page);
  const tight = await stored(page);
  await together();
  await page.locator(".spread-thumb").nth(3).hover();
  await page.mouse.up();
  await expect(page.locator(".toast")).toContainText(
    "Spread 04 has room for 1 more photo, not for 2. Nothing was moved.",
  );
  await page.waitForTimeout(900);
  expect((await stored(page)).revision).toBe(tight.revision);
});
