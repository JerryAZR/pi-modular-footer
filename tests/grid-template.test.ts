import test from "node:test";
import assert from "node:assert/strict";
import { FakeEvents, KEYS, createFakePi, setupExtensionHarness } from "./helpers/host-harness.ts";
import { createFooterGridWidget } from "../src/templates/grid.ts";
import { createVerticalListWidget } from "../src/templates/vertical-list.ts";

const wait = () => new Promise<void>((resolve) => setTimeout(resolve, 5));
const stripAnsi = (text: string) => text.replace(/\x1b\[[0-9;]*m/g, "");
const renderedLines = (lines: string[] | undefined) =>
  (lines ?? []).map((line) => stripAnsi(line).trimEnd());

async function renderAfterWidth(env: ReturnType<typeof setupExtensionHarness>, width: number): Promise<string[]> {
  env.render(width);
  await wait();
  return env.render(width);
}

test("grid template renders title, tree guides, blank markers unfocused, and filled marker focused", async () => {
  const fakePi = createFakePi(new FakeEvents());
  const env = setupExtensionHarness();
  const selected: string[] = [];
  const activated: string[] = [];

  const grid = createFooterGridWidget(fakePi.pi, {
    title: "Run",
    items: ["A", "B", "C", "D"],
    key: (item) => item,
    renderItem: (item) => item,
    columns: 2,
    minCellWidth: 8,
    gap: 2,
    onSelectionChange: (item) => selected.push(item),
    onActivate: (item) => activated.push(item),
  });

  await fakePi.emit("session_start", {}, env.ctx);
  let lines = renderedLines(await renderAfterWidth(env, 21));
  assert.equal(lines.length, 3);
  assert.equal(lines[0], "Run");
  assert.ok(lines[1]?.startsWith("├─ "));
  assert.ok(lines[2]?.startsWith("└─ "));
  assert.ok(lines.every((line) => !line.includes("▶")));

  env.send(KEYS.altDown);
  lines = renderedLines(env.render(21));
  assert.ok(lines[1]?.includes("├─ ▶ A"));
  assert.ok(!lines[1]?.includes("▶ B"));
  assert.ok(!lines[2]?.includes("▶"));

  env.send(KEYS.right);
  lines = renderedLines(env.render(21));
  assert.ok(lines[1]?.includes("▶ B"));
  assert.ok(!lines[1]?.includes("▶ A"));
  assert.deepEqual(selected, ["B"]);

  // Boundary: Right on the last cell declines and keeps selection.
  env.send(KEYS.down);
  assert.equal(grid.getSelected(), "D");
  env.send(KEYS.right);
  assert.equal(grid.getSelected(), "D");

  // Left at column 0 declines to host.
  env.send(KEYS.left);
  assert.equal(grid.getSelected(), "C");
  env.send(KEYS.left);
  assert.equal(grid.getSelected(), "C");

  env.send(KEYS.space);
  env.send("\r");
  assert.deepEqual(activated, ["C", "C"]);

  // Focus away: all markers blank; hidden cursor restored on refocus.
  env.send(KEYS.escape);
  lines = renderedLines(env.render(21));
  assert.ok(lines.every((line) => !line.includes("▶")));
  env.send(KEYS.altDown);
  lines = renderedLines(env.render(21));
  assert.ok(lines[2]?.includes("└─ ▶ C"));
  await fakePi.emit("session_shutdown", {});
});

test("grid without title renders a full-width top cap line", async () => {
  const fakePi = createFakePi(new FakeEvents());
  const env = setupExtensionHarness();

  createFooterGridWidget(fakePi.pi, {
    items: ["A", "B", "C"],
    renderItem: (item) => item,
    columns: 2,
    minCellWidth: 8,
    gap: 2,
  });

  await fakePi.emit("session_start", {}, env.ctx);
  const lines = renderedLines(await renderAfterWidth(env, 20));
  assert.equal(lines[0], "┌" + "─".repeat(19));
  assert.ok(lines[1]?.startsWith("├─ "));
  assert.ok(lines[2]?.startsWith("└─ "));
  await fakePi.emit("session_shutdown", {});
});

test("grid reflows equal-width columns on width change while preserving selection", async () => {
  const fakePi = createFakePi(new FakeEvents());
  const env = setupExtensionHarness();

  const grid = createFooterGridWidget(fakePi.pi, {
    title: "Tasks",
    items: ["a", "b", "c", "d", "e"],
    key: (item) => item,
    renderItem: (item) => item,
    minCellWidth: 8,
    gap: 2,
  });

  await fakePi.emit("session_start", {}, env.ctx);
  let lines = renderedLines(await renderAfterWidth(env, 40));
  assert.equal(lines.length, 3); // title + 2 rows (3 columns)

  env.send(KEYS.altDown);
  env.send(KEYS.down); // select d (index 3)
  assert.equal(grid.getSelected(), "d");

  lines = renderedLines(await renderAfterWidth(env, 20));
  assert.equal(lines.length, 6); // title + 5 single-column rows
  assert.ok(lines.some((line) => line.includes("▶ d")));
  assert.equal(grid.getSelected(), "d");

  env.send(KEYS.up);
  assert.equal(grid.getSelected(), "c");
  env.send(KEYS.down);
  assert.equal(grid.getSelected(), "d");
  await fakePi.emit("session_shutdown", {});
});

test("grid Down from a full row clamps to the last cell of a partial next row", async () => {
  const fakePi = createFakePi(new FakeEvents());
  const env = setupExtensionHarness();

  const grid = createFooterGridWidget(fakePi.pi, {
    title: "Tasks",
    items: ["a", "b", "c", "d", "e"],
    key: (item) => item,
    renderItem: (item) => item,
    minCellWidth: 8,
    gap: 2,
  });

  await fakePi.emit("session_start", {}, env.ctx);
  await renderAfterWidth(env, 40); // 3 columns: row0 a b c; row1 d e
  env.send(KEYS.altDown);
  env.send(KEYS.right);
  env.send(KEYS.right); // select c (column 2, second-last row)
  assert.equal(grid.getSelected(), "c");

  env.send(KEYS.down);
  assert.equal(grid.getSelected(), "e"); // clamps to last cell of partial last row
  const lines = renderedLines(env.render(40));
  assert.ok(lines.some((line) => line.includes("└─ ") && line.includes("▶ e")));

  env.send(KEYS.down); // last row: no row below, decline
  assert.equal(grid.getSelected(), "e");
  await fakePi.emit("session_shutdown", {});
});

test("grid renders undefined items instead of treating them as end-of-row", async () => {
  const fakePi = createFakePi(new FakeEvents());
  const env = setupExtensionHarness();
  const activated: number[] = [];

  const grid = createFooterGridWidget<undefined>(fakePi.pi, {
    title: "Nil",
    items: [undefined, undefined],
    key: (_item, index) => `k${index}`,
    renderItem: (item, index) => (item === undefined ? `nil-${index}` : item),
    columns: 2,
    onActivate: (_item, index) => activated.push(index),
  });

  await fakePi.emit("session_start", {}, env.ctx);
  const lines = renderedLines(await renderAfterWidth(env, 30));
  assert.ok(lines[1]?.includes("nil-0"));
  assert.ok(lines[1]?.includes("nil-1"));
  assert.equal(grid.getItems().length, 2);

  env.send(KEYS.altDown);
  env.send(KEYS.right);
  assert.equal(grid.getSelectedIndex(), 1);
  env.send(KEYS.space);
  assert.deepEqual(activated, [1]);
  await fakePi.emit("session_shutdown", {});
});

test("grid clamps explicit columns to available width", async () => {
  const fakePi = createFakePi(new FakeEvents());
  const env = setupExtensionHarness();

  createFooterGridWidget(fakePi.pi, {
    title: "Tasks",
    items: ["a", "b", "c", "d"],
    renderItem: (item) => item,
    columns: 4,
    gap: 2,
  });

  await fakePi.emit("session_start", {}, env.ctx);
  // width 16 => usable 13; with 2-col marker slot + gap 2 only 3 columns fit.
  const lines = renderedLines(await renderAfterWidth(env, 16));
  assert.equal(lines.length, 3);
  assert.ok(lines[1]?.includes("a") && lines[1]?.includes("b") && lines[1]?.includes("c"));
  assert.ok(lines[2]?.startsWith("└─ ") && lines[2]?.includes("d"));
  await fakePi.emit("session_shutdown", {});
});

test("vertical list windows rows with hidden counts in the header", async () => {
  const fakePi = createFakePi(new FakeEvents());
  const env = setupExtensionHarness();
  const items = Array.from({ length: 9 }, (_, index) => `r${index + 1}`);

  const list = createVerticalListWidget(fakePi.pi, {
    title: "Run",
    items,
    key: (item) => item,
    renderItem: (item) => item,
    maxRows: 4,
  });

  await fakePi.emit("session_start", {}, env.ctx);
  let lines = renderedLines(await renderAfterWidth(env, 30));
  assert.equal(lines.length, 5);
  assert.equal(lines[0], "Run  ↓ +5");
  assert.equal(lines[1], "├─   r1");
  assert.equal(lines[4], "├─   r4");

  env.send(KEYS.altDown);
  lines = renderedLines(env.render(30));
  assert.equal(lines[0], "Run  ↓ +5");
  assert.equal(lines[1], "├─ ▶ r1");

  for (let index = 0; index < 4; index++) env.send(KEYS.down);
  assert.equal(list.getSelected(), "r5");
  lines = renderedLines(env.render(30));
  assert.equal(lines[0], "Run  ↑ +1 ↓ +4");
  assert.equal(lines[1], "├─   r2");
  assert.equal(lines[4], "├─ ▶ r5");

  assert.equal(list.selectKey("r9"), true);
  lines = renderedLines(env.render(30));
  assert.equal(lines[0], "Run  ↑ +5");
  assert.equal(lines[1], "├─   r6");
  assert.equal(lines[4], "└─ ▶ r9");

  env.send(KEYS.escape);
  lines = renderedLines(env.render(30));
  assert.equal(lines[0], "Run  ↑ +5");
  assert.equal(lines[4], "└─   r9");
  assert.ok(lines.every((line) => !line.includes("▶")));
  await fakePi.emit("session_shutdown", {});
});

test("grid windows multi-column rows and clamps on width reflow and setItems", async () => {
  const fakePi = createFakePi(new FakeEvents());
  const env = setupExtensionHarness();

  const grid = createFooterGridWidget(fakePi.pi, {
    title: "Tasks",
    items: ["a", "b", "c", "d", "e", "f", "g", "h", "i"],
    key: (item) => item,
    renderItem: (item) => item,
    minCellWidth: 8,
    gap: 2,
    maxRows: 2,
  });

  await fakePi.emit("session_start", {}, env.ctx);
  let lines = renderedLines(await renderAfterWidth(env, 40));
  assert.equal(lines.length, 3);
  assert.equal(lines[0], "Tasks  ↓ +1");
  assert.ok(lines[2]?.startsWith("├─   d"));

  env.send(KEYS.altDown);
  env.send(KEYS.down);
  env.send(KEYS.down);
  assert.equal(grid.getSelected(), "g");
  lines = renderedLines(env.render(40));
  assert.equal(lines[0], "Tasks  ↑ +1");
  assert.ok(lines[2]?.includes("└─ ▶ g"));

  lines = renderedLines(await renderAfterWidth(env, 20));
  assert.equal(lines.length, 3);
  assert.equal(lines[0], "Tasks  ↑ +5 ↓ +2");
  assert.equal(lines[1]?.trimEnd(), "├─   f");
  assert.equal(lines[2], "├─ ▶ g");

  lines = renderedLines(await renderAfterWidth(env, 40));
  assert.equal(lines[0], "Tasks  ↑ +1");
  assert.ok(lines[2]?.includes("└─ ▶ g"));

  grid.setItems(["a", "b", "c", "d", "e"]);
  assert.equal(grid.getSelected(), "e");
  lines = renderedLines(env.render(40));
  assert.equal(lines.length, 3);
  assert.equal(lines[0], "Tasks");
  assert.ok(lines[2]?.startsWith("└─ "));
  assert.ok(lines[2]?.includes("▶ e"));

  grid.setItems(["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l"]);
  assert.equal(grid.getSelected(), "e");
  lines = renderedLines(env.render(40));
  assert.equal(lines.length, 3);
  assert.equal(lines[0], "Tasks  ↓ +2");
  assert.ok(lines[2]?.includes("▶ e"));
  await fakePi.emit("session_shutdown", {});
});

test("grid cap line carries hidden counts when windowed without a title", async () => {
  const fakePi = createFakePi(new FakeEvents());
  const env = setupExtensionHarness();

  createVerticalListWidget(fakePi.pi, {
    items: ["a", "b", "c"],
    renderItem: (item) => item,
    maxRows: 1,
  });

  await fakePi.emit("session_start", {}, env.ctx);
  let lines = renderedLines(await renderAfterWidth(env, 12));
  assert.equal(lines.length, 2);
  assert.equal(lines[0], "┌────── ↓ +2");
  assert.equal(lines[1], "├─   a");

  env.send(KEYS.altDown);
  env.send(KEYS.down);
  lines = renderedLines(env.render(12));
  assert.equal(lines[0], "┌─ ↑ +1 ↓ +1");
  assert.equal(lines[1], "├─ ▶ b");

  env.send(KEYS.down);
  lines = renderedLines(env.render(12));
  assert.equal(lines[0], "┌────── ↑ +2");
  assert.equal(lines[1], "└─ ▶ c");
  await fakePi.emit("session_shutdown", {});
});

test("vertical list scrolls the window back upward", async () => {
  const fakePi = createFakePi(new FakeEvents());
  const env = setupExtensionHarness();
  const items = Array.from({ length: 9 }, (_, index) => `r${index + 1}`);

  const list = createVerticalListWidget(fakePi.pi, {
    title: "Run",
    items,
    key: (item) => item,
    renderItem: (item) => item,
    maxRows: 4,
  });

  await fakePi.emit("session_start", {}, env.ctx);
  await renderAfterWidth(env, 30);
  assert.equal(list.selectKey("r9"), true);
  assert.equal(renderedLines(env.render(30))[0], "Run  ↑ +5");

  env.send(KEYS.altDown);
  for (let index = 0; index < 4; index++) env.send(KEYS.up);
  assert.equal(list.getSelected(), "r5");
  const lines = renderedLines(env.render(30));
  assert.equal(lines[0], "Run  ↑ +4 ↓ +1");
  assert.equal(lines[1], "├─ ▶ r5");
  assert.equal(lines[4], "├─   r8");
  await fakePi.emit("session_shutdown", {});
});

test("windowed maxRows clamps invalid values and leaves larger limits unlimited in effect", async () => {
  const cases: Array<[number, string, number]> = [
    [0, "Run  ↓ +3", 2],
    [-2, "Run  ↓ +3", 2],
    [2.9, "Run  ↓ +2", 3],
    [Number.NaN, "Run  ↓ +3", 2],
    [Number.POSITIVE_INFINITY, "Run  ↓ +3", 2],
    [10, "Run", 5],
  ];
  for (const [maxRows, expectedHeader, expectedLines] of cases) {
    const fakePi = createFakePi(new FakeEvents());
    const env = setupExtensionHarness();
    createVerticalListWidget(fakePi.pi, {
      title: "Run",
      items: ["a", "b", "c", "d"],
      renderItem: (item) => item,
      maxRows,
    });
    await fakePi.emit("session_start", {}, env.ctx);
    const lines = renderedLines(await renderAfterWidth(env, 30));
    assert.equal(lines[0], expectedHeader);
    assert.equal(lines.length, expectedLines);
    await fakePi.emit("session_shutdown", {});
  }
});

test("windowed header reserves indicator space and truncates at narrow widths", async () => {
  const fakePi = createFakePi(new FakeEvents());
  const env = setupExtensionHarness();

  createVerticalListWidget(fakePi.pi, {
    title: "LongTitle",
    items: ["a", "b", "c"],
    renderItem: (item) => item,
    maxRows: 1,
  });

  await fakePi.emit("session_start", {}, env.ctx);
  let lines = renderedLines(await renderAfterWidth(env, 8));
  assert.equal(lines[0], "..  ↓ +2");
  lines = renderedLines(await renderAfterWidth(env, 4));
  assert.equal(lines[0], "↓ +2");
  await fakePi.emit("session_shutdown", {});
});

test("windowed cap truncates to narrow width and empty state has no indicators", async () => {
  const fakePi = createFakePi(new FakeEvents());
  const env = setupExtensionHarness();

  createVerticalListWidget(fakePi.pi, {
    items: ["a", "b", "c"],
    renderItem: (item) => item,
    maxRows: 1,
  });

  await fakePi.emit("session_start", {}, env.ctx);
  let lines = renderedLines(await renderAfterWidth(env, 6));
  assert.equal(lines[0], "┌ ↓ +2");
  lines = renderedLines(await renderAfterWidth(env, 3));
  assert.equal(lines[0], "┌ .");
  await fakePi.emit("session_shutdown", {});

  const emptyPi = createFakePi(new FakeEvents());
  const emptyEnv = setupExtensionHarness();
  createVerticalListWidget(emptyPi.pi, {
    title: "Run",
    items: [],
    renderItem: (item) => item,
    emptyText: "(none)",
    maxRows: 1,
  });
  await emptyPi.emit("session_start", {}, emptyEnv.ctx);
  lines = renderedLines(await renderAfterWidth(emptyEnv, 20));
  assert.deepEqual(lines, ["Run", "└─ (none)"]);
  await emptyPi.emit("session_shutdown", {});
});

test("explicit columns combine with maxRows windowing", async () => {
  const fakePi = createFakePi(new FakeEvents());
  const env = setupExtensionHarness();

  const grid = createFooterGridWidget(fakePi.pi, {
    title: "Grid",
    items: ["a", "b", "c", "d", "e", "f", "g", "h"],
    key: (item) => item,
    renderItem: (item) => item,
    columns: 2,
    maxRows: 2,
  });

  await fakePi.emit("session_start", {}, env.ctx);
  let lines = renderedLines(await renderAfterWidth(env, 30));
  assert.equal(lines[0], "Grid  ↓ +2");
  assert.equal(lines.length, 3);

  env.send(KEYS.altDown);
  env.send(KEYS.down);
  env.send(KEYS.down);
  assert.equal(grid.getSelected(), "e");
  lines = renderedLines(env.render(30));
  assert.equal(lines[0], "Grid  ↑ +1 ↓ +1");
  assert.ok(lines[2]?.includes("▶ e"));

  env.send(KEYS.down);
  lines = renderedLines(env.render(30));
  assert.equal(lines[0], "Grid  ↑ +2");
  assert.ok(lines[2]?.startsWith("└─ "));
  assert.ok(lines[2]?.includes("▶ g"));
  await fakePi.emit("session_shutdown", {});
});

test("vertical list template uses single-column tree layout and Up/Down navigation", async () => {
  const fakePi = createFakePi(new FakeEvents());
  const env = setupExtensionHarness();
  const activated: string[] = [];

  const list = createVerticalListWidget(fakePi.pi, {
    title: "Run",
    items: ["build", "typecheck", "test", "package"],
    key: (item) => item,
    renderItem: (item) => item,
    onActivate: (item) => activated.push(item),
  });

  await fakePi.emit("session_start", {}, env.ctx);
  let lines = renderedLines(await renderAfterWidth(env, 30));
  assert.equal(lines.length, 5);
  assert.equal(lines[0], "Run");
  assert.ok(lines[1]?.startsWith("├─ "));
  assert.ok(lines[4]?.startsWith("└─ "));
  assert.ok(lines.every((line) => !line.includes("▶")));

  env.send(KEYS.altDown);
  lines = renderedLines(env.render(30));
  assert.ok(lines[1]?.includes("├─ ▶ build"));

  env.send(KEYS.down);
  lines = renderedLines(env.render(30));
  assert.ok(lines[2]?.includes("├─ ▶ typecheck"));
  assert.ok(!lines[1]?.includes("▶"));

  env.send(KEYS.up); // handled internally: back to the first item
  assert.equal(list.getSelected(), "build");

  // Left/Right decline to host and keep selection.
  env.send(KEYS.left);
  env.send(KEYS.right);
  assert.equal(list.getSelected(), "build");

  env.send(KEYS.space);
  assert.deepEqual(activated, ["build"]);

  // Up at the top declines to the host, which exits footer focus to composer.
  assert.deepEqual(env.send(KEYS.up), { consume: true });
  assert.equal(list.getSelected(), "build");
  lines = renderedLines(env.render(30));
  assert.ok(lines.every((line) => !line.includes("▶")));
  assert.equal(env.send(KEYS.space), undefined);
  assert.deepEqual(activated, ["build"]);
  await fakePi.emit("session_shutdown", {});
});

test("grid setItems preserves keyed selection and handles empty state", async () => {
  const fakePi = createFakePi(new FakeEvents());
  const env = setupExtensionHarness();
  const selected: string[] = [];

  const grid = createFooterGridWidget(fakePi.pi, {
    title: "Tasks",
    items: ["A", "B", "C"],
    key: (item) => item,
    renderItem: (item) => item,
    columns: 2,
    emptyText: "(none)",
    onSelectionChange: (item) => selected.push(item),
  });

  await fakePi.emit("session_start", {}, env.ctx);
  env.render(30);
  await wait();
  env.render(30);
  env.send(KEYS.altDown);
  env.send(KEYS.right); // select B
  assert.deepEqual(selected, ["B"]);

  grid.setItems(["C", "A", "B"]);
  assert.equal(grid.getSelected(), "B");
  assert.equal(grid.getSelectedIndex(), 2);
  assert.ok(renderedLines(env.render(30)).some((line) => line.includes("▶ B")));

  grid.setItems([]);
  assert.equal(grid.getSelectedIndex(), -1);
  let lines = renderedLines(env.render(30));
  assert.equal(lines[0], "Tasks");
  assert.equal(lines[1], "└─ (none)");
  assert.equal(env.send(KEYS.altDown), undefined);

  grid.setItems(["A"]);
  env.render(30);
  assert.deepEqual(env.send(KEYS.altDown), { consume: true });
  lines = renderedLines(env.render(30));
  assert.equal(lines[1], "└─ ▶ A");
  await fakePi.emit("session_shutdown", {});
});
