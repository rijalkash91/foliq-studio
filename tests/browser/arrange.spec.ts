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
/** A double click starts free transform; it stays until the next selection. */
const transform = async (page: Page, id: string) => {
  const box = page.locator(`.transform-box[data-id="${id}"]`);
  if (!(await box.count()))
    await page.mouse.dblclick(...(await middle(page, frame(id))));
  await expect(box).toHaveCount(1);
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
  await transform(page, id);
  const [x, y] = await middle(page, `.transform-box ${part}`);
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
  await page.mouse.click(
    ...(await middle(page, ".transform-box .frame-edge.s")),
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

test("after a double click a photo is moved freely", async ({ page }) => {
  const [a] = await frames(page);
  await pull(page, a.id, ".frame-edge.se", -0.2, -0.4);
  await page.mouse.up();
  const small = await frames(page);
  await pull(page, a.id, "", 0.07, 0.23);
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
  await pull(page, a.id, "", -0.05, -0.1);
  await page.keyboard.press("Escape");
  await expect(page.locator(".photo-frame.arranging")).toHaveCount(0);
  await page.mouse.up();
  expect(await frames(page)).toEqual(now);

  // Option, Shift and the arrow keys move it a little.
  await page.mouse.click(...(await middle(page, frame(a.id))));
  await page.keyboard.press("Alt+Shift+ArrowRight");
  await page.keyboard.press("Alt+Shift+ArrowUp");
  const [nudged] = await frames(page);
  const { pageWidth, pageHeight } = await stored(page);
  expect(nudged.x - f.x).toBeCloseTo(0.05 / (pageWidth * 2), 6);
  expect(f.y - nudged.y).toBeCloseTo(0.05 / pageHeight, 6);
});

test("in free transform a photo goes over another one, otherwise they swap", async ({
  page,
}) => {
  const before = await frames(page);
  const [, b, c] = before;
  await pull(page, c.id, "", 0.1, -0.3);
  await expect(page.locator(".photo-frame.arranging")).toHaveCount(1);
  await expect(page.locator(".drop-target, .drag-ghost")).toHaveCount(0);
  await page.mouse.up();
  const now = await frames(page);
  expect(now.map((f: any) => f.id).at(-1)).toBe(c.id);
  expect(now.at(-1).y).toBeCloseTo(c.y - 0.3, 1);
  expect(now.find((f: any) => f.id === b.id)).toEqual(b);
  await undo(page).click();
  expect(await frames(page)).toEqual(before);

  // Escape ends it but keeps the photo selected; then a drag swaps again.
  await page.keyboard.press("Escape");
  await expect(page.locator(frame(c.id))).toHaveClass(/selected/);
  await expect(page.locator(".transform-box")).toHaveCount(0);
  await page.mouse.move(...(await middle(page, frame(c.id))));
  await page.mouse.down();
  await page.mouse.move(...(await middle(page, frame(b.id))), { steps: 5 });
  await expect(page.locator(`${frame(b.id)}.drop-target`)).toHaveCount(1);
  await page.mouse.up();
  const swapped = await frames(page);
  expect(swapped.find((f: any) => f.id === c.id).y).toBeCloseTo(b.y, 5);
});

test("free transform starts and ends where it should", async ({ page }) => {
  const all = await frames(page);
  const on = page.locator(".transform-box");
  const edges = page.locator(".frame-edge");
  await expect(edges).toHaveCount(0);
  // Every photo, also those that Photo settings covers after the first click.
  for (const f of all) {
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(page.locator(".active-paper .selected")).toHaveCount(0);
    await page.mouse.dblclick(...(await middle(page, frame(f.id))), {
      delay: 40,
    });
    await expect(on).toHaveAttribute("data-id", f.id);
    await expect(edges).toHaveCount(8);
    await expect(page.locator(".inspector.contextual")).toBeHidden();
  }
  // Another photo ends it, and so do an empty place and Preview.
  await page.mouse.click(...(await middle(page, frame(all[0].id))));
  await expect(on).toHaveCount(0);
  await expect(page.locator(".inspector.contextual")).toBeVisible();
  // Enter does the same for the selected photo.
  await page.keyboard.press("Enter");
  await expect(on).toHaveAttribute("data-id", all[0].id);
  const p = await paper(page);
  await page.mouse.click(p.x + 4, p.y + 4);
  await expect(on).toHaveCount(0);
  await expect(page.locator(".active-paper .selected")).toHaveCount(0);
  await transform(page, all[0].id);
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(edges).toHaveCount(0);
  expect(await frames(page)).toEqual(all);
});

test("a double click that is not quite still changes nothing", async ({
  page,
}) => {
  const before = await stored(page);
  const [a, b] = before.spreads[1].frames;
  for (const key of ["", "Alt"]) {
    const [x, y] = await middle(page, frame(a.id));
    if (key) await page.keyboard.down(key);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.up();
    await page.mouse.down({ clickCount: 2 });
    await page.mouse.move(x + 9, y + 7, { steps: 3 });
    await expect(page.locator(".drag-ghost")).toHaveCount(0);
    await page.mouse.up({ clickCount: 2 });
    if (key) await page.keyboard.up(key);
    await expect(page.locator(".transform-box")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(550);
  }
  // Pressing another photo only ends free transform, also when it is dragged.
  await transform(page, a.id);
  await page.mouse.move(...(await middle(page, frame(b.id))));
  await page.mouse.down();
  await expect(page.locator(".transform-box")).toHaveCount(0);
  await page.mouse.move(...(await middle(page, frame(a.id))), { steps: 5 });
  await expect(page.locator(".drag-ghost, .drop-target")).toHaveCount(0);
  await page.mouse.up();
  await expect(page.locator(frame(b.id))).toHaveClass(/selected/);
  expect((await stored(page)).revision).toBe(before.revision);
});

const menu = async (page: Page, id: string, item: string) => {
  const p = (await page.locator(frame(id)).boundingBox())!;
  // The lower left corner, which the other photo leaves free.
  await page.mouse.click(p.x + 14, p.y + p.height - 14, { button: "right" });
  await page.getByRole("menuitem", { name: item, exact: true }).click();
};
/** Spread 2 with its last photo pulled partly over the one above it. */
const overlapping = async (page: Page) => {
  const [, b, c] = await frames(page);
  await pull(page, c.id, ".frame-edge.e", -0.1, 0);
  await page.mouse.up();
  await pull(page, c.id, "", 0.05, -0.22);
  await page.mouse.up();
  return { b: b.id as string, c: c.id as string };
};
const order = async (page: Page) =>
  (await frames(page)).map((f: any) => f.id as string);

test("Bring Forward and Send Backward, kept through moving, saving and Undo", async ({
  page,
}) => {
  const { b, c } = await overlapping(page);
  const above = async (one: string, other: string) => {
    const now = await order(page);
    return now.indexOf(one) > now.indexOf(other);
  };
  expect(await above(c, b)).toBe(true);
  await menu(page, c, "Send Backward");
  expect(await above(c, b)).toBe(false);
  await undo(page).click();
  expect(await above(c, b)).toBe(true);
  await menu(page, c, "Send Backward");

  // Behind the other one it can still be held, and it stays behind.
  await pull(page, c, "", 0, 0.02);
  await page.mouse.up();
  expect(await above(c, b)).toBe(false);
  const kept = (await stored(page)).spreads[1];
  await page.reload();
  await page.locator(".spread-thumb").nth(1).click();
  expect((await stored(page)).spreads[1]).toEqual(kept);

  // There is nothing further back.
  const p = (await page.locator(frame(c)).boundingBox())!;
  await page.mouse.click(p.x + 14, p.y + p.height - 14, { button: "right" });
  await expect(
    page.getByRole("menuitem", { name: "Send Backward" }),
  ).toBeDisabled();
  await page.getByRole("menuitem", { name: "Bring Forward" }).click();
  expect(await above(c, b)).toBe(true);
});

test("photos arranged by hand stay when others come and go", async ({
  page,
}) => {
  const { b, c } = await overlapping(page);
  const before = await frames(page);
  const same = async (ids: string[]) => {
    const now = await frames(page);
    for (const id of ids)
      expect(now.find((f: any) => f.id === id)).toEqual(
        before.find((f: any) => f.id === id),
      );
    return now;
  };
  // One from the library goes where there is room.
  const tile = (await page.locator(".asset-tile").first().boundingBox())!;
  await page.mouse.move(tile.x + tile.width / 2, tile.y + tile.height / 2);
  await page.mouse.down();
  const p = await paper(page);
  await page.mouse.move(p.x + 5, p.y + 5, { steps: 5 });
  await page.mouse.up();
  const more = await same(before.map((f: any) => f.id));
  expect(more).toHaveLength(before.length + 1);
  // Taking one off leaves the others.
  await page.locator(frame(b)).click({ position: { x: 12, y: 12 } });
  await page.keyboard.press("Delete");
  expect(await same([c, before[0].id])).toHaveLength(before.length);
  // Only a layout moves them.
  await page.keyboard.press("Escape");
  await page.keyboard.press("ArrowDown");
  const laid = await frames(page);
  expect(laid.find((f: any) => f.id === c).width).not.toBe(
    before.find((f: any) => f.id === c).width,
  );
  expect((await stored(page)).spreads[1].custom).toBeUndefined();
});

test("the print shows what the editor shows", async ({ page }) => {
  const { c } = await overlapping(page);
  const compare = async () => {
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    await page.mouse.move(2, 2);
    await page.waitForTimeout(400);
    const shot = await page.getByTestId("active-paper").screenshot();
    const project = await stored(page);
    const difference = await page.evaluate(
      async ({ project, shot }) => {
        const { renderPrint } = await import("/src/print.ts" as string);
        const urls = Object.fromEntries(
          project.assets.map((a: any) => [a.version, a.source]),
        );
        const { data } = await renderPrint(
          project,
          project.spreads[1],
          urls,
          72,
        );
        const pixels = async (from: Blob) => {
          const canvas = new OffscreenCanvas(240, 120);
          const ctx = canvas.getContext("2d")!;
          ctx.imageSmoothingQuality = "high";
          ctx.drawImage(await createImageBitmap(from), 0, 0, 240, 120);
          return ctx.getImageData(0, 0, 240, 120).data;
        };
        const seen = await pixels(
          await (await fetch(`data:image/png;base64,${shot}`)).blob(),
        );
        const printed = await pixels(new Blob([data]));
        let sum = 0;
        for (let i = 0; i < seen.length; i++)
          sum += Math.abs(seen[i] - printed[i]);
        return sum / seen.length;
      },
      { project, shot: shot.toString("base64") },
    );
    await page.keyboard.press("Escape");
    return { difference, shot };
  };
  const front = await compare();
  expect(front.difference).toBeLessThan(3);
  // The crop and the other order as well.
  const [x, y] = await middle(page, frame(c));
  await page.keyboard.down("Alt");
  await page.mouse.move(x - 20, y + 10);
  await page.mouse.down();
  await page.mouse.move(x - 20, y - 40, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up("Alt");
  await menu(page, c, "Send Backward");
  const back = await compare();
  expect(back.difference).toBeLessThan(3);
  expect(back.shot.equals(front.shot)).toBe(false);
});
