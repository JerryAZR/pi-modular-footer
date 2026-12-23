import test from "node:test";
import assert from "node:assert/strict";
import { visibleWidth } from "@earendil-works/pi-tui";
import { DEFAULT_SEPARATOR, layoutFooter } from "../src/layout.ts";

test("flow widgets pack with separators and dedicated widgets follow", () => {
  const result = layoutFooter({
    width: 40,
    flow: [
      { id: "model", kind: "flow", content: ["model: x"] },
      { id: "git", kind: "flow", content: ["git: main"] },
    ],
    dedicated: [
      { id: "agents", kind: "dedicated", content: ["agents: one", "agents: two"] },
    ],
    separator: DEFAULT_SEPARATOR,
  });

  assert.equal(result.lines[0]?.trimEnd(), "model: x │ git: main");
  assert.equal(result.lines[1]?.trimEnd(), "agents: one");
  assert.equal(result.lines[2]?.trimEnd(), "agents: two");
  assert.equal(result.boxes.length, 3);
  assert.deepEqual(result.boxes[0], { id: "model", kind: "flow", x: 0, y: 0, width: 8, height: 1 });
  assert.deepEqual(result.boxes[1], { id: "git", kind: "flow", x: 11, y: 0, width: 9, height: 1 });
  assert.deepEqual(result.boxes[2], { id: "agents", kind: "dedicated", x: 0, y: 1, width: 40, height: 2 });
});

test("flow widgets wrap when the next widget does not fit", () => {
  const result = layoutFooter({
    width: 12,
    flow: [
      { id: "a", kind: "flow", content: ["model: x"] },
      { id: "b", kind: "flow", content: ["git: main"] },
    ],
    dedicated: [],
    separator: DEFAULT_SEPARATOR,
  });

  assert.equal(result.lines[0]?.trimEnd(), "model: x");
  assert.equal(result.lines[1]?.trimEnd(), "git: main");
  assert.equal(result.boxes[0]?.y, 0);
  assert.equal(result.boxes[1]?.y, 1);
});

test("flow rows support multi-line items without assuming height 1", () => {
  const result = layoutFooter({
    width: 20,
    flow: [
      { id: "a", kind: "flow", content: ["A1", "A2"] },
      { id: "b", kind: "flow", content: ["B1"] },
    ],
    dedicated: [],
    separator: " | ",
  });

  assert.equal(result.lines[0]?.trimEnd(), "A1 | B1");
  assert.equal(result.lines[1]?.trimEnd(), "A2");
  assert.equal(result.boxes[0]?.height, 2);
  assert.equal(result.boxes[1]?.height, 1);
});

test("non-finite and non-positive widths produce empty layouts", () => {
  for (const width of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
    const result = layoutFooter({
      width,
      flow: [{ id: "a", kind: "flow", content: ["A"] }],
      dedicated: [{ id: "b", kind: "dedicated", content: ["B"] }],
      separator: DEFAULT_SEPARATOR,
    });
    assert.deepEqual(result, { lines: [], boxes: [] });
  }
});

test("styled and wide content is measured/truncated by visible width", () => {
  const red = "\x1b[31m";
  const reset = "\x1b[0m";
  const result = layoutFooter({
    width: 7,
    flow: [
      { id: "wide", kind: "flow", content: [`${red}你好世界${reset}`] },
    ],
    dedicated: [],
    separator: DEFAULT_SEPARATOR,
  });

  assert.equal(result.lines.length, 1);
  assert.equal(visibleWidth(result.lines[0] ?? ""), 7);
  assert.ok(result.lines[0]?.includes(red));
});
