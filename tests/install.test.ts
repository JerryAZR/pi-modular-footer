import test from "node:test";
import assert from "node:assert/strict";
import { FakeEvents, createFakePi, setupExtensionHarness } from "./helpers/host-harness.ts";
import { installModularFooter } from "../src/install.ts";
import {
  MODULAR_FOOTER_REGISTER_WIDGET,
  MODULAR_FOOTER_UNHANDLED_INPUT,
  MODULAR_FOOTER_UNREGISTER_WIDGET,
  MODULAR_FOOTER_UPDATE_WIDGET,
} from "../src/events.ts";


test("installModularFooter claims once per event bus across provider instances", async () => {
  const events = new FakeEvents();
  const piA = createFakePi(events);
  const piB = createFakePi(events);

  assert.notEqual(piA.pi.events, piB.pi.events);
  installModularFooter(piA.pi);
  installModularFooter(piB.pi);

  assert.equal(piA.handlers.get("session_start")?.length, 1);
  assert.equal(piA.handlers.get("session_shutdown")?.length, 1);
  assert.equal(piB.handlers.get("session_start")?.length ?? 0, 0);

  const aCtx = setupExtensionHarness();
  await piA.emit("session_start", {}, aCtx.ctx);
  assert.equal(aCtx.footerSetCalls, 1);

  // Normal session transition keeps the same claim/host.
  await piA.emit("session_shutdown", {});
  assert.equal(aCtx.footer, undefined);
  const aCtx2 = setupExtensionHarness();
  await piA.emit("session_start", {}, aCtx2.ctx);
  assert.equal(aCtx2.footerSetCalls, 1);
  await piA.emit("session_shutdown", {});
});

test("a probe listener tolerates an inactive event API while acking", () => {
  const events = new FakeEvents();
  const piA = createFakePi(events);
  installModularFooter(piA.pi);

  const originalEmit = piA.pi.events.emit;
  piA.pi.events.emit = (channel: string, payload: unknown) => {
    if (channel === "modular-footer:claim-ack") {
      throw new Error("inactive extension event API");
    }
    return originalEmit(channel, payload);
  };

  const piB = createFakePi(events);
  assert.doesNotThrow(() => installModularFooter(piB.pi));
  assert.equal(piB.handlers.get("session_start")?.length, 1);
});

test("a stopped claim is retired and replaced by a new extension generation", async () => {
  const events = new FakeEvents();
  const piA = createFakePi(events);
  const piB = createFakePi(events);

  installModularFooter(piA.pi);
  const aCtx = setupExtensionHarness();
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

  const bCtx = setupExtensionHarness();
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
