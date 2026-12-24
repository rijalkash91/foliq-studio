import { test } from "node:test";
import assert from "node:assert/strict";
import { swipes } from "../src/swipe.ts";

/** One swipe: the fingers get faster, then the Mac lets it glide to a stop. */
const flick = (way = 1, peak = 60) => [
  ...[2, 6, 15, 30, peak].map((d) => d * way),
  ...Array.from({ length: 45 }, (_, i) => peak * way * 0.92 ** (i + 1)),
];
const run = (step: ReturnType<typeof swipes>, deltas: number[], from = 0) =>
  deltas
    .map((deltaX, i) =>
      step({ deltaX, deltaY: 0, shiftKey: false, timeStamp: from + i * 16 }),
    )
    .filter(Boolean);

test("one swipe is one step, whatever its strength", () => {
  for (const peak of [20, 60, 250]) {
    assert.deepEqual(run(swipes(), flick(1, peak)), [1]);
    assert.deepEqual(run(swipes(), flick(-1, peak)), [-1]);
  }
});

test("another swipe counts, also while the first one glides on", () => {
  const step = swipes();
  assert.deepEqual(
    run(step, [...flick().slice(0, 32), ...flick(), ...flick(-1)]),
    [1, 1, -1],
  );
  assert.deepEqual(run(step, flick(-1), 5000), [-1]);
});

test("scrolling up or down and a small slip do nothing", () => {
  const step = swipes();
  assert.deepEqual(run(step, [3, 8, 9, 5]), []);
  for (let i = 0; i < 30; i++)
    assert.equal(
      step({ deltaX: 8, deltaY: 40, shiftKey: false, timeStamp: 900 + i * 16 }),
      0,
    );
});

test("with Shift each turn of the wheel is a step, on either axis", () => {
  const step = swipes();
  const turn = (deltaX: number, deltaY: number, timeStamp: number) =>
    step({ deltaX, deltaY, shiftKey: true, timeStamp });
  assert.equal(turn(0, 4, 0), 1);
  // The rest of the same turn.
  assert.equal(turn(0, 12, 30), 0);
  assert.equal(turn(12, 0, 300), 1);
  assert.equal(turn(0, -100, 700), -1);
});
