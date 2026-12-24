import { test } from "node:test";
import assert from "node:assert/strict";
import { moveRect, overlaps, resizeRect } from "../src/arrange.ts";

const paper = {
  fold: "avoid" as const,
  safeZone: 0.24,
  pageWidth: 12,
  pageHeight: 12,
};
const rect = { x: 0.1, y: 0.2, width: 0.2, height: 0.4 };
const near = (a: object, b: object) => {
  for (const [key, value] of Object.entries(b))
    assert.ok(
      Math.abs((a as Record<string, number>)[key] - value) < 1e-9,
      `${key}: ${(a as Record<string, number>)[key]} is not ${value}`,
    );
};
const move = (x: number, y: number, side = "spread", more = {}) =>
  moveRect(rect, { x, y }, [], side as "spread", { ...paper, ...more }).rect;

test("a frame goes anywhere on the paper, but not off it", () => {
  near(move(0.05, -0.1), { x: 0.15, y: 0.1, width: 0.2, height: 0.4 });
  near(move(-1, -1), { x: 0, y: 0 });
  near(move(1, 1), { x: 0.8, y: 0.6 });
});

test("a frame does not cross the fold, unless the album allows it", () => {
  near(move(0.25, 0), { x: 0.3 });
  near(move(0.35, 0), { x: 0.5 });
  near(move(0.25, 0, "spread", { fold: "across" }), { x: 0.35 });
  // One that is wider than a page has nowhere else to go.
  const wide = { x: 0.1, y: 0, width: 0.7, height: 1 };
  near(moveRect(wide, { x: 0.05, y: 0 }, [], "spread", paper).rect, {
    x: 0.15,
  });
});

test("a cover page keeps its photos", () => {
  near(move(-1, 0, "opening"), { x: 0.5 });
  near(move(1, 0, "closing"), { x: 0.3 });
});

test("a moved frame lines up with another one and with the page", () => {
  const other = { x: 0.6, y: 0.23, width: 0.1, height: 0.1 };
  const pull = { x: 0.01, y: 0.01 };
  const up = moveRect(rect, { x: 0, y: 0.025 }, [other], "spread", paper, pull);
  near(up.rect, { y: 0.23 });
  assert.equal(up.lines.y, 0.23);
  const middle = moveRect(
    rect,
    { x: 0.055, y: 0.105 },
    [],
    "spread",
    paper,
    pull,
  );
  near(middle.rect, { x: 0.15, y: 0.3 });
  assert.deepEqual(middle.lines, { x: 0.25, y: 0.5 });
});

const resize = (
  x: -1 | 0 | 1,
  y: -1 | 0 | 1,
  dx: number,
  dy: number,
  shape = false,
) =>
  resizeRect(
    rect,
    { x, y },
    { x: dx, y: dy },
    [],
    "spread",
    paper,
    undefined,
    shape,
  ).rect;

test("a side or a corner moves and the others stay", () => {
  near(resize(1, 0, 0.1, 0.3), { x: 0.1, y: 0.2, width: 0.3, height: 0.4 });
  near(resize(-1, 0, 0.05, 0), { x: 0.15, width: 0.15, height: 0.4 });
  near(resize(-1, -1, -0.05, -0.1), {
    x: 0.05,
    y: 0.1,
    width: 0.25,
    height: 0.5,
  });
  near(resize(0, 1, 0.3, 0.1), { x: 0.1, y: 0.2, width: 0.2, height: 0.5 });
});

test("resizing stops at the paper, the fold and a smallest size", () => {
  near(resize(1, 1, 1, 1), { width: 0.4, height: 0.8 });
  near(resize(-1, -1, -1, -1), { x: 0, y: 0, width: 0.3, height: 0.6 });
  near(resize(1, 1, -1, -1), { x: 0.1, y: 0.2, width: 0.05, height: 0.08 });
  near(resize(-1, 0, 1, 0), { x: 0.25, width: 0.05 });
});

test("a corner can keep the shape", () => {
  for (const [x, y, dx, dy] of [
    [1, 1, 0.1, 0],
    [-1, -1, 0, -0.1],
    [1, -1, 1, -1],
    [-1, 1, 0.05, 0],
  ] as const) {
    const next = resize(x, y, dx, dy, true);
    near({ ratio: next.width / next.height }, { ratio: 0.5 });
    assert.ok(next.x >= 0 && next.y >= 0 && next.x + next.width <= 0.5 + 1e-9);
    near(
      { x: x < 0 ? next.x + next.width : next.x },
      { x: x < 0 ? rect.x + rect.width : rect.x },
    );
  }
});

test("frames that only touch do not overlap", () => {
  assert.equal(overlaps(rect, { ...rect, x: 0.3 }), false);
  assert.equal(overlaps(rect, { ...rect, x: 0.29 }), true);
});
