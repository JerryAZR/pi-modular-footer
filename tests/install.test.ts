import test from "node:test";
import assert from "node:assert/strict";
import { FakeEvents, wrapEvents } from "./helpers/host-harness.ts";
import { installModularFooter } from "../src/install.ts";
import {
  MODULAR_FOOTER_REGISTER_WIDGET,
  MODULAR_FOOTER_UNHANDLED_INPUT,
  MODULAR_FOOTER_UNREGISTER_WIDGET,
  MODULAR_FOOTER_UPDATE_WIDGET,
} from "../src/events.ts";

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
    handlers,
    async emit(event: string, ...args: any[]) {
      for (const handler of [...(handlers.get(event) ?? [])]) await handler(...args);
    },
  };
}

function makeCtx() {
  let footer: any;
  let footerSetCalls = 0;
  const tui = { requestRender() {}, getFocusedComponent: () => null };
  const theme = { fg: (_color: string, text: string) => text };
  const ctx: any = {
    hasUI: true,
    sessionManager: {
      getSessionId: () => "install-session",
      getLeafId: () => null,
      getEntries: () => [],
    },
    ui: {
      notify() {},
      setFooter(factory: any) {
        footerSetCalls++;
        footer = factory ? factory(tui, theme, { onBranchChange: () => () => {} }) : undefined;
      },
      onTerminalInput() {
        return () => {};
      },
      getEditorText() {
        return "";
      },
    },
  };
  return {
    ctx,
    get footer() {
      return footer;
    },
    get footerSetCalls() {
      return footerSetCalls;
    },
  };
}

test("installModularFooter claims once per event bus across provider instances", async () => {
  const events = new FakeEvents();
  const piA = makeFakePi(events);
  const piB = makeFakePi(events);

  assert.notEqual(piA.pi.events, piB.pi.events);
  installModularFooter(piA.pi);
  installModularFooter(piB.pi);

  assert.equal(piA.handlers.get("session_start")?.length, 1);
  assert.equal(piA.handlers.get("session_shutdown")?.length, 1);
  assert.equal(piB.handlers.get("session_start")?.length ?? 0, 0);

  const aCtx = makeCtx();
  await piA.emit("session_start", {}, aCtx.ctx);
  assert.equal(aCtx.footerSetCalls, 1);

  // Normal session transition keeps the same claim/host.
  await piA.emit("session_shutdown", {});
  assert.equal(aCtx.footer, undefined);
  const aCtx2 = makeCtx();
  await piA.emit("session_start", {}, aCtx2.ctx);
  assert.equal(aCtx2.footerSetCalls, 1);
  await piA.emit("session_shutdown", {});
});

test("a stopped claim is retired and replaced by a new extension generation", async () => {
  const events = new FakeEvents();
  const piA = makeFakePi(events);
  const piB = makeFakePi(events);

  installModularFooter(piA.pi);
  const aCtx = makeCtx();
  await piA.emit("session_start", {}, aCtx.ctx);
  await piA.emit("session_shutdown", {});

  // Stopped claim can be taken over by a new module copy.
  installModularFooter(piB.pi);
  assert.equal(piB.handlers.get("session_start")?.length, 1);
  assert.equal(piA.handlers.get("session_start")?.length ?? 0, 0);
  assert.equal(piA.handlers.get("session_shutdown")?.length ?? 0, 0);

  // Old host listeners were retired; exactly one listener per channel remains.
  assert.equal(events.listenerCount(MODULAR_FOOTER_REGISTER_WIDGET), 1);
  assert.equal(events.listenerCount(MODULAR_FOOTER_UPDATE_WIDGET), 1);
  assert.equal(events.listenerCount(MODULAR_FOOTER_UNREGISTER_WIDGET), 1);
  assert.equal(events.listenerCount(MODULAR_FOOTER_UNHANDLED_INPUT), 1);

  const bCtx = makeCtx();
  await piB.emit("session_start", {}, bCtx.ctx);
  assert.equal(bCtx.footerSetCalls, 1);
  assert.ok(bCtx.footer);

  events.emit(MODULAR_FOOTER_REGISTER_WIDGET, {
    id: "model",
    kind: "flow",
    content: ["model: x"],
  });
  assert.equal(bCtx.footer.render(30)[0]?.trimEnd(), "model: x");
  await piB.emit("session_shutdown", {});
});
