import test from "node:test";
import assert from "node:assert/strict";
import { FakeEvents, KEYS, makeComposer, wrapEvents } from "./helpers/host-harness.ts";
import { createFooterGridWidget } from "../src/templates/grid.ts";
import { createVerticalListWidget } from "../src/templates/vertical-list.ts";

const wait = () => new Promise<void>((resolve) => setTimeout(resolve, 5));
const stripAnsi = (text: string) => text.replace(/\x1b\[[0-9;]*m/g, "");
const renderedLines = (lines: string[] | undefined) =>
  (lines ?? []).map((line) => stripAnsi(line).trimEnd());

function makeFakePi(bus: FakeEvents) {
  const handlers = new Map<string, Array<(...args: any[]) => any>>();
  const pi: any = {
    events: wrapEvents(bus),
    on(event: string, handler: (...args: any[]) => any) {
      const list = handlers.get(event) ?? [];
      list.push(handler);
      handlers.set(event, list);
      return () => {
        const current = handlers.get(event);
        if (!current) return;
        const index = current.indexOf(handler);
        if (index !== -1) current.splice(index, 1);
      };
    },
  };
  return {
    pi,
    async emit(event: string, ...args: any[]) {
      for (const handler of [...(handlers.get(event) ?? [])]) await handler(...args);
    },
  };
}

function makeCtx() {
  const composer = makeComposer();
  const notifications: Array<[string, string]> = [];
  let footer: any;
  let inputHandler: ((data: string) => any) | undefined;
  const theme = {
    fg: (_color: string, text: string) => text,
    bg: (_color: string, text: string) => text,
  };
  const tui = { requestRender() {}, getFocusedComponent: () => composer };
  const ctx: any = {
    hasUI: true,
    ui: {
      theme,
      notify(message: string, type: string) {
        notifications.push([message, type]);
      },
      setFooter(factory: any) {
        footer = factory ? factory(tui, theme, { onBranchChange: () => () => {} }) : undefined;
      },
      onTerminalInput(handler: any) {
        inputHandler = handler;
        return () => {
          if (inputHandler === handler) inputHandler = undefined;
        };
      },
      getEditorText() {
        return composer.getExpandedText();
      },
    },
  };
  return {
    ctx,
    notifications,
    send(data: string) {
      return inputHandler?.(data);
    },
    render(width = 100) {
      return footer!.render(width);
    },
    get footer() {
      return footer;
    },
  };
}

async function renderAfterWidth(env: ReturnType<typeof makeCtx>, width: number): Promise<string[]> {
  env.render(width);
  await wait();
  return env.render(width);
}

test("grid template renders title, tree guides, blank markers unfocused, and filled marker focused", async () => {
  const bus = new FakeEvents();
  const fakePi = makeFakePi(bus);
  const env = makeCtx();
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
  const bus = new FakeEvents();
  const fakePi = makeFakePi(bus);
  const env = makeCtx();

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
  const bus = new FakeEvents();
  const fakePi = makeFakePi(bus);
  const env = makeCtx();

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
  const bus = new FakeEvents();
  const fakePi = makeFakePi(bus);
  const env = makeCtx();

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
  const bus = new FakeEvents();
  const fakePi = makeFakePi(bus);
  const env = makeCtx();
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
  const bus = new FakeEvents();
  const fakePi = makeFakePi(bus);
  const env = makeCtx();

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

test("vertical list template uses single-column tree layout and Up/Down navigation", async () => {
  const bus = new FakeEvents();
  const fakePi = makeFakePi(bus);
  const env = makeCtx();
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

  // Up at the top declines and keeps selection; Left/Right decline to host.
  env.send(KEYS.up);
  env.send(KEYS.up);
  assert.equal(list.getSelected(), "build");
  env.send(KEYS.left);
  env.send(KEYS.right);
  assert.equal(list.getSelected(), "build");

  env.send(KEYS.space);
  assert.deepEqual(activated, ["build"]);

  env.send(KEYS.escape);
  lines = renderedLines(env.render(30));
  assert.ok(lines.every((line) => !line.includes("▶")));
  await fakePi.emit("session_shutdown", {});
});

test("grid setItems preserves keyed selection and handles empty state", async () => {
  const bus = new FakeEvents();
  const fakePi = makeFakePi(bus);
  const env = makeCtx();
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
