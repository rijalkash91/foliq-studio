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
  await page.mouse.move(...(await centre(page, frame(id))));
  await page.mouse.down();
};

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByRole("heading", { name: "A day to remember" }).waitFor();
  await saved(page);
});

for (const name of ["Essentials", "Studio", "Focus"])
  test(`${name}: dragging swaps two photos, as one step`, async ({ page }) => {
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

  // Back where it was taken.
  await take(page, a.id);
  const start = await centre(page, frame(a.id));
  await page.mouse.move(...target, { steps: 4 });
  await page.mouse.move(...start, { steps: 4 });
  await expect(page.locator(".drop-target")).toHaveCount(0);
  await page.mouse.up();
  await expect(page.locator(".toast")).toHaveCount(0);

  // The header is no target, and Foliq says what is.
  await take(page, a.id);
  await page.mouse.move(...(await centre(page, ".app-header")), { steps: 4 });
  await expect(page.locator(".drop-target")).toHaveCount(0);
  await page.mouse.up();
  await expect(page.locator(".toast")).toContainText("on another photo");

  // None of these selected a photo; a click does.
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
});

test("dragging a photo with Option moves only its crop", async ({ page }) => {
  const n = await open(page);
  const before = await stored(page);
  const [a, b] = before.spreads[n].frames;
  await page.mouse.move(...(await centre(page, frame(a.id))));
  await page.keyboard.down("Alt");
  await page.mouse.down();
  await page.mouse.move(...(await centre(page, frame(b.id))), { steps: 5 });
  await expect(page.locator(".drag-ghost")).toHaveCount(0);
  await page.mouse.up();
  await page.keyboard.up("Alt");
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

test("the keys work after the search field, also when a photo is clicked", async ({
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

const thumb = (n: number) => `.spread-thumb >> nth=${n}`;
const ids = (project: any, n: number) =>
  project.spreads[n].frames.map((f: any) => f.id).sort();
/** A spread, other than the open one, that can take a photo. */
const roomOn = (project: any, n: number) => {
  const to = project.spreads.findIndex(
    (s: any, i: number) => i !== n && !s.locked && s.frames.length < 8,
  );
  expect(to).toBeGreaterThanOrEqual(0);
  return to;
};

for (const name of ["Essentials", "Studio"])
  test(`${name}: dragging moves a photo to another spread, as one step`, async ({
    page,
  }) => {
    const n = await open(page);
    await choose(page, name);
    await saved(page);
    const before = await stored(page);
    const to = roomOn(before, n);
    const [a] = before.spreads[n].frames;
    await take(page, a.id);
    await page.mouse.move(...(await centre(page, thumb(to))), { steps: 6 });
    await expect(page.locator(".drop-target")).toHaveAttribute(
      "data-id",
      before.spreads[to].id,
    );
    await page.mouse.up();
    await expect(page.locator(".toast")).toContainText(
      `moved to spread ${String(to + 1).padStart(2, "0")}`,
    );
    await saved(page);
    const after = await stored(page);
    expect(after.revision).toBe(before.revision + 1);
    expect(after.assets).toEqual(before.assets);
    expect(ids(after, n)).toEqual(
      ids(before, n).filter((id: string) => id !== a.id),
    );
    expect(ids(after, to)).toEqual([...ids(before, to), a.id].sort());
    after.spreads.forEach((s: any, i: number) => {
      if (i !== n && i !== to) expect(s).toEqual(before.spreads[i]);
    });
    // The open spread stays open, so more photos can follow.
    await expect(page.locator(thumb(n))).toHaveAttribute(
      "aria-current",
      "true",
    );
    await page.keyboard.press("ControlOrMeta+z");
    await saved(page);
    expect((await stored(page)).spreads).toEqual(before.spreads);
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await saved(page);
    await page.reload();
    await saved(page);
    expect((await stored(page)).spreads).toEqual(after.spreads);
  });

test("Move to spread in Photo settings, until the spread is empty", async ({
  page,
}) => {
  const n = await open(page);
  await choose(page, "Essentials");
  const before = await stored(page);
  const to = roomOn(before, n);
  const list = page.getByLabel("Move to spread");
  for (const f of before.spreads[n].frames) {
    await page.locator(frame(f.id)).click({ position: { x: 40, y: 50 } });
    await list.selectOption(before.spreads[to].id);
    await expect(page.locator(".toast")).toContainText("Photo moved");
    await expect(page.locator(".inspector.contextual")).toHaveCount(0);
  }
  await expect(page.locator(".toast")).toContainText("empty now");
  await saved(page);
  const after = await stored(page);
  expect(after.spreads).toHaveLength(before.spreads.length);
  expect(ids(after, n)).toEqual([]);
  expect(after.revision).toBe(
    before.revision + before.spreads[n].frames.length,
  );
  // An empty spread takes a photo back, also when it is its only one.
  await page.locator(thumb(to)).click();
  await take(page, before.spreads[n].frames[0].id);
  await page.mouse.move(...(await centre(page, thumb(n))), { steps: 6 });
  await page.mouse.up();
  await saved(page);
  expect(ids(await stored(page), n)).toEqual([before.spreads[n].frames[0].id]);
});

test("full and locked spreads refuse a photo and say why", async ({ page }) => {
  const n = await open(page);
  let project = await stored(page);
  const to = roomOn(project, n);
  // Fill one spread, with the photos of the library.
  await page.locator(thumb(to)).click();
  await page.locator(".asset-tile").first().click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.getByRole("button", { name: "Add to spread" }).click();
  await page.keyboard.press("Escape");
  await page.locator(thumb(n)).click();
  await saved(page);
  project = await stored(page);
  expect(project.spreads[to].frames).toHaveLength(8);
  const [a] = project.spreads[n].frames;
  const drop = async () => {
    await take(page, a.id);
    await page.mouse.move(...(await centre(page, thumb(to))), { steps: 6 });
    await expect(page.locator(".drag-ghost")).toBeVisible();
    await expect(page.locator(".drop-target")).toHaveCount(0);
    await page.mouse.up();
  };
  await drop();
  await expect(page.locator(".toast")).toContainText("is full");
  await page.locator(frame(a.id)).click({ position: { x: 40, y: 50 } });
  await expect(
    page.locator(`option[value="${project.spreads[to].id}"]`),
  ).toBeDisabled();
  await page.keyboard.press("Escape");

  await page.locator(thumb(to)).click();
  await choose(page, "Studio");
  await page.getByRole("button", { name: "Lock spread", exact: true }).click();
  await page.locator(thumb(n)).click();
  await saved(page);
  const { revision } = await stored(page);
  await drop();
  await expect(page.locator(".toast")).toContainText("is locked");
  // Its own thumbnail is where it already is.
  await take(page, a.id);
  await page.mouse.move(...(await centre(page, thumb(n))), { steps: 6 });
  await expect(page.locator(".drop-target")).toHaveCount(0);
  await page.mouse.up();
  await saved(page);
  expect((await stored(page)).revision).toBe(revision);
});

test("the spread panel scrolls while a photo is held at its end", async ({
  page,
}) => {
  const add = page.getByRole("button", { name: "Add spread" });
  for (let i = 0; i < 14; i++) await add.click();
  const n = await open(page);
  await choose(page, "Essentials");
  const list = page.locator(".spread-list");
  await list.evaluate((el) => (el.scrollLeft = 0));
  const before = await stored(page);
  const [a] = before.spreads[n].frames;
  const box = (await list.boundingBox())!;
  await take(page, a.id);
  await page.mouse.move(box.x + box.width - 12, box.y + 40, { steps: 6 });
  await expect
    .poll(
      () =>
        list.evaluate(
          (el) => el.scrollLeft + el.clientWidth >= el.scrollWidth - 2,
        ),
      // About four seconds for this many spreads, more on a busy computer.
      { timeout: 15000 },
    )
    .toBe(true);
  const last = page.locator(".spread-thumb").last();
  const at = (await last.boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, at.y + 30, { steps: 3 });
  await expect(last).toHaveClass(/drop-target/);
  await page.mouse.up();
  await expect(last.locator(".photo-frame")).toHaveCount(1);
});

test("a click right after a drag still selects, also when the app is busy", async ({
  page,
}) => {
  // A busy window runs its timers late, but not the clicks.
  await page.evaluate(() => {
    const later = window.setTimeout.bind(window);
    (window as any).setTimeout = (run: () => void, ms = 0) =>
      later(run, ms || 1500);
  });
  const n = await open(page);
  const [a] = (await stored(page)).spreads[n].frames;
  await take(page, a.id);
  await page.mouse.move(...(await centre(page, ".app-header")), { steps: 4 });
  await page.mouse.up();
  await expect(page.locator(".drag-ghost")).toHaveCount(0);
  await expect(page.locator(".selected")).toHaveCount(0);
  await take(page, a.id);
  await page.mouse.up();
  await expect(page.locator(frame(a.id))).toHaveClass(/selected/, {
    timeout: 1000,
  });
});
