import assert from "node:assert/strict";
import { test } from "node:test";
import { fit, settle, wheelFactor, zoomBy } from "../src/zoom.ts";

const paper = { width: 800, height: 400 },
  room = { width: 800, height: 600 };

test("what is below the pointer stays there while zooming", () => {
  // From the middle of the paper, in shares of it, before and after.
  const pointer = { x: 200, y: -100 };
  const one = zoomBy(fit, 2, pointer, paper, room);
  assert.equal(one.scale, 2);
  assert.equal((pointer.x - one.x) / 1600, pointer.x / 800);
  assert.equal((pointer.y - one.y) / 800, pointer.y / 400);
  const from = { x: pointer.x - one.x, y: pointer.y - one.y };
  const two = zoomBy(one, 1.5, from, paper, room);
  assert.ok(Math.abs((pointer.x - two.x) / 2400 - from.x / 1600) < 1e-9);
  assert.ok(Math.abs((pointer.y - two.y) / 1200 - from.y / 800) < 1e-9);
});

test("the paper never leaves its room, and almost Fit is Fit", () => {
  assert.deepEqual(settle({ scale: 2, x: 9999, y: -9999 }, paper, room), {
    scale: 2,
    x: 400,
    y: -100,
  });
  // Lower than its room: in the middle, or at the top.
  const low = { scale: 1.25, x: 0, y: 70 };
  assert.equal(settle(low, paper, room).y, 0);
  assert.equal(settle(low, paper, room, true).y, -50);
  assert.deepEqual(settle({ scale: 1.01, x: 5, y: 5 }, paper, room), fit);
  assert.deepEqual(
    zoomBy({ scale: 1.5, x: 200, y: 0 }, 0.1, { x: 90, y: 9 }, paper, room),
    fit,
  );
  assert.equal(zoomBy(fit, 1000, { x: 0, y: 0 }, paper, room).scale, 6);
});

test("one notch of a wheel zooms a little, and back the same", () => {
  assert.ok(wheelFactor(-120) > 1.2 && wheelFactor(-120) < 1.35);
  assert.ok(Math.abs(wheelFactor(-120) * wheelFactor(120) - 1) < 1e-9);
});
