import test from "node:test";
import assert from "node:assert/strict";
import { findDirectionalTarget } from "../src/focus.ts";
import type { FooterWidgetBox } from "../src/types.ts";

const boxes: FooterWidgetBox[] = [
  { id: "a", kind: "flow", x: 0, y: 0, width: 8, height: 1 },
  { id: "b", kind: "flow", x: 11, y: 0, width: 8, height: 1 },
  { id: "c", kind: "dedicated", x: 0, y: 1, width: 40, height: 2 },
  { id: "d", kind: "flow", x: 0, y: 3, width: 10, height: 1 },
  { id: "e", kind: "flow", x: 13, y: 3, width: 10, height: 1 },
];

test("left/right navigate within the current row", () => {
  assert.equal(findDirectionalTarget(boxes, "a", "right"), "b");
  assert.equal(findDirectionalTarget(boxes, "b", "left"), "a");
  assert.equal(findDirectionalTarget(boxes, "a", "left"), undefined);
  assert.equal(findDirectionalTarget(boxes, "b", "right"), undefined);
  assert.equal(findDirectionalTarget(boxes, "d", "right"), "e");
});

test("dedicated bands are rows of one", () => {
  assert.equal(findDirectionalTarget(boxes, "c", "left"), undefined);
  assert.equal(findDirectionalTarget(boxes, "c", "right"), undefined);
});

test("up/down move between adjacent rows, preferring horizontal overlap", () => {
  assert.equal(findDirectionalTarget(boxes, "a", "down"), "c");
  assert.equal(findDirectionalTarget(boxes, "b", "down"), "c");
  assert.equal(findDirectionalTarget(boxes, "c", "up"), "b");
  assert.equal(findDirectionalTarget(boxes, "c", "down"), "e");
  assert.equal(findDirectionalTarget(boxes, "e", "up"), "c");
  assert.equal(findDirectionalTarget(boxes, "d", "up"), "c");
  assert.equal(findDirectionalTarget(boxes, "e", "down"), undefined);
});

test("nearest center breaks ties when overlap is equal or absent", () => {
  const noOverlap: FooterWidgetBox[] = [
    { id: "top", kind: "flow", x: 26, y: 0, width: 4, height: 1 },
    { id: "left", kind: "flow", x: 20, y: 1, width: 4, height: 1 },
    { id: "right", kind: "flow", x: 30, y: 1, width: 4, height: 1 },
  ];
  assert.equal(findDirectionalTarget(noOverlap, "top", "down"), "right");
});

test("unknown current id returns undefined", () => {
  assert.equal(findDirectionalTarget(boxes, "missing", "down"), undefined);
});
