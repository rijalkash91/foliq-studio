import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const saved = async (page: Page) => {
  await page.waitForTimeout(700);
  await expect(page.locator(".save-status")).toHaveText("All changes saved");
};
const stored = async (page: Page) => {
  await saved(page);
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
const frame = (id: string) =>
  `.album-canvas.interactive .photo-frame[data-id="${id}"]`;
const centre = async (page: Page, selector: string) => {
  const box = (await page.locator(selector).first().boundingBox())!;
  return [box.x + box.width / 2, box.y + box.height / 2] as const;
};
const step = (page: Page) =>
  page.getByRole("button", { name: "Next layout · ↓" });

let wide: any[], tall: any[], frames: any[];
/** A new last spread with a wide, an upright and a wide photo, uncropped. */
test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByRole("heading", { name: "A day to remember" }).waitFor();
  const { assets } = await stored(page);
  wide = assets.filter((a: any) => a.width > a.height * 1.1);
  tall = assets.filter((a: any) => a.width < a.height * 0.9);
  for (const a of [wide[0], tall[0], wide[1]])
    await page.locator(".asset-tile", { hasText: a.filename }).click();
  await page.getByRole("button", { name: "New spread" }).click();
  await page.getByRole("button", { name: "All layouts", exact: true }).click();
  await page.locator(".layout-choice").first().click();
  frames = (await stored(page)).spreads.at(-1).frames;
});
const of = (asset: any) => frames.find((f) => f.assetId === asset.id);

test("the first layouts follow the shapes of the photos", async ({ page }) => {
  for (let i = 0; i < 4; i++) {
    const p = await stored(page);
    for (const f of p.spreads.at(-1).frames) {
      const a = p.assets.find((a: any) => a.id === f.assetId);
      const shape = (f.width * p.pageWidth * 2) / (f.height * p.pageHeight);
      expect(shape).toBeCloseTo(a.width / a.height, 5);
      expect(f.crop.width).toBeCloseTo(1, 5);
      expect(f.crop.height).toBeCloseTo(1, 5);
    }
    await step(page).click();
  }
});

test("the first step forward goes to the best layout, the next ones onwards", async ({
  page,
}) => {
  await page.getByRole("button", { name: "All layouts", exact: true }).click();
  const count = await page.locator(".layout-choice").count();
  await page.locator(".layout-choice").nth(12).click();
  await stored(page);
  // Without what was gone through before, as for a spread of an older album.
  await page.reload();
  await page.locator(".spread-thumb").last().click();
  const position = page.locator(".layout-stepper > span");
  await expect(position).not.toHaveText(`1 / ${count}`);
  for (const n of [1, 2, 3]) {
    await step(page).click();
    await expect(position).toHaveText(new RegExp(`^${n} / `));
  }
});

test("a library photo of another shape is refused in red, unless Control is held", async ({
  page,
}) => {
  const before = await stored(page);
  const target = of(wide[0]);
  const tile = `.asset-tile:has-text("${tall[1].filename}")`;
  const hold = async () => {
    await page.mouse.move(...(await centre(page, tile)));
    await page.mouse.down();
    await page.mouse.move(...(await centre(page, frame(target.id))), {
      steps: 5,
    });
  };
  const over = page.locator(frame(target.id));
  await hold();
  await expect(over).toHaveClass(/drop-target misfit/);
  await expect(page.locator(".drag-ghost")).toContainText("Hold Control");
  await page.mouse.up();
  await expect(page.locator(".toast")).toContainText("does not suit");
  await expect(page.locator(".misfit")).toHaveCount(0);
  expect((await stored(page)).revision).toBe(before.revision);

  // Control works at once, also while the pointer rests.
  await hold();
  await page.keyboard.down("Control");
  await expect(over).toHaveClass(/drop-target/);
  await expect(page.locator(".misfit")).toHaveCount(0);
  await page.keyboard.up("Control");
  await expect(over).toHaveClass(/misfit/);
  await page.keyboard.down("Control");
  await page.mouse.up();
  await page.keyboard.up("Control");
  const after = await stored(page);
  expect(after.revision).toBe(before.revision + 1);
  const changed = after.spreads
    .at(-1)
    .frames.find((f: any) => f.id === target.id);
  expect(changed.assetId).toBe(tall[1].id);
  await page.keyboard.press("ControlOrMeta+z");
  expect((await stored(page)).spreads).toEqual(before.spreads);
});

test("a library photo of the same shape replaces the photo without Control", async ({
  page,
}) => {
  const target = of(wide[0]);
  await page.mouse.move(
    ...(await centre(page, `.asset-tile:has-text("${wide[2].filename}")`)),
  );
  await page.mouse.down();
  await page.mouse.move(...(await centre(page, frame(target.id))), {
    steps: 5,
  });
  await expect(page.locator(".drop-target")).toHaveCount(1);
  await expect(page.locator(".misfit")).toHaveCount(0);
  await page.mouse.up();
  const { spreads } = await stored(page);
  expect(
    spreads.at(-1).frames.find((f: any) => f.id === target.id).assetId,
  ).toBe(wide[2].id);
});

test("swapping an upright and a wide photo is refused in red, unless Control is held", async ({
  page,
}) => {
  const before = await stored(page);
  const [a, b] = [of(tall[0]), of(wide[0])];
  const hold = async () => {
    await page.locator(frame(a.id)).hover();
    await page.mouse.move(
      ...(await centre(page, `${frame(a.id)} .photo-grip`)),
    );
    await page.mouse.down();
    await page.mouse.move(...(await centre(page, frame(b.id))), { steps: 5 });
  };
  await hold();
  await expect(page.locator(frame(b.id))).toHaveClass(/misfit/);
  await page.mouse.up();
  await expect(page.locator(".toast")).toContainText("do not suit");
  expect((await stored(page)).revision).toBe(before.revision);

  // Also when Control was held from the start.
  await page.keyboard.down("Control");
  await hold();
  await expect(page.locator(".drop-target")).toHaveCount(1);
  await expect(page.locator(".misfit")).toHaveCount(0);
  await page.mouse.up();
  await page.keyboard.up("Control");
  await expect(page.locator(".toast")).toContainText("Photos swapped");
  await expect(page.locator(".page-context")).toHaveCount(0);
  const after = (await stored(page)).spreads.at(-1).frames;
  const moved = after.find((f: any) => f.id === a.id);
  expect([moved.x, moved.y, moved.width]).toEqual([b.x, b.y, b.width]);
  // Two wide photos swap as before.
  await page.keyboard.press("ControlOrMeta+z");
  await page.locator(frame(b.id)).hover();
  await page.mouse.move(...(await centre(page, `${frame(b.id)} .photo-grip`)));
  await page.mouse.down();
  await page.mouse.move(...(await centre(page, frame(of(wide[1]).id))), {
    steps: 5,
  });
  await expect(page.locator(".drop-target")).toHaveCount(1);
  await expect(page.locator(".misfit")).toHaveCount(0);
  await page.mouse.up();
  await expect(page.locator(".toast")).toContainText("Photos swapped");
});

/** The frame IDs in reading order. */
const reading = (spread: any) =>
  [...spread.frames]
    .sort(
      (a, b) =>
        Number(a.x + a.width / 2 >= 0.5) - Number(b.x + b.width / 2 >= 0.5) ||
        (Math.abs(a.y - b.y) > 0.02 ? a.y - b.y : a.x - b.x),
    )
    .map((f) => f.id);

test("a photo placed by hand keeps its place in other layouts, after reopening too, until it is let go", async ({
  page,
}) => {
  const target = of(wide[0]);
  await page.mouse.move(
    ...(await centre(page, `.asset-tile:has-text("${tall[1].filename}")`)),
  );
  await page.mouse.down();
  await page.mouse.move(...(await centre(page, frame(target.id))), {
    steps: 5,
  });
  await page.keyboard.down("Control");
  await page.mouse.up();
  await page.keyboard.up("Control");
  const pin = page.locator(`${frame(target.id)} .photo-pin`);
  await expect(pin).toBeVisible();
  await expect(page.locator(".photo-pin")).toHaveCount(1);
  const placed = (await stored(page)).spreads.at(-1);
  const place = reading(placed).indexOf(target.id);
  const stays = async (times: number) => {
    for (let i = 0; i < times; i++) {
      await step(page).click();
      const s = (await stored(page)).spreads.at(-1);
      expect(reading(s).indexOf(target.id)).toBe(place);
    }
  };
  await stays(4);
  await page.reload();
  await page.locator(".spread-thumb").last().click();
  await expect(pin).toBeVisible();
  await stays(4);

  // The layout dialog says so, and lets it go in one step.
  await page.getByRole("button", { name: "All layouts", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("1 photo stays in the place");
  const before = await stored(page);
  await dialog.getByRole("button", { name: "Let it move" }).click();
  await expect(dialog.locator(".pinned-note")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.locator(".photo-pin")).toHaveCount(0);
  const after = await stored(page);
  expect(after.revision).toBe(before.revision + 1);
  const places = (s: any) =>
    s.frames.map(({ id, x, y, width, height, crop }: any) => [
      id,
      [x, y, width, height],
      crop,
    ]);
  expect(places(after.spreads.at(-1))).toEqual(places(before.spreads.at(-1)));
  await page.keyboard.press("ControlOrMeta+z");
  await expect(pin).toBeVisible();

  // The same for one photo, with the keyboard.
  await page.locator(frame(target.id)).click();
  const keep = page.getByLabel("Keep in this place");
  await expect(keep).toBeChecked();
  await keep.press("Space");
  await expect(page.locator(".photo-pin")).toHaveCount(0);
  await keep.press("Space");
  await expect(pin).toBeVisible();
  await expect(page.locator(frame(target.id))).toHaveAccessibleName(
    /kept in this place/,
  );
});
