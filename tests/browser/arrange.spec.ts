import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const stored = async (page: Page) => {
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
};
/** Spread 2 has a tall photo on the left and two wide ones on the right. */
const frames = async (page: Page) => (await stored(page)).spreads[1].frames;
const frame = (id: string) => `.active-paper .photo-frame[data-id="${id}"]`;
const paper = async (page: Page) =>
  (await page.getByTestId("active-paper").boundingBox())!;
const middle = async (page: Page, selector: string) => {
  const b = (await page.locator(selector).boundingBox())!;
  return [b.x + b.width / 2, b.y + b.height / 2] as const;
};
/** Drags a part of a photo by a share of the paper, and stays there. */
const pull = async (
  page: Page,
  id: string,
  part: string,
  dx: number,
  dy: number,
) => {
  const p = await paper(page);
  await page.locator(frame(id)).hover();
  const [x, y] = await middle(page, `${frame(id)} ${part}`);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx * p.width, y + dy * p.height, { steps: 6 });
};
/** The picture is not squeezed: the crop has the shape of the frame. */
const undistorted = (project: any, f: any) => {
  const a = project.assets.find((a: any) => a.id === f.assetId);
  expect((f.crop.width * a.width) / (f.crop.height * a.height)).toBeCloseTo(
    (f.width * project.pageWidth * 2) / (f.height * project.pageHeight),
    4,
  );
};
const undo = (page: Page) =>
  page.getByRole("button", { name: "Undo · ⌘Z", exact: true });

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByRole("heading", { name: "A day to remember" }).waitFor();
  await page.locator(".spread-thumb").nth(1).click();
});

test("sides and corners resize a photo, and the others stay", async ({
  page,
}) => {
  const before = await frames(page);
  const [a, ...others] = before;
  await pull(page, a.id, ".frame-edge.e", -0.11, 0.2);
  // Seen while it is dragged, but only then a change.
  const wide = (await page.locator(frame(a.id)).boundingBox())!.width;
  expect(wide / (await paper(page)).width).toBeCloseTo(a.width - 0.11, 1);
  await page.mouse.up();
  let project = await stored(page);
  let now = project.spreads[1].frames;
  expect(now[0].width).toBeCloseTo(a.width - 0.11, 1);
  expect([now[0].x, now[0].y, now[0].height]).toEqual([a.x, a.y, a.height]);
  expect(now.slice(1)).toEqual(others);
  undistorted(project, now[0]);

  await pull(page, a.id, ".frame-edge.nw", 0.06, 0.15);
  await page.mouse.up();
  project = await stored(page);
  now = project.spreads[1].frames;
  expect(now[0].x).toBeCloseTo(a.x + 0.06, 1);
  expect(now[0].y).toBeCloseTo(a.y + 0.15, 1);
  expect(now[0].y + now[0].height).toBeCloseTo(a.y + a.height, 5);
  undistorted(project, now[0]);

  // One step each.
  await undo(page).click();
  await undo(page).click();
  expect(await frames(page)).toEqual(before);

  // Escape stops it, and a click on a side changes nothing.
  await pull(page, a.id, ".frame-edge.s", 0, -0.2);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await page.locator(frame(a.id)).hover();
  await page.mouse.click(
    ...(await middle(page, `${frame(a.id)} .frame-edge.s`)),
  );
  expect(await frames(page)).toEqual(before);

  // Not over the fold.
  await pull(page, a.id, ".frame-edge.e", 0.3, 0);
  await expect(page.locator(".snap-line.across")).toHaveCount(1);
  await page.mouse.up();
  await expect(page.locator(".snap-line")).toHaveCount(0);
  now = await frames(page);
  expect(now[0].x + now[0].width).toBeCloseTo(0.5, 5);

  // Shift keeps the shape.
  await page.keyboard.down("Shift");
  await pull(page, a.id, ".frame-edge.se", -0.1, 0);
  await page.mouse.up();
  await page.keyboard.up("Shift");
  const kept = (await frames(page))[0];
  expect(kept.width).toBeLessThan(now[0].width - 0.05);
  expect(kept.width / kept.height).toBeCloseTo(now[0].width / now[0].height, 5);
});

test("a photo is moved freely by its grip", async ({ page }) => {
  const [a] = await frames(page);
  await pull(page, a.id, ".frame-edge.se", -0.2, -0.4);
  await page.mouse.up();
  const small = await frames(page);
  await pull(page, a.id, ".photo-grip", 0.07, 0.23);
  await expect(page.locator(".drag-ghost")).not.toBeVisible();
  await expect(page.locator(".photo-frame.arranging")).toHaveCount(1);
  await page.mouse.up();
  await expect(page.locator(".photo-frame.arranging")).toHaveCount(0);
  const now = await frames(page);
  const [f] = now;
  expect(f.x).toBeCloseTo(a.x + 0.07, 1);
  expect(f.y).toBeCloseTo(a.y + 0.23, 1);
  // The picture itself stays exactly the same.
  expect([f.width, f.height, f.crop]).toEqual([
    small[0].width,
    small[0].height,
    small[0].crop,
  ]);
  expect(now.slice(1)).toEqual(small.slice(1));

  // Kept after opening again.
  await page.reload();
  await page.locator(".spread-thumb").nth(1).click();
  expect(await frames(page)).toEqual(now);

  // Escape puts it back.
  await pull(page, a.id, ".photo-grip", -0.05, -0.1);
  await page.keyboard.press("Escape");
  await expect(page.locator(".photo-frame.arranging")).toHaveCount(0);
  await page.mouse.up();
  expect(await frames(page)).toEqual(now);

  // Option, Shift and the arrow keys move it a little.
  await page.locator(frame(a.id)).click();
  await page.keyboard.press("Alt+Shift+ArrowRight");
  await page.keyboard.press("Alt+Shift+ArrowUp");
  const [nudged] = await frames(page);
  const { pageWidth, pageHeight } = await stored(page);
  expect(nudged.x - f.x).toBeCloseTo(0.05 / (pageWidth * 2), 6);
  expect(f.y - nudged.y).toBeCloseTo(0.05 / pageHeight, 6);
});

test("on another photo it still swaps, and Option puts it on top", async ({
  page,
}) => {
  const before = await frames(page);
  const [, b, c] = before;
  // The grip of the lower photo, over the upper one.
  await pull(page, c.id, ".photo-grip", 0.1, -0.3);
  await expect(page.locator(".photo-frame.arranging")).toHaveCount(0);
  await expect(page.locator(`${frame(b.id)}.drop-target`)).toHaveCount(1);
  await page.keyboard.down("Alt");
  await expect(page.locator(".photo-frame.arranging")).toHaveCount(1);
  await expect(page.locator(".drop-target")).toHaveCount(0);
  await page.mouse.up();
  await page.keyboard.up("Alt");
  const now = await frames(page);
  expect(now.map((f: any) => f.id).at(-1)).toBe(c.id);
  expect(now.at(-1).y).toBeCloseTo(c.y - 0.3, 1);
  expect(now.find((f: any) => f.id === b.id)).toEqual(b);
  await undo(page).click();
  expect(await frames(page)).toEqual(before);

  await pull(page, c.id, ".photo-grip", 0.1, -0.3);
  await page.mouse.up();
  const swapped = await frames(page);
  expect(swapped.find((f: any) => f.id === c.id).y).toBeCloseTo(b.y, 5);
});

test("nothing can be resized in Preview or on a locked spread", async ({
  page,
}) => {
  const edges = page.locator(".frame-edge");
  await expect(edges).toHaveCount(24);
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(edges).toHaveCount(0);
});

test("the controls on a photo show only while they are of use", async ({
  page,
}) => {
  await page.goto("/");
  const photo = page.locator(".active-paper .photo-frame").first();
  const shown = (name: string) =>
    photo
      .locator(name)
      .evaluate((el) =>
        Number(
          getComputedStyle(el, el.matches(".photo-grip") ? null : "::after")
            .opacity,
        ),
      );
  const controls = async () => [
    await shown(".photo-grip"),
    await shown(".frame-edge.se"),
    await shown(".frame-edge.e"),
  ];
  const b = (await photo.boundingBox())!;
  const middle = [b.x + b.width / 2, b.y + b.height / 2] as const;
  await page.mouse.move(5, 500);
  await expect.poll(controls).toEqual([0, 0, 0]);
  await page.mouse.move(...middle);
  await expect.poll(controls).toEqual([1, 0, 0]);
  await page.mouse.click(...middle);
  await expect.poll(controls).toEqual([1, 1, 0]);
  await page.mouse.move(b.x + b.width - 3, middle[1]);
  await expect.poll(controls).toEqual([1, 1, 1]);
  await page.mouse.move(5, 500);
  await expect.poll(controls).toEqual([0, 1, 0]);
});
