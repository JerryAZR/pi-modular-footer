import test from "node:test";
import assert from "node:assert/strict";
import {
  MODULAR_FOOTER_FOCUS_CHANGED,
  MODULAR_FOOTER_INPUT,
  MODULAR_FOOTER_REGISTER_WIDGET,
  MODULAR_FOOTER_UNHANDLED_INPUT,
  MODULAR_FOOTER_UPDATE_WIDGET,
  MODULAR_FOOTER_UNREGISTER_WIDGET,
} from "../src/events.ts";
import { Editor } from "@earendil-works/pi-tui";
import { resolveFocusedComposer } from "../src/composer.ts";
import { KEYS, makeComposer, setupHarness } from "./helpers/host-harness.ts";

function focusTrace(env: ReturnType<typeof setupHarness>) {
  const trace: Array<{ id: string; focused: boolean }> = [];
  env.events.on(MODULAR_FOOTER_FOCUS_CHANGED, (data) => trace.push(data as any));
  return trace;
}

function rejectAllInput(env: ReturnType<typeof setupHarness>) {
  const seen: Array<{ id: string; data: string; token: number }> = [];
  env.events.on(MODULAR_FOOTER_INPUT, (data) => {
    const payload = data as { id: string; data: string; token: number };
    seen.push(payload);
    env.events.emit(MODULAR_FOOTER_UNHANDLED_INPUT, {
      id: payload.id,
      data: payload.data,
      token: payload.token,
    });
  });
  return seen;
}

function entryWidgets(env: ReturnType<typeof setupHarness>) {
  env.register({ id: "status", kind: "flow", content: ["status"] });
  env.register({ id: "print.a", kind: "flow", content: ["A"], focusable: true });
  env.register({ id: "print.b", kind: "dedicated", content: ["B"], focusable: true });
  env.render(80);
}

test("key release events are ignored for entry and navigation", () => {
  const env = setupHarness();
  const seen = rejectAllInput(env);
  env.register({ id: "a", kind: "flow", content: ["a"], focusable: true });
  env.register({ id: "b", kind: "flow", content: ["b"], focusable: true });
  env.render(20);

  // Release of plain Down must not enter footer focus.
  assert.equal(env.send(KEYS.downRelease), undefined);
  assert.equal(env.focusedWidget(), undefined);

  env.send(KEYS.altDown);
  assert.equal(env.focusedWidget(), "a");

  // Release of Right must not move focus or reach the widget.
  assert.deepEqual(env.send(KEYS.rightRelease), { consume: true });
  assert.equal(env.focusedWidget(), "a");
  assert.equal(seen.length, 0);

  env.send(KEYS.right);
  assert.equal(env.focusedWidget(), "b");
  assert.equal(seen.length, 1);

  env.send(KEYS.rightRelease);
  assert.equal(env.focusedWidget(), "b");
  assert.equal(seen.length, 1);
  env.host.shutdown();
});

test("Alt+Down enters footer focus on first focusable widget and consumes the key", () => {
  const env = setupHarness();
  const trace = focusTrace(env);
  entryWidgets(env);

  const result = env.send(KEYS.altDown);
  assert.deepEqual(result, { consume: true });
  assert.deepEqual(trace, [{ id: "print.a", focused: true }]);
  env.host.shutdown();
});

test("plain Down enters only for an empty composer with no autocomplete", () => {
  const env = setupHarness({ composer: makeComposer({ text: "hello" }) });
  const trace = focusTrace(env);
  entryWidgets(env);
  assert.equal(env.send(KEYS.down), undefined);
  assert.deepEqual(trace, []);

  env.composer.setText("");
  assert.deepEqual(env.send(KEYS.down), { consume: true });
  assert.deepEqual(trace, [{ id: "print.a", focused: true }]);
  env.host.shutdown();

  const autocompleteEnv = setupHarness({ composer: makeComposer({ text: "", autocomplete: true }) });
  entryWidgets(autocompleteEnv);
  assert.equal(autocompleteEnv.send(KEYS.down), undefined);
  autocompleteEnv.host.shutdown();
});

test("entry keys are ignored when composer is not focused or no focusable widget is rendered", () => {
  const env = setupHarness();
  entryWidgets(env);
  env.setFocusedComponent({ handleInput() {}, getValue: () => "" });
  assert.equal(env.send(KEYS.altDown), undefined);
  assert.equal(env.send(KEYS.down), undefined);

  const noFocusable = setupHarness();
  noFocusable.register({ id: "status", kind: "flow", content: ["status"] });
  noFocusable.register({ id: "empty", kind: "flow", content: [""], focusable: true });
  noFocusable.render(80);
  assert.equal(noFocusable.send(KEYS.altDown), undefined);
  assert.equal(noFocusable.send(KEYS.down), undefined);
  env.host.shutdown();
  noFocusable.host.shutdown();
});

test("directional navigation runs only after the focused widget declines", () => {
  const env = setupHarness();
  const trace = focusTrace(env);
  const seen = rejectAllInput(env);
  env.register({ id: "a", kind: "flow", content: ["a"], focusable: true });
  env.register({ id: "nonfocusable", kind: "flow", content: ["x"] });
  env.register({ id: "b", kind: "flow", content: ["b"], focusable: true });
  env.register({ id: "c", kind: "flow", content: ["c"], focusable: true });
  env.register({ id: "d", kind: "dedicated", content: ["d"], focusable: true });
  // Unkeyed widgets sort by id, so nonfocusable is last in flow row 1.
  env.render(20); // row1: [a, b, c, nonfocusable]; row2: [d]

  env.send(KEYS.altDown);
  assert.equal(env.focusedWidget(), "a");
  env.send(KEYS.right);
  assert.equal(env.focusedWidget(), "b");
  env.send(KEYS.right);
  assert.equal(env.focusedWidget(), "c");
  env.send(KEYS.right); // no neighbor in row
  assert.equal(env.focusedWidget(), "c");
  env.send(KEYS.left);
  assert.equal(env.focusedWidget(), "b");
  env.send(KEYS.down);
  assert.equal(env.focusedWidget(), "d");
  env.send(KEYS.up);
  assert.equal(env.focusedWidget(), "c");
  env.send(KEYS.left);
  assert.equal(env.focusedWidget(), "b");
  env.send(KEYS.left);
  assert.equal(env.focusedWidget(), "a");
  env.send(KEYS.up); // no row above: exits footer focus back to the composer
  assert.equal(env.focusedWidget(), undefined);
  assert.deepEqual(trace.at(-1), { id: "a", focused: false });
  assert.equal(seen.length, 9);
  assert.ok(trace.every((event) => event.id !== "nonfocusable"));
  // Footer no longer holds focus: ordinary keys pass through.
  assert.equal(env.send("x"), undefined);
  env.host.shutdown();
});

test("Up at the top returns focus to the composer only after the widget declines", () => {
  const env = setupHarness();
  const trace = focusTrace(env);
  entryWidgets(env);
  let handleUp = true;
  env.events.on(MODULAR_FOOTER_INPUT, (data) => {
    if (handleUp) return; // handled by the widget (for example inner navigation)
    const payload = data as { id: string; data: string; token: number };
    env.events.emit(MODULAR_FOOTER_UNHANDLED_INPUT, {
      id: payload.id,
      data: payload.data,
      token: payload.token,
    });
  });

  env.send(KEYS.altDown);
  assert.equal(env.focusedWidget(), "print.a");
  env.send(KEYS.up);
  assert.equal(env.focusedWidget(), "print.a");
  assert.deepEqual(trace, [{ id: "print.a", focused: true }]);

  handleUp = false;
  assert.deepEqual(env.send(KEYS.up), { consume: true });
  assert.equal(env.focusedWidget(), undefined);
  assert.deepEqual(trace, [
    { id: "print.a", focused: true },
    { id: "print.a", focused: false },
  ]);
  // Focus is back on the composer: ordinary keys pass through.
  assert.equal(env.send("x"), undefined);
  env.host.shutdown();
});

test("handled keys do not trigger host fallback; Escape exits only after decline", () => {
  const env = setupHarness();
  const trace = focusTrace(env);
  entryWidgets(env);
  const seen: string[] = [];
  let handleEscape = true;
  env.events.on(MODULAR_FOOTER_INPUT, (data) => {
    const payload = data as { id: string; data: string; token: number };
    seen.push(payload.data);
    if (handleEscape) return; // handled by widget
    env.events.emit(MODULAR_FOOTER_UNHANDLED_INPUT, {
      id: payload.id,
      data: payload.data,
      token: payload.token,
    });
  });

  env.send(KEYS.altDown);
  env.send(KEYS.escape);
  assert.equal(env.focusedWidget(), "print.a");
  assert.deepEqual(trace, [{ id: "print.a", focused: true }]);

  handleEscape = false;
  env.send(KEYS.escape);
  assert.equal(env.focusedWidget(), undefined);
  assert.deepEqual(trace, [
    { id: "print.a", focused: true },
    { id: "print.a", focused: false },
  ]);
  // Footer no longer holds focus: ordinary keys pass through.
  assert.equal(env.send("x"), undefined);
  env.host.shutdown();
});

test("Tab is not a host traversal key", () => {
  const env = setupHarness();
  const seen = rejectAllInput(env);
  entryWidgets(env);
  env.send(KEYS.altDown);
  env.send(KEYS.tab);
  assert.equal(env.focusedWidget(), "print.a");
  assert.equal(seen.length, 1);
  env.host.shutdown();
});

test("unhandled-input requires a synchronous reply with matching id and token", async () => {
  const env = setupHarness();
  entryWidgets(env);
  let mode: "handled" | "wrongToken" | "late" = "handled";
  env.events.on(MODULAR_FOOTER_INPUT, (data) => {
    const payload = data as { id: string; data: string; token: number };
    if (mode === "wrongToken") {
      env.events.emit(MODULAR_FOOTER_UNHANDLED_INPUT, {
        id: payload.id,
        data: payload.data,
        token: payload.token + 99,
      });
    } else if (mode === "late") {
      setTimeout(() => {
        env.events.emit(MODULAR_FOOTER_UNHANDLED_INPUT, {
          id: payload.id,
          data: payload.data,
          token: payload.token,
        });
      }, 0);
    }
  });

  env.send(KEYS.altDown);
  mode = "wrongToken";
  env.send(KEYS.escape);
  assert.equal(env.focusedWidget(), "print.a");
  mode = "late";
  env.send(KEYS.escape);
  await env.wait();
  assert.equal(env.focusedWidget(), "print.a");
  env.host.shutdown();
});

test("focused widget disappears or becomes non-focusable: footer focus exits", () => {
  const env = setupHarness();
  const trace = focusTrace(env);
  entryWidgets(env);
  env.send(KEYS.altDown);

  env.events.emit(MODULAR_FOOTER_UPDATE_WIDGET, { id: "print.a", focusable: false });
  assert.equal(env.focusedWidget(), undefined);
  assert.deepEqual(trace, [
    { id: "print.a", focused: true },
    { id: "print.a", focused: false },
  ]);

  env.render(80);
  env.send(KEYS.altDown);
  assert.equal(env.focusedWidget(), "print.b");
  env.events.emit(MODULAR_FOOTER_UNREGISTER_WIDGET, { id: "print.b" });
  assert.equal(env.focusedWidget(), undefined);
  env.host.shutdown();
});

test("focusable empty-content update exits focus", () => {
  const env = setupHarness();
  entryWidgets(env);
  env.send(KEYS.altDown);
  env.events.emit(MODULAR_FOOTER_UPDATE_WIDGET, { id: "print.a", content: [""] });
  assert.equal(env.focusedWidget(), undefined);
  env.host.shutdown();
});

test("an Editor overlay with different text is not mistaken for the composer", () => {
  const tui = { requestRender() {} } as any;
  const theme = { borderColor: (text: string) => text } as any;
  const modal = new Editor(tui, theme);
  modal.setText("dialog");
  assert.equal(resolveFocusedComposer(modal, "composer text"), undefined);

  const main = new Editor(tui, theme);
  main.setText("composer text");
  assert.equal(resolveFocusedComposer(main, "composer text"), main);
});

test("focus moving to an overlay exits footer focus and lets keys through", () => {
  const env = setupHarness();
  const trace = focusTrace(env);
  entryWidgets(env);
  env.send(KEYS.altDown);
  assert.equal(env.focusedWidget(), "print.a");

  env.setFocusedComponent({ handleInput() {}, getValue: () => "" });
  assert.equal(env.send("x"), undefined);
  assert.equal(env.focusedWidget(), undefined);
  assert.deepEqual(trace, [
    { id: "print.a", focused: true },
    { id: "print.a", focused: false },
  ]);
  env.host.shutdown();
});

test("overriding a focused widget exits focus cleanly", () => {
  const env = setupHarness();
  const trace = focusTrace(env);
  env.register({ id: "print.a", kind: "flow", content: ["A"], focusable: true, key: "print" });
  env.render(80);
  env.send(KEYS.altDown);
  assert.equal(env.focusedWidget(), "print.a");

  env.events.emit(MODULAR_FOOTER_REGISTER_WIDGET, {
    id: "print.a2",
    kind: "flow",
    content: ["A2"],
    focusable: true,
    key: "print",
    override: true,
  });
  assert.equal(env.focusedWidget(), undefined);
  assert.deepEqual(trace, [
    { id: "print.a", focused: true },
    { id: "print.a", focused: false },
  ]);

  assert.equal(env.render(80)[0]?.includes("A2"), true);
  env.send(KEYS.altDown);
  assert.equal(env.focusedWidget(), "print.a2");
  env.host.shutdown();
});

test("render at width 0 clears boxes and exits focus", () => {
  const env = setupHarness();
  const trace = focusTrace(env);
  entryWidgets(env);
  env.send(KEYS.altDown);
  assert.equal(env.focusedWidget(), "print.a");

  assert.deepEqual(env.render(0), []);
  assert.equal(env.focusedWidget(), undefined);
  assert.deepEqual(trace, [
    { id: "print.a", focused: true },
    { id: "print.a", focused: false },
  ]);
  assert.equal(env.send(KEYS.altDown), undefined);
  env.host.shutdown();
});

test("external footer disposal exits focus and stops consuming input", () => {
  const env = setupHarness();
  const trace = focusTrace(env);
  entryWidgets(env);
  env.send(KEYS.altDown);
  assert.equal(env.focusedWidget(), "print.a");

  env.footer!.dispose!();
  assert.equal(env.focusedWidget(), undefined);
  assert.deepEqual(trace, [
    { id: "print.a", focused: true },
    { id: "print.a", focused: false },
  ]);
  assert.equal(env.send(KEYS.altDown), undefined);
  env.host.shutdown();
});

test("keyed collision requires override and override keeps the key slot", () => {
  const env = setupHarness();
  env.register({ id: "builtin.model", kind: "flow", content: ["builtin"], key: "model" });
  env.register({ id: "aaa", kind: "flow", content: ["aaa"], key: "aaa" });
  env.register({ id: "other", kind: "flow", content: ["other"] });
  // Key order alone would put aaa first; the built-in slot leads regardless.
  assert.equal(env.render(80)[0]?.trimEnd(), "builtin │ aaa │ other");

  env.register({ id: "provider.model", kind: "flow", content: ["provider"], key: "model" });
  assert.equal(env.render(80)[0]?.trimEnd(), "builtin │ aaa │ other");
  assert.match(env.notifications[0]?.[0] ?? "", /conflicts with existing widget/);

  env.register({ id: "provider.model", kind: "flow", content: ["provider"], key: "model", override: true });
  assert.equal(env.render(80)[0]?.trimEnd(), "provider │ aaa │ other");
  env.host.shutdown();
});
