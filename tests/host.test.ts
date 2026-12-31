import test from "node:test";
import assert from "node:assert/strict";
import { FooterHost } from "../src/host.ts";
import { FakeEvents } from "./helpers/host-harness.ts";
import {
  MODULAR_FOOTER_FOCUS_CHANGED,
  MODULAR_FOOTER_INPUT,
  MODULAR_FOOTER_REGISTER_WIDGET,
  MODULAR_FOOTER_UNREGISTER_WIDGET,
  MODULAR_FOOTER_UPDATE_WIDGET,
  MODULAR_FOOTER_WIDTH_CHANGED,
} from "../src/events.ts";

function setup() {
  const events = new FakeEvents();
  const notifications: Array<[string, string]> = [];
  let renderRequests = 0;
  const theme = { fg: (_color: string, text: string) => text };
  let footer: { render(width: number): string[]; dispose?(): void } | undefined;
  let footerSetCalls = 0;
  let terminalInputHandler: ((data: string) => { consume?: boolean } | undefined) | undefined;

  const pi: any = { events };
  const host = new FooterHost(pi);
  host.listen();

  const composer = {
    handleInput() {},
    getText: () => "",
    setText() {},
    getExpandedText: () => "",
    getLines: () => [""],
    getCursor: () => ({ line: 0, col: 0 }),
    isShowingAutocomplete: () => false,
  };
  const tui: any = {
    requestRender() {
      renderRequests++;
    },
    getFocusedComponent() {
      return composer;
    },
  };
  const footerData: any = { onBranchChange: () => () => {} };
  const ctx: any = {
    hasUI: true,
    ui: {
      notify(message: string, type: string) {
        notifications.push([message, type]);
      },
      setFooter(factory: any) {
        footerSetCalls++;
        footer = factory ? factory(tui, theme, footerData) : undefined;
      },
      onTerminalInput(handler: (data: string) => { consume?: boolean } | undefined) {
        terminalInputHandler = handler;
        return () => {
          if (terminalInputHandler === handler) terminalInputHandler = undefined;
        };
      },
      getEditorText() {
        return composer.getExpandedText();
      },
    },
  };

  host.start(ctx);
  return {
    events,
    host,
    ctx,
    notifications,
    send(data: string) {
      return terminalInputHandler?.(data);
    },
    get footer() {
      return footer;
    },
    get footerSetCalls() {
      return footerSetCalls;
    },
    get renderRequests() {
      return renderRequests;
    },
  };
}

const wait = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

test("registers, updates, and unregisters pushed widgets", () => {
  const env = setup();

  env.events.emit(MODULAR_FOOTER_REGISTER_WIDGET, {
    id: "model",
    kind: "flow",
    content: ["model: x"],
  });
  assert.equal(env.footer!.render(30)[0]?.trimEnd(), "model: x");

  env.events.emit(MODULAR_FOOTER_UPDATE_WIDGET, {
    id: "model",
    content: ["model: y"],
  });
  assert.equal(env.footer!.render(30)[0]?.trimEnd(), "model: y");

  env.events.emit(MODULAR_FOOTER_UNREGISTER_WIDGET, { id: "model" });
  assert.deepEqual(env.footer!.render(30), []);

  env.host.shutdown();
});

test("notifies dedicated widgets of width changes only when width changes", async () => {
  const env = setup();
  const observed: any[] = [];
  env.events.on(MODULAR_FOOTER_WIDTH_CHANGED, (data) => observed.push(data));
  env.events.emit(MODULAR_FOOTER_REGISTER_WIDGET, {
    id: "model",
    kind: "flow",
    content: ["model: x"],
  });
  env.events.emit(MODULAR_FOOTER_REGISTER_WIDGET, {
    id: "agents",
    kind: "dedicated",
    content: ["agents: one"],
  });

  env.footer!.render(40);
  await wait();
  assert.deepEqual(observed, [{ id: "agents", width: 40 }]);

  env.footer!.render(40);
  await wait();
  assert.equal(observed.length, 1);

  env.footer!.render(25);
  await wait();
  assert.deepEqual(observed[1], { id: "agents", width: 25 });

  env.host.shutdown();
});

test("invalid and duplicate registrations are handled with warnings", () => {
  const env = setup();
  env.events.emit(MODULAR_FOOTER_REGISTER_WIDGET, { id: "bad id", kind: "flow" });
  assert.match(env.notifications[0]?.[0] ?? "", /invalid widget registration/);

  env.events.emit(MODULAR_FOOTER_REGISTER_WIDGET, {
    id: "model",
    kind: "flow",
    label: "Model",
    key: "model",
    content: ["first"],
  });
  env.events.emit(MODULAR_FOOTER_REGISTER_WIDGET, {
    id: "model2",
    kind: "flow",
    label: "Model replacement",
    key: "model",
    content: ["second"],
  });
  assert.match(env.notifications[1]?.[0] ?? "", /conflicts with existing widget/);
  assert.match(env.notifications[1]?.[0] ?? "", /Model replacement/);
  assert.match(env.notifications[1]?.[0] ?? "", /Model \(model\)/);
  assert.equal(env.footer!.render(30)[0]?.trimEnd(), "first");
  env.events.emit(MODULAR_FOOTER_REGISTER_WIDGET, {
    id: "model",
    kind: "flow",
    content: ["second"],
    override: true,
  });
  assert.equal(env.footer!.render(30)[0]?.trimEnd(), "first");
  assert.match(env.notifications.at(-1)?.[0] ?? "", /cannot be overridden/);
  env.events.emit(MODULAR_FOOTER_REGISTER_WIDGET, {
    id: "model3",
    kind: "flow",
    key: "model",
    content: ["second"],
    override: true,
  });
  assert.equal(env.footer!.render(30)[0]?.trimEnd(), "second");

  env.host.shutdown();
});

test("shutdown cancels queued render and width notifications", async () => {
  const env = setup();
  const observed: unknown[] = [];
  env.events.on(MODULAR_FOOTER_WIDTH_CHANGED, (data) => observed.push(data));
  env.events.emit(MODULAR_FOOTER_REGISTER_WIDGET, {
    id: "grid",
    kind: "dedicated",
    content: ["grid"],
  });
  env.footer!.render(40);
  env.host.shutdown();
  await wait();
  assert.deepEqual(observed, []);
  assert.equal(env.renderRequests, 0);
});

test("shutdown restores pi footer and clears session widgets", () => {
  const env = setup();
  env.events.emit(MODULAR_FOOTER_REGISTER_WIDGET, {
    id: "model",
    kind: "flow",
    content: ["model: x"],
  });
  assert.equal(env.footer!.render(30)[0]?.trimEnd(), "model: x");
  env.host.shutdown();
  assert.equal(env.footer, undefined);
  assert.ok(env.footerSetCalls >= 2);
});

test("host tolerates inactive event API and stale UI cleanup failures", () => {
  const env = setup();
  const originalEmit = env.events.emit.bind(env.events);
  let failEmits = false;
  env.events.emit = (channel, data) => {
    if (
      failEmits &&
      (channel === MODULAR_FOOTER_FOCUS_CHANGED || channel === MODULAR_FOOTER_INPUT)
    ) {
      throw new Error("inactive extension event API");
    }
    originalEmit(channel, data);
  };

  env.events.emit(MODULAR_FOOTER_REGISTER_WIDGET, {
    id: "a",
    kind: "flow",
    content: ["A"],
    focusable: true,
  });
  env.footer!.render(20);
  failEmits = true;
  assert.deepEqual(env.send("\x1bn"), { consume: true });
  assert.equal(env.host.getFocusedWidgetId(), "a");
  assert.deepEqual(env.send(" "), { consume: true });

  env.ctx.ui.setFooter = () => {
    throw new Error("stale UI context");
  };
  assert.doesNotThrow(() => env.host.shutdown());
  assert.deepEqual(env.host.getWidgetBoxes(), []);
});
