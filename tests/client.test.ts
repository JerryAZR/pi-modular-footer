import test from "node:test";
import assert from "node:assert/strict";
import { matchesKey, visibleWidth } from "@earendil-works/pi-tui";
import { FakeEvents, KEYS, makeComposer } from "./helpers/host-harness.ts";
import { createFooterWidget } from "../src/client.ts";

function makeFakePi(events: FakeEvents) {
  const handlers = new Map<string, Array<(...args: any[]) => any>>();
  const pi: any = {
    events,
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
  const theme = { fg: (_color: string, text: string) => text };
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
    render(width = 80) {
      return footer!.render(width);
    },
    get footer() {
      return footer;
    },
  };
}

test("createFooterWidget manages lifecycle, focus, input whitelisting, and updates", async () => {
  const events = new FakeEvents();
  const fakePi = makeFakePi(events);
  const env = makeCtx();
  const focusEvents: boolean[] = [];

  const widget = createFooterWidget(fakePi.pi, {
    id: "test.print",
    kind: "flow",
    focusable: true,
    content: (ctx) => [ctx.ui.theme.fg("dim", "print test")],
    onFocus: (focused) => focusEvents.push(focused),
    onInput: (data) => {
      if (!matchesKey(data, "space")) return false;
      env.ctx.ui.notify("print test", "info");
      return true;
    },
  });

  await fakePi.emit("session_start", {}, env.ctx);
  const unfocusedLine = env.render(40)[0]!;
  assert.equal(unfocusedLine.trimEnd(), "print test");

  // Alt+Down enters footer focus on the first focusable widget.
  assert.deepEqual(env.send(KEYS.altDown), { consume: true });
  assert.deepEqual(focusEvents, [true]);
  const focusedLine = env.render(40)[0]!;
  assert.match(focusedLine, /\x1b\[7m/);
  assert.equal(visibleWidth(focusedLine), visibleWidth(unfocusedLine));

  // Space is whitelisted by onInput.
  assert.deepEqual(env.send(KEYS.space), { consume: true });
  assert.deepEqual(env.notifications, [["print test", "info"]]);
  assert.deepEqual(focusEvents, [true]);

  // Unhandled keys are declined synchronously so the host can handle Escape.
  assert.deepEqual(env.send(KEYS.escape), { consume: true });
  assert.deepEqual(focusEvents, [true, false]);
  assert.equal(env.render(40)[0]?.trimEnd(), "print test");

  widget.update(["updated"]);
  assert.equal(env.render(40)[0]?.trimEnd(), "updated");

  await fakePi.emit("session_shutdown", {});
  assert.equal(env.footer, undefined);
});

test("content receives focus state and providers can override the focus visual", async () => {
  const events = new FakeEvents();
  const fakePi = makeFakePi(events);
  const env = makeCtx();

  createFooterWidget(fakePi.pi, {
    id: "test.override",
    kind: "flow",
    focusable: true,
    content: (_ctx, state) => [state.focused ? "F" : "U"],
    focusVisual: (lines) => lines,
  });

  await fakePi.emit("session_start", {}, env.ctx);
  assert.equal(env.render(40)[0]?.trimEnd(), "U");
  env.send(KEYS.altDown);
  assert.equal(env.render(40)[0]?.trimEnd(), "F");
  env.send(KEYS.escape);
  assert.equal(env.render(40)[0]?.trimEnd(), "U");
  await fakePi.emit("session_shutdown", {});
});

test("default inverse visual is reapplied after embedded ANSI resets", async () => {
  const events = new FakeEvents();
  const fakePi = makeFakePi(events);
  const env = makeCtx();

  createFooterWidget(fakePi.pi, {
    id: "test.styled",
    kind: "flow",
    focusable: true,
    content: ["\x1b[31mred\x1b[0m tail"],
  });

  await fakePi.emit("session_start", {}, env.ctx);
  const unfocusedLine = env.render(60)[0]!;
  env.send(KEYS.altDown);
  const focusedLine = env.render(60)[0]!;
  assert.match(focusedLine, /\x1b\[0m\x1b\[7m/);
  assert.equal(visibleWidth(focusedLine), visibleWidth(unfocusedLine));
  await fakePi.emit("session_shutdown", {});
});
