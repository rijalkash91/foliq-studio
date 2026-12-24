import { test, expect } from "@playwright/test";
import type { Page } from "@playwright/test";

const tabs = (page: Page) =>
  page.getByRole("navigation", { name: "Main navigation" });
const dock = (page: Page) =>
  page.getByRole("group", { name: "Layout controls" });
const spreads = (page: Page) =>
  page.locator(".spread-navigation strong").innerText();

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByRole("heading", { name: "A day to remember" }).waitFor();
  await expect(page.locator(".save-status")).toHaveText("All changes saved");
});

test("the top navigation is the only main navigation and reaches every view", async ({
  page,
}) => {
  await expect(page.locator(".sidebar")).toHaveCount(0);
  await expect(page.getByRole("navigation")).toHaveCount(1);
  await expect(tabs(page).getByRole("button")).toHaveText([
    "Editor",
    "Storyboard",
    /^Preflight\d+$/,
    "Retouch",
  ]);
  for (const [tab, content] of [
    ["Storyboard", page.getByLabel("Storyboard columns")],
    ["Preflight", page.locator(".finding-group").first()],
    ["Retouch", page.getByRole("button", { name: "Export CSV" })],
    ["Editor", page.getByTestId("active-paper")],
  ] as const) {
    const button = tabs(page).getByRole("button", { name: tab, exact: true });
    await button.click();
    await expect(content).toBeVisible();
    await expect(tabs(page).locator('[aria-current="page"]')).toHaveCount(1);
    await expect(button).toHaveAttribute("aria-current", "page");
  }
});

test("layouts, auto design and preview work from the editor toolbars in every workspace", async ({
  page,
}) => {
  for (const workspace of ["Essentials", "Studio", "Focus"]) {
    await page.getByRole("button", { name: /^Workspace:/ }).click();
    await page
      .getByRole("menuitemradio", { name: new RegExp(workspace, "i") })
      .click();
    await dock(page).getByRole("button", { name: "All layouts" }).click();
    await expect(page.getByRole("dialog")).toContainText(
      "A place for every moment",
    );
    await page.keyboard.press("Escape");

    const auto = dock(page).getByRole("button", { name: "Auto design" });
    await expect(auto).toBeEnabled();
    const preview = page.getByRole("button", { name: "Preview", exact: true });
    await preview.click();
    await expect(preview).toHaveAttribute("aria-pressed", "true");
    await expect(auto).toBeDisabled();
    await expect(page.locator(".interactive")).toHaveCount(0);
    await preview.click();
    await expect(page.locator(".interactive")).toHaveCount(1);
  }
  await page
    .locator("input[type=file]")
    .first()
    .setInputFiles("public/demo/together.jpg");
  await expect(page.locator(".toast")).toContainText("1 photo imported");
  expect(await spreads(page)).toContain("/ 6");
  await dock(page).getByRole("button", { name: "Auto design" }).click();
  await expect(page.locator(".spread-navigation strong")).toContainText(
    // New spreads go before the closing page.
    "06 / 7",
  );
  await page.getByRole("button", { name: "Undo · ⌘Z" }).click();
  await expect(page.locator(".spread-navigation strong")).toContainText("/ 6");
});

test("album settings and help stay reachable without the sidebar", async ({
  page,
}) => {
  const menu = page.getByLabel("Project menu", { exact: true });
  await menu.click();
  await expect(page.getByRole("menuitem")).toHaveText([
    "New album",
    "Open portable project",
    "Download backup",
    "Album settings",
  ]);
  await page.getByRole("menuitem", { name: "Album settings" }).click();
  await expect(
    page.getByRole("dialog", { name: "Album settings" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  for (const view of ["Editor", "Retouch"]) {
    await tabs(page).getByRole("button", { name: view, exact: true }).click();
    await page.getByRole("button", { name: "Help and storage" }).click();
    await expect(page.getByRole("dialog")).toContainText("STUDIO ALPHA");
    await page.keyboard.press("Escape");
  }
});

test("the header and toolbars fit the smallest desktop window", async ({
  page,
}) => {
  await page.setViewportSize({ width: 900, height: 700 });
  for (const workspace of ["Essentials", "Studio", "Focus"]) {
    await page.getByRole("button", { name: /^Workspace:/ }).click();
    await page
      .getByRole("menuitemradio", { name: new RegExp(workspace, "i") })
      .click();
    for (const bar of [".app-header", ".canvas-caption", ".layout-bar"]) {
      const overflow = await page
        .locator(bar)
        .evaluate((element) => element.scrollWidth - element.clientWidth);
      expect(overflow, `${workspace} ${bar}`).toBeLessThanOrEqual(0);
    }
    for (const name of [
      "Retouch",
      "Help and storage",
      "Sort photos",
      "Auto design",
    ])
      await expect(
        page.getByRole("button", { name, exact: true }),
      ).toBeInViewport({ ratio: 1 });
  }
});

test("the Export menu offers print only in the Mac app, and works with the keyboard", async ({
  page,
}) => {
  const button = page.getByRole("button", { name: "Export", exact: true });
  await button.click();
  await expect(
    page.getByRole("menuitem", { name: /for Print/ }),
  ).toBeDisabled();
  await expect(page.getByRole("menuitem", { name: /for Proof/ })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(button).toBeFocused();
  await button.click();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toContainText("Screen proof");
});

test("a swipe or Shift with the wheel over the canvas changes the spread", async ({
  page,
}) => {
  const at = (n: number) =>
    expect(page.locator(".spread-navigation strong")).toHaveText(
      `Spread 0${n} / 6`,
    );
  const box = (await page.locator(".canvas-wrap").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  // At once: sent one by one, a busy computer can turn them into several swipes.
  const swipe = async (dx: number) => {
    await page.locator(".canvas-wrap").evaluate((wrap, dx) => {
      for (const part of [0.1, 0.3, 0.4, 0.2])
        wrap.firstElementChild!.dispatchEvent(
          new WheelEvent("wheel", {
            deltaX: dx * part,
            bubbles: true,
            cancelable: true,
          }),
        );
    }, dx);
    await page.waitForTimeout(300);
  };
  await page.locator(".spread-thumb").first().click();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await at(1);
  await swipe(200);
  await at(2);
  await swipe(200);
  await at(3);
  await swipe(-200);
  await at(2);
  await page.mouse.wheel(0, 300);
  await page.waitForTimeout(300);
  await at(2);
  await page.keyboard.down("Shift");
  await page.mouse.wheel(0, 100);
  await at(3);
  await page.waitForTimeout(300);
  await page.mouse.wheel(0, -100);
  await at(2);
  await page.waitForTimeout(300);
  await page.keyboard.up("Shift");
  // Nothing before the first one. It works in Preview and after another view.
  await swipe(-200);
  await swipe(-200);
  await at(1);
  await tabs(page).getByRole("button", { name: "Retouch" }).click();
  await tabs(page).getByRole("button", { name: "Editor" }).click();
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await swipe(200);
  await at(2);
  await page.keyboard.press("Escape");
  // Not while a photo is dragged.
  const photo = page.locator(".active-paper .photo-frame").first();
  await photo.hover();
  await page.mouse.down();
  await swipe(200);
  await at(2);
  await page.mouse.up();
});
