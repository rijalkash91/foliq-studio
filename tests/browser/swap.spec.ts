import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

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
const canvas = ".album-canvas.interactive";
const choose = async (page: Page, name: string) => {
  await page.getByRole("button", { name: /^Workspace:/ }).click();
  await page
    .getByRole("menuitemradio", { name: new RegExp(name, "i") })
    .click();
};
/** Opens the first spread that has several photos and returns its number. */
const open = async (page: Page) => {
  const { spreads } = await stored(page);
  const n = spreads.findIndex((s: any) => s.frames.length > 1);
  expect(n).toBeGreaterThanOrEqual(0);
  await page.locator(".spread-thumb").nth(n).click();
  return n;
};
const centre = async (page: Page, selector: string) => {
  const box = (await page.locator(selector).boundingBox())!;
  return [box.x + box.width / 2, box.y + box.height / 2] as const;
};
const frame = (id: string) => `${canvas} .photo-frame[data-id="${id}"]`;
const take = async (page: Page, id: string) => {
  await page.locator(frame(id)).hover();
  const grip = page.locator(`${frame(id)} .photo-grip`);
  await expect(grip).toHaveCSS("opacity", "1");
  await page.mouse.move(...(await centre(page, `${frame(id)} .photo-grip`)));
  await page.mouse.down();
};

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByRole("heading", { name: "A day to remember" }).waitFor();
  await saved(page);
});

for (const name of ["Essentials", "Studio", "Focus"])
  test(`${name}: the grip swaps two photos, as one step`, async ({ page }) => {
    const n = await open(page);
    await choose(page, name);
    await saved(page);
    const before = await stored(page);
    const [a, b] = before.spreads[n].frames;
    await take(page, a.id);
    await page.mouse.move(...(await centre(page, frame(b.id))), { steps: 5 });
    await expect(page.locator(".drag-ghost")).toBeVisible();
    await expect(page.locator(".drop-target")).toHaveAttribute("data-id", b.id);
    await page.mouse.up();
    await expect(page.locator(".toast")).toContainText("Photos swapped");
    await expect(page.locator(".drag-ghost, .drop-target")).toHaveCount(0);
    await saved(page);
    const after = await stored(page);
    expect(after.revision).toBe(before.revision + 1);
    expect(after.assets).toEqual(before.assets);
    expect(after.spreads[n].frames.map((f: any) => f.id)).toEqual(
      [b, a, ...before.spreads[n].frames.slice(2)].map((f) => f.id),
    );
    after.spreads[n].frames.forEach((f: any, i: number) => {
      const { x, y, width, height } = before.spreads[n].frames[i];
      expect([f.x, f.y, f.width, f.height]).toEqual([x, y, width, height]);
    });

    await page.keyboard.press("ControlOrMeta+z");
    await saved(page);
    expect((await stored(page)).spreads).toEqual(before.spreads);
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await saved(page);
    expect((await stored(page)).spreads).toEqual(after.spreads);
    await page.reload();
    await saved(page);
    expect((await stored(page)).spreads).toEqual(after.spreads);
  });

test("a cancelled drag, another place and a locked spread change nothing", async ({
  page,
}) => {
  const n = await open(page);
  const before = await stored(page);
  const [a, b] = before.spreads[n].frames;
  const target = await centre(page, frame(b.id));

  await take(page, a.id);
  await page.mouse.move(...target, { steps: 4 });
  await page.keyboard.press("Escape");
  await expect(page.locator(".drag-ghost, .drop-target")).toHaveCount(0);
  await page.mouse.up();

  // Back on its own frame.
  await take(page, a.id);
  await page.mouse.move(...target, { steps: 4 });
  await page.mouse.move(...(await centre(page, frame(a.id))), { steps: 4 });
  await expect(page.locator(".drop-target")).toHaveCount(0);
  await page.mouse.up();
  await expect(page.locator(".toast")).toHaveCount(0);

  // Another spread is no target here, and Foliq says what is.
  await take(page, a.id);
  await page.mouse.move(...(await centre(page, ".spread-thumb >> nth=0")), {
    steps: 4,
  });
  await expect(page.locator(".drop-target")).toHaveCount(0);
  await page.mouse.up();
  await expect(page.locator(".toast")).toContainText("on another photo");

  // None of these selected a photo; a click on the grip does.
  await expect(page.locator(`${canvas} .selected`)).toHaveCount(0);
  await take(page, a.id);
  await page.mouse.up();
  await expect(page.locator(frame(a.id))).toHaveClass(/selected/);
  await saved(page);
  expect((await stored(page)).revision).toBe(before.revision);

  await page.keyboard.press("Escape");
  await choose(page, "Studio");
  await page.getByRole("button", { name: "Lock spread", exact: true }).click();
  await expect(page.locator(canvas)).toHaveCount(0);
  await expect(page.locator(".photo-grip")).toHaveCount(0);
});

test("dragging the photo itself still moves only its crop", async ({
  page,
}) => {
  const n = await open(page);
  const before = await stored(page);
  const [a, b] = before.spreads[n].frames;
  await page.mouse.move(...(await centre(page, frame(a.id))));
  await page.mouse.down();
  await page.mouse.move(...(await centre(page, frame(b.id))), { steps: 5 });
  await expect(page.locator(".drag-ghost")).toHaveCount(0);
  await page.mouse.up();
  await saved(page);
  const after = await stored(page);
  expect(after.spreads[n].frames.map((f: any) => f.id)).toEqual(
    before.spreads[n].frames.map((f: any) => f.id),
  );
  expect(after.spreads[n].frames.slice(1)).toEqual(
    before.spreads[n].frames.slice(1),
  );
});

test("a drop reaches the frame under the Photo settings panel", async ({
  page,
}) => {
  const n = await open(page);
  await choose(page, "Essentials");
  const { frames } = (await stored(page)).spreads[n];
  const right = [...frames].sort(
    (a: any, b: any) => b.x + b.width - a.x - a.width,
  )[0];
  const other = frames.find((f: any) => f.id !== right.id);
  await page.locator(frame(other.id)).click();
  await expect(page.locator(".inspector.contextual")).toBeVisible();
  const box = (await page.locator(frame(right.id)).boundingBox())!;
  await take(page, other.id);
  await page.mouse.move(box.x + box.width - 8, box.y + box.height / 2, {
    steps: 5,
  });
  await page.mouse.up();
  await expect(page.locator(".toast")).toContainText("Photos swapped");
  // The selection stays with the photo that moved.
  await expect(page.locator(frame(other.id))).toHaveClass(/selected/);
});

test("Option and an arrow key swap the selected photo, and nothing else", async ({
  page,
}) => {
  const n = await open(page);
  const before = await stored(page);
  const [a] = [...before.spreads[n].frames].sort(
    (x: any, y: any) => x.x - y.x || x.y - y.y,
  );
  // Without a selected photo they only say what to do, also from the library.
  for (const key of ["Alt+ArrowRight", "Alt+ArrowDown"])
    await page.keyboard.press(key);
  await expect(page.locator(".toast")).toContainText("Click a photo on the");
  await page.locator(".asset-tile").first().click();
  await page.keyboard.press("Alt+ArrowRight");
  await expect(page.locator(".toast")).toContainText("Click a photo on the");
  await page.locator(frame(a.id)).click({ position: { x: 60, y: 60 } });
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(page.locator(".toast")).toContainText("no photo on that side");
  await saved(page);
  expect((await stored(page)).revision).toBe(before.revision);
  await page.keyboard.press("Alt+ArrowRight");
  await expect(page.locator(".toast")).toContainText("Photos swapped");
  await expect(page.locator(frame(a.id))).toHaveClass(/selected/);
  await saved(page);
  const once = await stored(page);
  expect(once.revision).toBe(before.revision + 1);
  const x = (p: any) => p.spreads[n].frames.find((f: any) => f.id === a.id).x;
  expect(x(once)).toBeGreaterThan(x(before));
  await expect(page.locator(".spread-thumb").nth(n)).toHaveAttribute(
    "aria-current",
    "true",
  );
  // The photo stays selected, so it can be moved back the same way.
  await page.keyboard.press("Alt+ArrowLeft");
  await saved(page);
  expect(x(await stored(page))).toBe(x(before));
});

test("the keys work after the search field, also when the grip is clicked", async ({
  page,
}) => {
  const n = await open(page);
  const before = await stored(page);
  const [a] = [...before.spreads[n].frames].sort(
    (x: any, y: any) => x.x - y.x || x.y - y.y,
  );
  await page.getByLabel("Search photos").click();
  await take(page, a.id);
  await page.mouse.up();
  await page.keyboard.press("Alt+ArrowRight");
  await expect(page.locator(".toast")).toContainText("Photos swapped");
  await expect(page.locator(frame(a.id))).toHaveClass(/selected/);
});
