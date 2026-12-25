import assert from "node:assert/strict";
import test from "node:test";
import {
  beside,
  boxBetween,
  marquee,
  pick,
  pickFor,
  touches,
} from "../src/selection.ts";

const order = ["a", "b", "c", "d", "e"];
const none = { metaKey: false, ctrlKey: false, shiftKey: false };

test("a plain click selects one, Command adds and removes", () => {
  let now = pick(order, { ids: ["a", "b"], anchor: "a" }, "c", "only");
  assert.deepEqual(now, { ids: ["c"], anchor: "c" });
  now = pick(order, now, "e", "toggle");
  assert.deepEqual(now, { ids: ["c", "e"], anchor: "e" });
  now = pick(order, now, "c", "toggle");
  assert.deepEqual(now, { ids: ["e"], anchor: "c" });
});

test("a range keeps its anchor in both directions", () => {
  let now = pick(order, { ids: ["c"], anchor: "c" }, "e", "range");
  assert.deepEqual(now, { ids: ["c", "d", "e"], anchor: "c" });
  now = pick(order, now, "a", "range");
  assert.deepEqual(now, { ids: ["a", "b", "c"], anchor: "c" });
  // The anchor is hidden by a search, or gone.
  now = pick(["a", "b"], now, "b", "range");
  assert.deepEqual(now, { ids: ["b"], anchor: "b" });
});

test("Control toggles only where it does not ask for a menu", () => {
  assert.equal(pickFor(none, true), "only");
  assert.equal(pickFor({ ...none, metaKey: true }, true), "toggle");
  assert.equal(pickFor({ ...none, ctrlKey: true }, true), "only");
  assert.equal(pickFor({ ...none, ctrlKey: true }, false), "toggle");
  assert.equal(
    pickFor({ ...none, shiftKey: true, metaKey: true }, true),
    "range",
  );
});

test("arrows go through a grid, also to a shorter last row", () => {
  // Three in a row, five in all.
  const boxes = order.map((_, i) => {
    const left = (i % 3) * 50,
      top = Math.floor(i / 3) * 50;
    return { left, top, right: left + 40, bottom: top + 40 };
  });
  assert.equal(beside(boxes, 0, "left"), undefined);
  assert.equal(beside(boxes, 2, "right"), 3);
  assert.equal(beside(boxes, 4, "right"), undefined);
  assert.equal(beside(boxes, 1, "down"), 4);
  assert.equal(beside(boxes, 2, "down"), 4);
  assert.equal(beside(boxes, 3, "up"), 0);
  assert.equal(beside(boxes, 1, "up"), undefined);
});

test("a marquee starts from what was selected before it", () => {
  assert.deepEqual(marquee(["a", "b"], ["b", "c"], "only"), ["b", "c"]);
  assert.deepEqual(marquee(["a", "b"], ["b", "c"], "range"), ["a", "b", "c"]);
  assert.deepEqual(marquee(["a", "b"], ["b", "c"], "toggle"), ["a", "c"]);
  assert.deepEqual(marquee(["a"], [], "toggle"), ["a"]);
  assert.deepEqual(marquee(["a"], [], "only"), []);
});

test("a marquee takes what it touches, drawn in any direction", () => {
  const item = { left: 10, top: 10, right: 20, bottom: 20 };
  for (const [a, b] of [
    [
      { x: 0, y: 0 },
      { x: 11, y: 11 },
    ],
    [
      { x: 30, y: 30 },
      { x: 19, y: 19 },
    ],
    [
      { x: 30, y: 0 },
      { x: 19, y: 11 },
    ],
  ]) {
    assert.ok(touches(boxBetween(a, b), item));
    assert.ok(touches(boxBetween(b, a), item));
  }
  // Beside it, and only up to its edge.
  assert.ok(!touches(boxBetween({ x: 0, y: 0 }, { x: 10, y: 30 }), item));
});
