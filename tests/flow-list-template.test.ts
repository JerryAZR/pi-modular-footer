import test from "node:test";
import assert from "node:assert/strict";
import { FakeEvents, KEYS, makeComposer, wrapEvents } from "./helpers/host-harness.ts";
import { createFlowListWidget } from "../src/templates/flow-list.ts";

const stripAnsi = (text: string) => text.replace(/\x1b\[[0-9;]*m/g, "");
const renderedText = (line: string | undefined) => stripAnsi(line?.trimEnd() ?? "");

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
    bold: (text: string) => `{${text}}`,
    inverse: (text: string) => `[${text}]`,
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

test("flow list template shows filled marker only on focused selected item", async () => {
  const bus = new FakeEvents();
  const fakePi = makeFakePi(bus);
  const env = makeCtx();
  const activated: Array<[string, number]> = [];
  const selected: Array<[string, number]> = [];

  const list = createFlowListWidget(fakePi.pi, {
    title: "Run",
    items: ["typecheck", "build", "test", "package"],
    key: (task) => task,
    renderItem: (task) => task,
    onActivate: (task, index) => activated.push([task, index]),
    onSelectionChange: (task, index) => selected.push([task, index]),
  });

  await fakePi.emit("session_start", {}, env.ctx);
  assert.equal(renderedText(env.render()[0]), "Run: ▷ typecheck  ▷ build  ▷ test  ▷ package");

  env.send(KEYS.altDown);
  assert.equal(renderedText(env.render()[0]), "Run: ▶ typecheck  ▷ build  ▷ test  ▷ package");
  assert.ok(env.render()[0]?.includes("\x1b[1m▶ typecheck\x1b[22m"));

  env.send(KEYS.right);
  assert.equal(renderedText(env.render()[0]), "Run: ▷ typecheck  ▶ build  ▷ test  ▷ package");
  assert.ok(env.render()[0]?.includes("\x1b[1m▶ build\x1b[22m"));
  assert.deepEqual(selected, [["build", 1]]);

  env.send(KEYS.space);
  env.send("\r");
  assert.deepEqual(activated, [
    ["build", 1],
    ["build", 1],
  ]);

  // Focus leaves: all items are visually unselected; hidden cursor persists.
  env.send(KEYS.escape);
  assert.equal(renderedText(env.render()[0]), "Run: ▷ typecheck  ▷ build  ▷ test  ▷ package");
  assert.ok(!env.render()[0]?.includes("\x1b[1m"));
  env.send(KEYS.altDown);
  assert.equal(renderedText(env.render()[0]), "Run: ▷ typecheck  ▶ build  ▷ test  ▷ package");

  // Left at the first item declines to the host and keeps selection.
  env.send(KEYS.left);
  env.send(KEYS.left);
  assert.equal(list.getSelectedIndex(), 0);
  assert.equal(renderedText(env.render()[0]), "Run: ▶ typecheck  ▷ build  ▷ test  ▷ package");

  assert.equal(list.selectIndex(2), true);
  assert.equal(list.getSelected(), "test");
  assert.equal(list.selectKey("package"), true);
  assert.equal(list.getSelectedIndex(), 3);
  assert.equal(list.selectKey("missing"), false);
  assert.equal(list.selectIndex(99), false);
  await fakePi.emit("session_shutdown", {});
});

test("flow list setItems preserves keyed selection and handles empty state", async () => {
  const bus = new FakeEvents();
  const fakePi = makeFakePi(bus);
  const env = makeCtx();
  const selected: string[] = [];

  const list = createFlowListWidget(fakePi.pi, {
    title: "Tasks",
    items: ["A", "B", "C"],
    key: (item) => item,
    renderItem: (item) => item,
    onSelectionChange: (item) => selected.push(item),
    emptyText: "(none)",
  });

  await fakePi.emit("session_start", {}, env.ctx);
  env.render();
  env.send(KEYS.altDown);
  env.send(KEYS.right); // select B
  assert.deepEqual(selected, ["B"]);

  list.setItems(["C", "A", "B"]);
  assert.equal(list.getSelected(), "B");
  assert.equal(list.getSelectedIndex(), 2);
  assert.equal(renderedText(env.render()[0]), "Tasks: ▷ C  ▷ A  ▶ B");

  // Selected key removed: selection clamps to the nearest remaining index.
  list.setItems(["A", "C"]);
  assert.equal(list.getSelected(), "C");
  assert.equal(list.getSelectedIndex(), 1);
  assert.equal(renderedText(env.render()[0]), "Tasks: ▷ A  ▶ C");
  assert.deepEqual(selected, ["B", "C"]);

  // Empty list: renders empty text, becomes non-focusable, and exits focus.
  list.setItems([]);
  assert.equal(list.getSelectedIndex(), -1);
  assert.equal(renderedText(env.render()[0]), "Tasks: (none)");
  assert.equal(env.send(KEYS.altDown), undefined);

  // Repopulating makes it focusable again with the first item selected.
  list.setItems(["A"]);
  env.render();
  assert.deepEqual(env.send(KEYS.altDown), { consume: true });
  assert.equal(renderedText(env.render()[0]), "Tasks: ▶ A");
  await fakePi.emit("session_shutdown", {});
});

test("flow list markers normalize widths and emphasis option applies only when focused", async () => {
  const bus = new FakeEvents();
  const fakePi = makeFakePi(bus);
  const env = makeCtx();

  createFlowListWidget(fakePi.pi, {
    items: ["A", "B"],
    renderItem: (item) => item,
    markers: { unselected: "-", selected: ">>" },
    selectionEmphasis: "bold",
  });

  await fakePi.emit("session_start", {}, env.ctx);
  assert.equal(renderedText(env.render()[0]), "-  A  -  B");

  env.send(KEYS.right); // no focus yet: input should not be routed
  assert.equal(renderedText(env.render()[0]), "-  A  -  B");

  env.send(KEYS.altDown);
  // Marker widths normalize to 2 columns; emphasis applies only to selected item.
  assert.equal(renderedText(env.render()[0]), ">> A  -  B");
  assert.ok(env.render()[0]?.includes("\x1b[1m>> A\x1b[22m"));
  env.send(KEYS.right);
  assert.equal(renderedText(env.render()[0]), "-  A  >> B");
  assert.ok(env.render()[0]?.includes("\x1b[1m>> B\x1b[22m"));
  env.send(KEYS.escape);
  assert.equal(renderedText(env.render()[0]), "-  A  -  B");
  await fakePi.emit("session_shutdown", {});
});
