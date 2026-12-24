import { test } from "node:test";
import assert from "node:assert/strict";
import { moveItems } from "../src/order.ts";

const items = [..."abcde"].map((id) => ({ id }));
const order = (ids: string, before?: string) =>
  moveItems(items, [...ids], before)
    ?.map((item) => item.id)
    .join("");

test("an item moves in front of another one or to the end", () => {
  assert.equal(order("a", "c"), "bacde");
  assert.equal(order("d", "a"), "dabce");
  assert.equal(order("b"), "acdeb");
});

test("several items move together and keep their order", () => {
  assert.equal(order("db", "a"), "bdace");
  assert.equal(order("ac"), "bdeac");
  // In front of one of themselves: they gather there.
  assert.equal(order("bd", "d"), "acbde");
});

test("a move that changes nothing is no move", () => {
  assert.equal(order("b", "b"), undefined);
  assert.equal(order("b", "c"), undefined);
  assert.equal(order("e"), undefined);
  assert.equal(order("abcde", "c"), undefined);
  assert.equal(items.map((i) => i.id).join(""), "abcde");
});
