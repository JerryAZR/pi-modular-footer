import test from "node:test";
import assert from "node:assert/strict";
import { matchesKey, visibleWidth } from "@earendil-works/pi-tui";
import { FakeEvents, KEYS, makeComposer, wrapEvents } from "./helpers/host-harness.ts";
import { createFooterWidget } from "../src/client.ts";
import { MODULAR_FOOTER_REGISTER_WIDGET } from "../src/events.ts";

const wait = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

function makeFakePi(events: FakeEvents) {
  const handlers = new Map<string, Array<(...args: any[]) => any>>();
  const pi: any = {
    events: wrapEvents(events),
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
  assert.match(focusedLine, /\x1b\[1m/);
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

test("default bold visual is reapplied after embedded ANSI resets", async () => {
  const events = new FakeEvents();
  const fakePi = makeFakePi(events);
  const env = makeCtx();

  createFooterWidget(fakePi.pi, {
    kind: "flow",
    focusable: true,
    content: ["\x1b[31mred\x1b[0m tail"],
  });

  await fakePi.emit("session_start", {}, env.ctx);
  const unfocusedLine = env.render(60)[0]!;
  env.send(KEYS.altDown);
  const focusedLine = env.render(60)[0]!;
  assert.match(focusedLine, /\x1b\[0m\x1b\[1m/);
  assert.equal(visibleWidth(focusedLine), visibleWidth(unfocusedLine));
  await fakePi.emit("session_shutdown", {});
});

test("dispose unregisters cleanly, notifies focus loss, and does not resurrect", async () => {
  const events = new FakeEvents();
  const fakePi = makeFakePi(events);
  const env = makeCtx();
  const focusEvents: boolean[] = [];

  const widget = createFooterWidget(fakePi.pi, {
    kind: "flow",
    focusable: true,
    content: ["bye"],
    focusVisual: (lines) => lines,
    onFocus: (focused) => focusEvents.push(focused),
  });

  await fakePi.emit("session_start", {}, env.ctx);
  env.render(40);
  env.send(KEYS.altDown);
  assert.equal(widget.isFocused(), true);

  widget.dispose();
  assert.deepEqual(focusEvents, [true, false]);
  assert.equal(widget.isFocused(), false);
  assert.deepEqual(env.notifications, []);
  assert.deepEqual(env.render(40), []);

  // Disposed widgets stay disposed even if session_start fires again.
  widget.update(["after"]);
  widget.refresh();
  widget.dispose();
  await fakePi.emit("session_start", {}, env.ctx);
  assert.deepEqual(env.render(40), []);
  await fakePi.emit("session_shutdown", {});
});

test("focusEmphasis supports inverse or none instead of default bold", async () => {
  const inverseBus = new FakeEvents();
  const inversePi = makeFakePi(inverseBus);
  const inverseEnv = makeCtx();
  createFooterWidget(inversePi.pi, {
    kind: "flow",
    focusable: true,
    content: ["\x1b[31mred\x1b[0m tail"],
    focusEmphasis: "inverse",
  });
  await inversePi.emit("session_start", {}, inverseEnv.ctx);
  inverseEnv.render(60);
  inverseEnv.send(KEYS.altDown);
  const inverseLine = inverseEnv.render(60)[0]!;
  assert.match(inverseLine, /\x1b\[0m\x1b\[7m/);
  assert.ok(!inverseLine.includes("\x1b[1m"));
  await inversePi.emit("session_shutdown", {});

  const noneBus = new FakeEvents();
  const nonePi = makeFakePi(noneBus);
  const noneEnv = makeCtx();
  createFooterWidget(nonePi.pi, {
    kind: "flow",
    focusable: true,
    content: ["plain"],
    focusEmphasis: "none",
  });
  await nonePi.emit("session_start", {}, noneEnv.ctx);
  noneEnv.render(40);
  noneEnv.send(KEYS.altDown);
  const noneLine = noneEnv.render(40)[0]!;
  assert.equal(noneLine.trimEnd(), "plain");
  assert.ok(!noneLine.includes("\x1b[1m"));
  assert.ok(!noneLine.includes("\x1b[7m"));
  await nonePi.emit("session_shutdown", {});
});

test("update overrides content source until refresh; focus changes re-evaluate content", async () => {
  const events = new FakeEvents();
  const fakePi = makeFakePi(events);
  const env = makeCtx();
  let calls = 0;

  const widget = createFooterWidget(fakePi.pi, {
    kind: "flow",
    focusable: true,
    focusVisual: (lines) => lines,
    content: (_ctx, state) => {
      calls++;
      return [state.focused ? "F" : "U"];
    },
  });

  await fakePi.emit("session_start", {}, env.ctx);
  assert.equal(calls, 1);
  assert.equal(env.render(40)[0]?.trimEnd(), "U");

  widget.update(["X"]);
  assert.equal(env.render(40)[0]?.trimEnd(), "X");
  env.send(KEYS.altDown);
  assert.equal(env.render(40)[0]?.trimEnd(), "X");
  env.send(KEYS.escape);
  assert.equal(env.render(40)[0]?.trimEnd(), "X");

  widget.refresh();
  assert.equal(calls, 2);
  assert.equal(env.render(40)[0]?.trimEnd(), "U");
  env.send(KEYS.altDown);
  assert.equal(env.render(40)[0]?.trimEnd(), "F");
  env.send(KEYS.escape);
  assert.equal(env.render(40)[0]?.trimEnd(), "U");
  assert.equal(calls, 4);
  await fakePi.emit("session_shutdown", {});
});

test("update before session_start is held and can be cleared by refresh", async () => {
  const events = new FakeEvents();
  const fakePi = makeFakePi(events);
  const env = makeCtx();
  let calls = 0;

  const widget = createFooterWidget(fakePi.pi, {
    kind: "flow",
    content: (_ctx, state) => {
      calls++;
      return [state.focused ? "F" : "U"];
    },
  });

  widget.update(["early"]);
  await fakePi.emit("session_start", {}, env.ctx);
  assert.equal(calls, 0);
  assert.equal(env.render(40)[0]?.trimEnd(), "early");

  widget.refresh();
  assert.equal(calls, 1);
  assert.equal(env.render(40)[0]?.trimEnd(), "U");
  await fakePi.emit("session_shutdown", {});
});

test("explicit update content persists across session transitions until refresh", async () => {
  const events = new FakeEvents();
  const fakePi = makeFakePi(events);
  const env = makeCtx();
  let calls = 0;

  const widget = createFooterWidget(fakePi.pi, {
    kind: "flow",
    focusVisual: (lines) => lines,
    content: () => {
      calls++;
      return ["source"];
    },
  });

  widget.update(["explicit"]);
  await fakePi.emit("session_start", {}, env.ctx);
  assert.equal(env.render(40)[0]?.trimEnd(), "explicit");
  await fakePi.emit("session_shutdown", {});

  await fakePi.emit("session_start", {}, env.ctx);
  assert.equal(env.render(40)[0]?.trimEnd(), "explicit");
  assert.equal(calls, 0);

  widget.refresh();
  assert.equal(env.render(40)[0]?.trimEnd(), "source");
  assert.equal(calls, 1);
  await fakePi.emit("session_shutdown", {});
});

test("callbacks receive ctx; setFocusable updates focusability and isFocused tracks state", async () => {
  const events = new FakeEvents();
  const fakePi = makeFakePi(events);
  const env = makeCtx();
  const callbackCtxs: unknown[] = [];
  let widthNotice: { width: number; ctx: unknown } | undefined;

  const widget = createFooterWidget(fakePi.pi, {
    kind: "dedicated",
    focusable: true,
    content: ["cb"],
    focusVisual: (lines) => lines,
    onFocus: (_focused, ctx) => callbackCtxs.push(ctx),
    onInput: (_data, ctx) => {
      callbackCtxs.push(ctx);
      return false;
    },
    onWidth: (width, ctx) => {
      widthNotice = { width, ctx };
    },
  });

  await fakePi.emit("session_start", {}, env.ctx);
  env.render(50);
  await wait();
  assert.deepEqual(widthNotice, { width: 50, ctx: env.ctx });

  env.send(KEYS.altDown);
  assert.equal(widget.isFocused(), true);
  env.send(KEYS.space);
  assert.deepEqual(callbackCtxs, [env.ctx, env.ctx]);

  widget.setFocusable(false);
  assert.equal(widget.isFocused(), false);
  assert.deepEqual(callbackCtxs, [env.ctx, env.ctx, env.ctx]);
  env.render(50);
  assert.equal(env.send(KEYS.altDown), undefined);

  widget.setFocusable(true);
  env.render(50);
  env.send(KEYS.altDown);
  assert.equal(widget.isFocused(), true);
  await fakePi.emit("session_shutdown", {});
});

test("multiple providers with distinct event wrappers share one host", async () => {
  const events = new FakeEvents();
  const piA = makeFakePi(events);
  const piB = makeFakePi(events);
  const env = makeCtx();

  const widgetA = createFooterWidget(piA.pi, { kind: "flow", content: ["A"] });
  const widgetB = createFooterWidget(piB.pi, { kind: "flow", content: ["B"] });
  assert.notEqual(widgetA.id, widgetB.id);
  assert.match(widgetA.id, /^[0-9a-f-]{36}$/);
  assert.equal(events.listenerCount(MODULAR_FOOTER_REGISTER_WIDGET), 1);

  await piA.emit("session_start", {}, env.ctx);
  await piB.emit("session_start", {}, env.ctx);
  const line = env.render(40)[0]!;
  assert.match(line, /A/);
  assert.match(line, /B/);
  assert.equal(events.listenerCount(MODULAR_FOOTER_REGISTER_WIDGET), 1);
  await piA.emit("session_shutdown", {});
  await piB.emit("session_shutdown", {});
});

test("duplicate session_start does not re-register or warn", async () => {
  const events = new FakeEvents();
  const fakePi = makeFakePi(events);
  const env = makeCtx();

  createFooterWidget(fakePi.pi, { kind: "flow", content: ["dup"] });
  await fakePi.emit("session_start", {}, env.ctx);
  await fakePi.emit("session_start", {}, env.ctx);
  assert.equal(env.render(40)[0]?.trimEnd(), "dup");
  assert.deepEqual(env.notifications, []);
  await fakePi.emit("session_shutdown", {});
});
