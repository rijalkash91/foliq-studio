import { test, expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
const choose = async (page: Page, name: string) => {
  await page.getByRole("button", { name: /^Workspace:/ }).click();
  await page
    .getByRole("menuitemradio", { name: new RegExp(name, "i") })
    .click();
};
const saved = async (page: Page) =>
  expect(page.locator(".save-status")).toHaveText("All changes saved");
const snapshot = async (page: Page) =>
  page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const r = indexedDB.open("foliq-studio-alpha", 1);
      r.onsuccess = () => resolve(r.result);
    });
    return new Promise<any>((resolve) => {
      const r = db
        .transaction("documents")
        .objectStore("documents")
        .get("active");
      r.onsuccess = () => {
        db.close();
        resolve(r.result);
      };
    });
  });
const settle = async (page: Page) => {
  await expect(page.getByTestId("active-paper")).toBeVisible();
  await page.evaluate(
    () =>
      new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
};
test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByRole("heading", { name: "A day to remember" }).waitFor();
  await saved(page);
});
test("runs the supplied geometry assertions for all three workspaces and both themes", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const source = await readFile("tests/fixtures/check-fit.js", "utf8");
  for (const theme of ["light", "dark"]) {
    if ((await page.locator("html").getAttribute("data-theme")) !== theme)
      await page
        .getByRole("button", { name: `Switch to ${theme} theme` })
        .click();
    for (const mode of ["Essentials", "Studio", "Focus"]) {
      await choose(page, mode);
      await settle(page);
      await page.evaluate(
        ({ source, mode }) => {
          const original = window.prompt;
          window.prompt = () => mode;
          try {
            (0, eval)(source);
          } finally {
            window.prompt = original;
          }
        },
        { source, mode },
      );
    }
  }
});
test("all required viewport/theme/workspace combinations keep paper, dock and export visible without page scrolling", async ({
  page,
}) => {
  for (const [width, height] of [
    [1280, 800],
    [1440, 900],
    [1600, 1000],
  ]) {
    await page.setViewportSize({ width, height });
    for (const theme of ["light", "dark"]) {
      if ((await page.locator("html").getAttribute("data-theme")) !== theme)
        await page
          .getByRole("button", { name: `Switch to ${theme} theme` })
          .click();
      for (const mode of ["Essentials", "Studio", "Focus"]) {
        await choose(page, mode);
        await settle(page);
        const p = (await page.getByTestId("active-paper").boundingBox())!,
          d = (await page.getByTestId("layout-dock").boundingBox())!,
          e = (await page.locator(".header-export").boundingBox())!;
        expect(Math.abs(p.width / p.height - 2)).toBeLessThan(0.02);
        // The bar lies over the lower edge of the paper at most.
        expect(p.y + p.height - d.y).toBeLessThanOrEqual(d.height + 18);
        expect(
          Math.abs(d.x + d.width / 2 - p.x - p.width / 2),
        ).toBeLessThanOrEqual(8);
        for (const r of [p, d, e]) {
          expect(r.x).toBeGreaterThanOrEqual(0);
          expect(r.y).toBeGreaterThanOrEqual(0);
          expect(r.x + r.width).toBeLessThanOrEqual(width + 0.1);
          expect(r.y + r.height).toBeLessThanOrEqual(height + 0.1);
        }
        const scroll = await page.evaluate(() => ({
          width: document.documentElement.scrollWidth,
          height: document.documentElement.scrollHeight,
        }));
        expect(scroll).toEqual({ width, height });
        if (mode === "Focus") {
          await expect(page.locator(".asset-panel")).not.toBeVisible();
          await expect(page.locator(".filmstrip")).not.toBeVisible();
          await expect(page.locator(".inspector")).not.toBeVisible();
          await expect(
            page.locator('[data-testid="active-paper"].interactive'),
          ).toBeVisible();
        }
        if (mode === "Studio") {
          expect(
            (await page.locator(".filmstrip").boundingBox())!.x,
          ).toBeLessThan(p.x);
          expect(
            (await page.locator(".asset-panel").boundingBox())!.y,
          ).toBeGreaterThan(p.y + p.height);
        }
      }
    }
  }
});
test("workspace and theme changes preserve crop, selection, history, original references and the exact thumbnail DOM nodes", async ({
  page,
}) => {
  await page
    .locator('[data-testid="active-paper"] .photo-frame')
    .first()
    .click();
  await page.getByLabel("Crop zoom").fill("2");
  await saved(page);
  const before = await snapshot(page);
  await page.evaluate(() => {
    (window as any).__tiles = [...document.querySelectorAll(".asset-tile")];
    (window as any).__images = [
      ...document.querySelectorAll(".asset-tile img"),
    ].map((i) => (i as HTMLImageElement).src);
  });
  for (const mode of ["Studio", "Focus", "Essentials"]) {
    await choose(page, mode);
    await page.getByRole("button", { name: "Switch to dark theme" }).click();
    await page.getByRole("button", { name: "Switch to light theme" }).click();
    await expect(
      page.locator('[data-testid="active-paper"] .photo-frame.selected'),
    ).toHaveCount(1);
    expect(await snapshot(page)).toEqual(before);
    expect(
      await page.evaluate(() =>
        [...document.querySelectorAll(".asset-tile")].every(
          (node, index) => node === (window as any).__tiles[index],
        ),
      ),
    ).toBe(true);
    expect(
      await page
        .locator(".asset-tile img")
        .evaluateAll((images) =>
          images.map((i) => (i as HTMLImageElement).src),
        ),
    ).toEqual(await page.evaluate(() => (window as any).__images));
  }
});
test("crop drag uses accurate pointer-to-paper coordinates after every workspace and viewport resize", async ({
  page,
}) => {
  await page
    .locator('[data-testid="active-paper"] .photo-frame')
    .first()
    .click();
  await page.getByLabel("Crop zoom").fill("2");
  await saved(page);
  for (const [mode, width, height] of [
    ["Essentials", 1440, 900],
    ["Studio", 1280, 800],
    ["Focus", 1600, 1000],
  ] as const) {
    await page.setViewportSize({ width, height });
    await choose(page, mode);
    await settle(page);
    const before = (await snapshot(page)).project.spreads[1].frames[0].crop;
    const r = (await page
      .locator('[data-testid="active-paper"] .photo-frame')
      .first()
      .boundingBox())!;
    const dx = 25,
      dy = 17;
    await page.mouse.move(r.x + r.width * 0.4, r.y + r.height * 0.4);
    await page.keyboard.down("Alt");
    await page.mouse.down();
    await page.mouse.move(r.x + r.width * 0.4 + dx, r.y + r.height * 0.4 + dy, {
      steps: 5,
    });
    await page.mouse.up();
    await page.keyboard.up("Alt");
    await saved(page);
    const after = (await snapshot(page)).project.spreads[1].frames[0].crop;
    expect(after.x).toBeCloseTo(
      Math.max(
        0,
        Math.min(1 - before.width, before.x - (dx / r.width) * before.width),
      ),
      5,
    );
    expect(after.y).toBeCloseTo(
      Math.max(
        0,
        Math.min(1 - before.height, before.y - (dy / r.height) * before.height),
      ),
      5,
    );
    expect(after.width).toBe(before.width);
    expect(after.height).toBe(before.height);
  }
});
test("clear is undoable and layout browsing uses actual photos, preserves photo order and supports favourites", async ({
  page,
}) => {
  const before = await snapshot(page);
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await saved(page);
  expect((await snapshot(page)).project.spreads[1].frames).toHaveLength(0);
  await page.getByRole("button", { name: "Undo · ⌘Z", exact: true }).click();
  await saved(page);
  expect((await snapshot(page)).project.spreads[1].frames).toEqual(
    before.project.spreads[1].frames,
  );
  await page
    .getByRole("button", { name: "Save template", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Remove favourite layout" }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "All layouts", exact: true }).click();
  expect(await page.locator(".layout-choice").count()).toBeGreaterThan(6);
  expect(await page.locator(".layout-choice img").count()).toBe(
    (await page.locator(".layout-choice").count()) * 3,
  );
  await page.getByRole("button", { name: "Favourites", exact: true }).click();
  await expect(page.locator(".layout-choice")).toHaveCount(1);
  await page.getByRole("button", { name: "All", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Keep order" })
    .click();
  await page.locator(".layout-choice").nth(2).click();
  await saved(page);
  expect(
    (await snapshot(page)).project.spreads[1].frames.map((f: any) => f.assetId),
  ).toEqual(before.project.spreads[1].frames.map((f: any) => f.assetId));
});
test("an unused photo can be dropped into a frame and undo restores that exact frame", async ({
  page,
}) => {
  const before = await snapshot(page);
  await page
    .locator("input[type=file]")
    .first()
    .setInputFiles("public/demo/together.jpg");
  await expect(page.locator(".asset-tile")).toHaveCount(9);
  await saved(page);
  await page.getByRole("button", { name: /^Unused/ }).click();
  await expect(page.locator(".asset-tile")).toHaveCount(1);
  const assetId = (await snapshot(page)).project.assets.at(-1).id;
  await page
    .locator(".asset-tile")
    .dragTo(page.locator('[data-testid="active-paper"] .photo-frame').first());
  await saved(page);
  expect((await snapshot(page)).project.spreads[1].frames[0].assetId).toBe(
    assetId,
  );
  await expect(page.locator(".asset-tile")).toHaveCount(1);
  await expect(page.locator(".asset-tile")).toContainText("AJ_0002.jpg");
  await page.getByRole("button", { name: "Undo · ⌘Z", exact: true }).click();
  await saved(page);
  expect((await snapshot(page)).project.spreads[1].frames[0]).toEqual(
    before.project.spreads[1].frames[0],
  );
});
test("Studio inspector toggles trigger a new Fit measurement and remain usable", async ({
  page,
}) => {
  // Tall enough for the paper to be limited by width, so that it can grow.
  await page.setViewportSize({ width: 1440, height: 1100 });
  await choose(page, "Studio");
  await settle(page);
  const original = (await page.getByTestId("active-paper").boundingBox())!;
  await page
    .locator(".inspector")
    .getByRole("button", { name: "Close inspector", exact: true })
    .click();
  await expect(page.locator(".inspector")).not.toBeVisible();
  await expect
    .poll(
      async () => (await page.getByTestId("active-paper").boundingBox())!.width,
    )
    .toBeGreaterThan(original.width);
  await page
    .getByRole("button", { name: "Open inspector", exact: true })
    .click();
  await expect(page.locator(".inspector")).toBeVisible();
  await expect
    .poll(async () =>
      Math.abs(
        (await page.getByTestId("active-paper").boundingBox())!.width -
          original.width,
      ),
    )
    .toBeLessThan(1);
});
test("opening/closing context actions remain undoable and storyboard density is adjustable", async ({
  page,
}) => {
  const before = await snapshot(page);
  await page.locator(".spread-thumb").first().click({ button: "right" });
  await page
    .getByRole("menuitem", { name: "Full spread", exact: true })
    .click();
  await saved(page);
  expect((await snapshot(page)).project.spreads[0].side).toBe("spread");
  await page.getByRole("button", { name: "Undo · ⌘Z", exact: true }).click();
  await saved(page);
  expect((await snapshot(page)).project.spreads[0]).toEqual(
    before.project.spreads[0],
  );
  await page
    .getByRole("button", { name: "Storyboard", exact: true })
    .first()
    .click();
  await expect(page.locator(".storyboard-grid")).toHaveClass(/density-3/);
  await page.getByLabel("Storyboard columns").selectOption("4");
  await expect(page.locator(".storyboard-grid")).toHaveClass(/density-4/);
  await expect(page.locator(".story-card")).toHaveCount(6);
});
test("preflight warnings group by reason with exact placements, and retouch search leaves CSV available", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Preflight", exact: true }).click();
  await expect(
    page.locator(".check-summary>div").nth(1).locator("strong"),
  ).toHaveText("12");
  const summary = page
    .locator(".finding-group summary")
    .filter({ hasText: "Low resolution" });
  await expect(summary).toContainText("12 placements");
  await summary.click();
  await expect(page.locator(".finding-thumbnail")).toHaveCount(12);
  await expect(page.locator(".finding.warning").first()).toContainText(
    "Frame 1",
  );
  await page.getByRole("button", { name: "Retouch", exact: true }).click();
  await page.getByLabel("Search retouch filenames").fill("AJ_0003");
  await expect(page.locator(".table-row")).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: "Export CSV", exact: true }),
  ).toBeEnabled();
  await expect(page.locator(".usage-chips button")).toHaveCount(2);
});
test("menus and fields keep normal keyboard behavior while canvas shortcuts still work", async ({
  page,
}) => {
  const before = await snapshot(page);
  await page.getByRole("button", { name: /^Workspace:/ }).click();
  await page.keyboard.press("ArrowDown");
  expect(await snapshot(page)).toEqual(before);
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("menu", { name: "Choose workspace" }),
  ).toHaveCount(0);
  await page.locator(".canvas-stage").focus();
  await page.keyboard.press("Tab");
  await expect(page.locator(".app")).toHaveClass(/workspace-focus/);
  await page.locator(".canvas-stage").focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".spread-navigation")).toContainText("Spread 03");
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator(".spread-navigation")).toContainText("Spread 02");
  await page.keyboard.press("ArrowDown");
  await saved(page);
  expect((await snapshot(page)).project.spreads[1].layout).not.toBe(
    before.project.spreads[1].layout,
  );
});
test("light and dark text and enabled control tokens meet the specified contrast ratios", async ({
  page,
}) => {
  for (const theme of ["light", "dark"]) {
    if ((await page.locator("html").getAttribute("data-theme")) !== theme)
      await page
        .getByRole("button", { name: `Switch to ${theme} theme` })
        .click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await page.evaluate(async () => {
      await Promise.allSettled(
        document
          .getAnimations()
          .filter((animation) => animation.effect?.getTiming().iterations === 1)
          .map((animation) => animation.finished),
      );
    });
    // The layout bar is faint until it is used.
    await page.locator(".layout-bar").hover({ position: { x: 5, y: 26 } });
    await expect(page.locator(".layout-bar")).toHaveCSS("opacity", "1");
    const values = await page.evaluate(() => {
      const rgb = (value: string) =>
        value
          .replace("color(srgb", "")
          .match(/[\d.]+/g)!
          .slice(0, 3)
          .map(Number)
          .map((n) => (value.startsWith("color(") ? n : n / 255));
      const lum = (color: string) =>
        rgb(color).reduce(
          (sum, c, i) =>
            sum +
            [0.2126, 0.7152, 0.0722][i] *
              (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4),
          0,
        );
      const contrast = (a: string, b: string) =>
        (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
      const style = (selector: string) =>
        getComputedStyle(document.querySelector(selector)!);
      return {
        title: contrast(
          style(".project-file-menu h1").color,
          style(".app-header").backgroundColor,
        ),
        secondary: contrast(
          style(".stage-size").color,
          style(".canvas-stage").backgroundColor,
        ),
        dock: contrast(
          style(".layout-stepper button").color,
          style(".layout-bar").backgroundColor,
        ),
        navigation: contrast(
          style(".header-modes button:not(.active)").color,
          style(".header-modes").backgroundColor,
        ),
        control: contrast(
          style(".guide-toggle").borderTopColor,
          style(".canvas-stage").backgroundColor,
        ),
      };
    });
    expect(values.title).toBeGreaterThanOrEqual(4.5);
    expect(values.secondary).toBeGreaterThanOrEqual(4.5);
    expect(values.dock).toBeGreaterThanOrEqual(4.5);
    expect(values.navigation).toBeGreaterThanOrEqual(4.5);
    expect(values.control).toBeGreaterThanOrEqual(3);
  }
});

test("Focus returns to the workspace it came from, by Tab, button and after a reload", async ({
  page,
}) => {
  const before = await snapshot(page);
  const app = page.locator(".app");
  const stage = page.locator(".canvas-stage");
  const toggle = page.getByRole("button", { name: "Toggle focus workspace" });
  for (const mode of ["Studio", "Essentials"]) {
    const name = new RegExp(`workspace-${mode.toLowerCase()}`);
    await choose(page, mode);
    await stage.focus();
    await page.keyboard.press("Tab");
    await expect(app).toHaveClass(/workspace-focus/);
    await stage.focus();
    await page.keyboard.press("Tab");
    await expect(app).toHaveClass(name);
    await toggle.click();
    await expect(app).toHaveClass(/workspace-focus/);
    await toggle.click();
    await expect(app).toHaveClass(name);
    await choose(page, "Focus");
    await page.reload();
    await expect(app).toHaveClass(/workspace-focus/);
    await toggle.click();
    await expect(app).toHaveClass(name);
  }
  // Shift+Tab moves the keyboard focus as everywhere else.
  await stage.focus();
  await page.keyboard.press("Shift+Tab");
  await expect(app).toHaveClass(/workspace-essentials/);
  await expect(stage).not.toBeFocused();
  await page.waitForTimeout(900);
  expect(await snapshot(page)).toEqual(before);
});

test("Escape, Select All and Delete work right after switching workspace, and key combinations are left alone", async ({
  page,
}) => {
  const paper = page.locator('[data-testid="active-paper"]');
  const chosen = page.locator(".asset-tile.chosen");
  await paper.locator(".photo-frame").first().click();
  await page.locator(".asset-tile").first().click();
  await choose(page, "Studio");
  await page.keyboard.press("Escape");
  await expect(paper.locator(".photo-frame.selected")).toHaveCount(0);
  await expect(chosen).toHaveCount(0);
  // An open menu still takes Escape for itself.
  await paper.locator(".photo-frame").first().click();
  await page.getByRole("button", { name: /^Workspace:/ }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(paper.locator(".photo-frame.selected")).toHaveCount(1);

  const before = await snapshot(page);
  await page.locator(".canvas-stage").focus();
  // Option and an arrow swap or move the photo; see swap and arrange.spec.ts.
  for (const key of ["Control+ArrowDown", "Control+Alt+ArrowRight"])
    await page.keyboard.press(key);
  await expect(page.locator(".spread-navigation")).toContainText("Spread 02");
  await page.waitForTimeout(900);
  expect(await snapshot(page)).toEqual(before);

  // The canvas was used last, also after the workspace menu.
  await choose(page, "Essentials");
  const count = await paper.locator(".photo-frame").count();
  await page.keyboard.press("ControlOrMeta+a");
  await expect(paper.locator(".photo-frame.selected")).toHaveCount(count);
  await expect(chosen).toHaveCount(0);
  await page.keyboard.press("Delete");
  await expect(paper.locator(".photo-frame")).toHaveCount(0);
});

test("Help lists the shortcuts of this version", async ({ page }) => {
  await page.getByRole("button", { name: "Help and storage" }).click();
  const help = page.getByRole("dialog");
  await expect(help).toContainText("Keyboard shortcuts");
  await expect(help).toContainText("Download backup");
  // New and Open have no shortcut in the browser.
  await expect(help).not.toContainText("New project");
});

for (const name of ["Essentials", "Studio"])
  test(`${name}: selected photos go on a spread with a button or by dragging`, async ({
    page,
  }) => {
    await choose(page, name);
    const thumbs = page.locator(".spread-thumb");
    const tiles = page.locator(".asset-tile");
    const count = (n: number) => thumbs.nth(n).locator(".photo-frame").count();
    const add = page.getByRole("button", { name: "Add to spread" });
    await thumbs.nth(1).click();
    const [second, third] = [await count(1), await count(2)];
    await expect(add).toHaveCount(0);

    // The button adds all selected photos, as one step.
    await tiles.nth(3).click();
    await tiles.nth(4).click({ modifiers: ["ControlOrMeta"] });
    await add.click();
    await expect(thumbs.nth(1).locator(".photo-frame")).toHaveCount(second + 2);
    await expect(add).toHaveCount(0);
    const undo = page.getByRole("button", { name: "Undo · ⌘Z", exact: true });
    await undo.click();
    await expect(thumbs.nth(1).locator(".photo-frame")).toHaveCount(second);

    // A dragged photo takes the other selected ones along, and the spread opens.
    await tiles.nth(5).click();
    await tiles.nth(6).click({ modifiers: ["ControlOrMeta"] });
    await tiles.nth(5).dragTo(thumbs.nth(2));
    await expect(thumbs.nth(2).locator(".photo-frame")).toHaveCount(third + 2);
    await expect(thumbs.nth(2)).toHaveAttribute("aria-current", "true");
    await expect(page.locator(".drop-target")).toHaveCount(0);

    // On the canvas, next to the photos, it is added.
    await tiles.nth(0).dragTo(page.getByTestId("active-paper"), {
      targetPosition: { x: 4, y: 4 },
    });
    await expect(thumbs.nth(2).locator(".photo-frame")).toHaveCount(third + 3);

    // Escape or a release elsewhere changes nothing, and selects nothing.
    const box = (await tiles.nth(0).boundingBox())!;
    const paper = (await page.getByTestId("active-paper").boundingBox())!;
    for (const cancel of [true, false]) {
      await page.mouse.move(box.x + 20, box.y + 20);
      await page.mouse.down();
      await page.mouse.move(paper.x + 50, paper.y + 50, { steps: 4 });
      await expect(page.locator(".drag-ghost")).toBeVisible();
      await expect(page.locator(".drop-target")).toHaveCount(1);
      if (cancel) await page.keyboard.press("Escape");
      else await page.mouse.move(paper.x + 50, 10, { steps: 2 });
      await expect(page.locator(".drop-target")).toHaveCount(0);
      await page.mouse.up();
      await expect(page.locator(".drag-ghost")).toHaveCount(0);
      await expect(page.locator(".asset-tile.chosen")).toHaveCount(0);
    }
    await expect(thumbs.nth(2).locator(".photo-frame")).toHaveCount(third + 3);

    // What does not fit stays selected.
    await tiles.first().click();
    await page.keyboard.press("ControlOrMeta+a");
    await add.click();
    await expect(thumbs.nth(2).locator(".photo-frame")).toHaveCount(8);
    await expect(page.locator(".toast")).toContainText("of 8 photos added");
    await expect(page.locator(".asset-tile.chosen")).toHaveCount(third + 3);
  });
