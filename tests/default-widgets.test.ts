import test from "node:test";
import assert from "node:assert/strict";
import { join, resolve, sep } from "node:path";
import {
  colorToOkhsl,
  colorToRgb,
  okhslColor,
  rgbColor,
  visibleWidth,
  type Color,
} from "@earendil-works/pi-tui";
import { FakeEvents, createFakePi } from "./helpers/host-harness.ts";
import { FooterHost } from "../src/host.ts";
import { installModularFooter } from "../src/install.ts";
import {
  MODULAR_FOOTER_REGISTER_WIDGET,
  MODULAR_FOOTER_UNREGISTER_WIDGET,
} from "../src/events.ts";
import type { FooterRegisterWidgetEvent } from "../src/types.ts";
import {
  computeUsageTotals,
  formatCwdForFooter,
  formatGitWidget,
  formatModelWidget,
  formatStatusesWidget,
  formatTokenCount,
  formatUsageWidget,
  parseGitStatus,
  thinkingColorFor,
  type GitStatus,
} from "../src/defaults.ts";

const COLOR_CODES: Record<string, number> = {
  muted: 90,
  accent: 91,
  success: 92,
  warning: 93,
  error: 94,
  dim: 95,
  thinkingOff: 100,
  thinkingMinimal: 101,
  thinkingLow: 102,
  thinkingMedium: 103,
  thinkingHigh: 104,
  thinkingXhigh: 105,
  thinkingMax: 106,
};

const BASE_COLORS: Record<"success" | "warning" | "error", Color> = {
  success: okhslColor(159, 0.59, 0.67),
  warning: okhslColor(83, 0.88, 0.67),
  error: okhslColor(20, 0.72, 0.67),
};

function makeTheme() {
  return {
    appearance: "dark" as const,
    colors: BASE_COLORS,
    fg(color: string, text: string) {
      const code = COLOR_CODES[color];
      if (code === undefined) throw new Error(`unexpected theme color: ${color}`);
      return `\x1b[38;5;${code}m${text}\x1b[39m`;
    },
    bold(text: string) {
      return `\x1b[1m${text}\x1b[22m`;
    },
    style(text: string, options: { fg?: Color; bold?: boolean }) {
      let out = text;
      if (options.fg) {
        const { r, g, b } = colorToRgb(options.fg);
        out = `\x1b[38;2;${r};${g};${b}m${out}\x1b[39m`;
      }
      if (options.bold) out = `\x1b[1m${out}\x1b[22m`;
      return out;
    },
  };
}

const stripAnsi = (text: string) => text.replace(/\x1b\[[0-9;]*m/g, "");
const colored = (color: string, text: string) =>
  `\x1b[38;5;${COLOR_CODES[color]}m${text}\x1b[39m`;

function usage(values: {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}) {
  return { ...values, totalTokens: values.input + values.output + values.cacheRead + values.cacheWrite };
}

function usageMessage(values: {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}) {
  return {
    type: "message",
    id: "usage-message",
    parentId: null,
    timestamp: "",
    message: { role: "assistant", usage: usage(values) },
  };
}
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function findTrueColor(line: string, text: string) {
  const match = new RegExp(
    `\x1b\\[38;2;(\\d+);(\\d+);(\\d+)m${escapeRegExp(text)}\x1b\\[39m`,
  ).exec(line);
  assert.ok(match, `expected truecolor segment for ${text}`);
  return {
    code: `\x1b[38;2;${match[1]};${match[2]};${match[3]}m`,
    segment: match[0],
    r: Number(match[1]),
    g: Number(match[2]),
    b: Number(match[3]),
  };
}

function expectBrightFill(line: string, text: string, token: "success" | "warning" | "error") {
  const fill = findTrueColor(line, text);
  assert.ok(line.includes(`\x1b[1m${fill.segment}\x1b[22m`), "filled bar should be bold");
  const base = colorToOkhsl(BASE_COLORS[token]);
  const actual = colorToOkhsl(rgbColor(fill.r, fill.g, fill.b));
  assert.ok(actual.l > base.l + 0.03, `expected brighter ${token} fill (${actual.l} vs ${base.l})`);
  assert.ok(actual.s >= base.s - 0.01, `expected saturated ${token} fill`);
  return fill;
}

function setupDefaultHost(
  options: { preStartRegistrations?: Array<Partial<FooterRegisterWidgetEvent>> } = {},
) {
  const events = new FakeEvents();
  const notifications: Array<[string, string]> = [];
  const theme = makeTheme();
  const home = process.env.HOME || process.env.USERPROFILE;
  const cwd = home ? join(home, "projects", "demo") : resolve("projects", "demo");
  const fakePi = createFakePi(events);

  let sessionName = "Work title";
  let sessionEntries: any[] = [];
  let leafId: string | null = null;
  let leafCounter = 0;
  let getEntriesCalls = 0;
  // Mirrors Pi's FooterDataProvider: methods use `this`, so calling an extracted
  // callback without its receiver must fail.
  class FakeFooterData {
    readonly branchChangeCallbacks = new Set<() => void>();
    readonly extensionStatuses = new Map<string, string>();
    branch: string | null = "main";
    getGitBranch() {
      return this.branch;
    }
    onBranchChange(callback: () => void) {
      this.branchChangeCallbacks.add(callback);
      return () => this.branchChangeCallbacks.delete(callback);
    }
    getExtensionStatuses() {
      return this.extensionStatuses;
    }
    setStatus(key: string, text: string | undefined) {
      if (text === undefined) this.extensionStatuses.delete(key);
      else this.extensionStatuses.set(key, text);
    }
    getAvailableProviderCount() {
      return 1;
    }
  }
  const footerData = new FakeFooterData();
  const statusCallbacks: Array<(status: GitStatus | undefined) => void> = [];
  const model = { id: "model-a", provider: "ignored-provider", reasoning: true };
  let contextUsage: { tokens: number | null; contextWindow: number; percent: number | null } = {
    tokens: 51200,
    contextWindow: 128000,
    percent: 40,
  };

  let footer: { render(width: number): string[]; dispose?(): void } | undefined;
  const tui = { requestRender() {}, getFocusedComponent: () => null };
  const ctx: any = {
    hasUI: true,
    cwd,
    sessionManager: {
      getSessionName: () => sessionName,
      getSessionId: () => "session-1",
      getLeafId: () => leafId,
      getEntries: () => {
        getEntriesCalls++;
        return sessionEntries;
      },
    },
    model,
    getContextUsage: () => contextUsage,
    thinkingLevel: "high",
    ui: {
      theme,
      notify(message: string, type: string) {
        notifications.push([message, type]);
      },
      setFooter(factory: any) {
        footer = factory ? factory(tui, theme, footerData) : undefined;
      },
      onTerminalInput() {
        return () => {};
      },
      getEditorText() {
        return "";
      },
      setStatus(key: string, text: string | undefined) {
        footerData.setStatus(key, text);
        tui.requestRender();
      },
    },
  };

  const host = new FooterHost(fakePi.pi, {
    defaults: true,
    readGitStatus: (_cwd, callback) => {
      statusCallbacks.push(callback);
    },
  });
  host.listen();
  // Registrations emitted before host.start() model a provider's session_start
  // handler running before the host's (extension load-order race).
  for (const payload of options.preStartRegistrations ?? []) {
    events.emit(MODULAR_FOOTER_REGISTER_WIDGET, payload);
  }
  host.start(ctx);

  return {
    ctx,
    events,
    host,
    notifications,
    fakePi,
    expectedCwd: formatCwdForFooter(cwd, home),
    setSessionName(name: string) {
      sessionName = name;
    },
    setEntries(entries: any[]) {
      sessionEntries = entries;
      leafId = `leaf-${++leafCounter}`;
    },
    usageReads() {
      return getEntriesCalls;
    },
    setBranch(next: string | null) {
      footerData.branch = next;
      for (const callback of [...footerData.branchChangeCallbacks]) callback();
    },
    setContextUsage(next: {
      tokens: number | null;
      contextWindow: number;
      percent: number | null;
    }) {
      contextUsage = next;
    },
    footerData,
    resolveGitStatus(status: GitStatus | undefined) {
      const callback = statusCallbacks.shift();
      assert.ok(callback, "expected a pending git status read");
      callback(status);
    },
    hasPendingGitStatus() {
      return statusCallbacks.length > 0;
    },
    register(payload: unknown) {
      events.emit(MODULAR_FOOTER_REGISTER_WIDGET, payload);
    },
    render(width = 160) {
      return footer!.render(width);
    },
  };
}

test("default widgets render cwd, git state, and model with thinking level colors", () => {
  const env = setupDefaultHost();

  const raw = env.render()[0]!;
  assert.equal(
    stripAnsi(raw).trimEnd(),
    `${env.expectedCwd} │ ⎇ main │ model-a • high │ context: ━━━━━━━━━━ 40% 51.2K/128K`,
  );
  assert.ok(raw.includes(colored("muted", env.expectedCwd)));
  assert.ok(raw.includes(colored("muted", "⎇ main")));
  assert.ok(raw.includes(colored("dim", "context:")));
  const fill = expectBrightFill(raw, "━━━━", "success");
  assert.ok(raw.includes(colored("dim", "━━━━━━")));
  assert.equal(findTrueColor(raw, "40%").code, fill.code);
  assert.ok(raw.includes(colored("muted", "51.2K/128K")));
  assert.ok(raw.includes(colored("thinkingHigh", "model-a")));
  assert.ok(raw.includes(colored("dim", " • ")));
  assert.ok(raw.includes(colored("thinkingHigh", "high")));
  assert.ok(!raw.includes("thinking:"));
  assert.ok(!stripAnsi(raw).includes("Work title"));

  env.resolveGitStatus({ dirty: true, conflicted: false, ahead: 2, behind: 1 });
  const dirtyRaw = env.render()[0]!;
  assert.ok(stripAnsi(dirtyRaw).includes("⎇ main* ↑2 ↓1"));
  assert.ok(dirtyRaw.includes(colored("warning", "⎇ main* ↑2 ↓1")));

  env.setBranch("feature");
  const branchRaw = env.render()[0]!;
  assert.ok(stripAnsi(branchRaw).includes("⎇ feature"));
  assert.ok(branchRaw.includes(colored("muted", "⎇ feature")));
  assert.ok(env.hasPendingGitStatus());

  env.resolveGitStatus({ dirty: false, conflicted: false, ahead: 0, behind: 0 });
  const cleanRaw = env.render()[0]!;
  assert.ok(cleanRaw.includes(colored("success", "⎇ feature")));

  env.ctx.thinkingLevel = "medium";
  env.ctx.model = { id: "model-b", provider: "ignored-provider", reasoning: true };
  void env.fakePi.emit("model_select", { type: "model_select" }, env.ctx);
  void env.fakePi.emit("thinking_level_select", { type: "thinking_level_select" }, env.ctx);
  const levelRaw = env.render()[0]!;
  assert.ok(stripAnsi(levelRaw).includes("model-b • medium"));
  assert.ok(levelRaw.includes(colored("thinkingMedium", "model-b")));
  assert.ok(levelRaw.includes(colored("thinkingMedium", "medium")));

  env.setSessionName("Renamed");
  void env.fakePi.emit("session_info_changed", { type: "session_info_changed", name: "Renamed" }, env.ctx);
  assert.ok(!stripAnsi(env.render()[0]!).includes("Renamed"));

  env.ctx.model = { id: "model-b", provider: "ignored-provider", reasoning: false };
  void env.fakePi.emit("model_select", { type: "model_select" }, env.ctx);
  const noThinking = stripAnsi(env.render()[0]!);
  assert.ok(noThinking.includes("model-b"));
  assert.ok(!noThinking.includes("•"));
  assert.ok(!noThinking.includes("medium"));

  env.host.shutdown();
});

test("context widget renders a progress bar with threshold colors and unknown state", () => {
  const env = setupDefaultHost();
  const lineAt = (percent: number | null) => {
    env.setContextUsage({
      tokens: percent === null ? null : Math.round((percent / 100) * 128000),
      contextWindow: 128000,
      percent,
    });
    return env.render()[0]!;
  };

  let line = lineAt(40);
  assert.ok(stripAnsi(line).includes("context: ━━━━━━━━━━ 40% 51.2K/128K"));
  let fill = expectBrightFill(line, "━━━━", "success");
  assert.ok(line.includes(colored("dim", "━━━━━━")));
  assert.equal(findTrueColor(line, "40%").code, fill.code);
  assert.ok(line.includes(colored("muted", "51.2K/128K")));

  line = lineAt(50);
  assert.ok(stripAnsi(line).includes("context: ━━━━━━━━━━ 50% 64K/128K"));
  fill = expectBrightFill(line, "━━━━━", "warning");
  assert.ok(line.includes(colored("dim", "━━━━━")));
  assert.equal(findTrueColor(line, "50%").code, fill.code);
  assert.ok(line.includes(colored("muted", "64K/128K")));

  line = lineAt(76);
  assert.ok(stripAnsi(line).includes("context: ━━━━━━━━━━ 76% 97.3K/128K"));
  fill = expectBrightFill(line, "━━━━━━━━", "error");
  assert.ok(line.includes(colored("dim", "━━")));
  assert.equal(findTrueColor(line, "76%").code, fill.code);
  assert.ok(line.includes(colored("muted", "97.3K/128K")));

  const unknown = lineAt(null);
  assert.ok(stripAnsi(unknown).includes("context: ━━━━━━━━━━ ?/128K"));
  assert.ok(unknown.includes(colored("dim", "━━━━━━━━━━")));
  assert.ok(unknown.includes(colored("muted", "?/128K")));
  assert.ok(!unknown.includes("\x1b[1m"));

  env.setContextUsage({ tokens: 51200, contextWindow: 128000, percent: 40 });
  env.fakePi.emit("message_end", { type: "message_end" }, env.ctx);
  line = env.render()[0]!;
  assert.equal(findTrueColor(line, "40%").code, expectBrightFill(line, "━━━━", "success").code);

  env.host.shutdown();
});

test("installModularFooter enables default widgets", () => {
  const events = new FakeEvents();
  const fakePi = createFakePi(events);
  installModularFooter(fakePi.pi);

  const theme = makeTheme();
  const home = process.env.HOME || process.env.USERPROFILE;
  const cwd = home ? join(home, "projects") : resolve("projects");
  const footerData = {
    getGitBranch: () => null,
    onBranchChange: () => () => {},
    getExtensionStatuses: () => new Map<string, string>(),
    getAvailableProviderCount: () => 1,
  };
  let footer: { render(width: number): string[] } | undefined;
  const ctx: any = {
    hasUI: true,
    cwd,
    sessionManager: {
      getSessionName: () => "Installed title",
      getSessionId: () => "installed-session",
      getLeafId: () => null,
      getEntries: () => [],
    },
    model: { id: "installed-model", provider: "ignored", reasoning: true },
    thinkingLevel: "low",
    ui: {
      theme,
      notify() {},
      setFooter(factory: any) {
        footer = factory
          ? factory({ requestRender() {}, getFocusedComponent: () => null }, theme, footerData)
          : undefined;
      },
      onTerminalInput() {
        return () => {};
      },
      getEditorText() {
        return "";
      },
    },
  };

  for (const handler of fakePi.handlers.get("session_start") ?? []) {
    handler({ type: "session_start", reason: "startup" }, ctx);
  }
  const line = stripAnsi(footer!.render(140)[0]!).trimEnd();
  assert.ok(line.includes(formatCwdForFooter(cwd, home)));
  assert.ok(!line.includes("Installed title"));
  assert.ok(line.includes("installed-model • low"));
  assert.ok(!line.includes("ignored"));

  for (const handler of fakePi.handlers.get("session_shutdown") ?? []) {
    handler({ type: "session_shutdown", reason: "quit" }, ctx);
  }
});

test("provider overrides a default widget by key only with override: true", () => {
  const env = setupDefaultHost();
  const before = stripAnsi(env.render()[0]!).trimEnd();

  env.register({
    id: "provider.model",
    kind: "flow",
    content: ["custom model"],
    key: "model",
  });
  assert.equal(stripAnsi(env.render()[0]!).trimEnd(), before);
  assert.match(env.notifications[0]?.[0] ?? "", /conflicts with existing widget/);

  env.register({
    id: "provider.model",
    kind: "flow",
    content: ["custom model"],
    key: "model",
    override: true,
  });
  const after = stripAnsi(env.render()[0]!).trimEnd();
  assert.equal(after, before.replace("model-a • high", "custom model"));

  env.ctx.model = { id: "model-b", provider: "ignored-provider", reasoning: true };
  void env.fakePi.emit("model_select", { type: "model_select" }, env.ctx);
  assert.ok(stripAnsi(env.render()[0]!).includes("custom model"));
  assert.ok(!stripAnsi(env.render()[0]!).includes("model-b"));

  env.host.shutdown();
});

test("each band orders built-in slots first, then keyed by key, then unkeyed by id", () => {
  const env = setupDefaultHost({
    preStartRegistrations: [
      { id: "z.flow", kind: "flow", content: ["z-flow"] },
      { id: "kimi.monthly", kind: "flow", content: ["kimi-monthly"], key: "kimi.monthly" },
      { id: "a.flow", kind: "flow", content: ["a-flow"] },
      { id: "kimi.5h", kind: "flow", content: ["kimi-5h"], key: "kimi.5h" },
      { id: "z.ded", kind: "dedicated", content: ["z-ded"], key: "zz.ded" },
      { id: "a.ded", kind: "dedicated", content: ["a-ded"], key: "aa.ded" },
      { id: "grid", kind: "dedicated", content: ["grid-row"] },
    ],
  });
  env.ctx.ui.setStatus("alpha", "alpha: ok");
  const lines = env.render(300).map((line) => stripAnsi(line).trimEnd());
  assert.equal(lines.length, 5);

  const flow = lines[0]!;
  const positions = [
    env.expectedCwd,
    "model-a • high",
    "context:",
    "kimi-5h",
    "kimi-monthly",
    "a-flow",
    "z-flow",
  ].map((text) => flow.indexOf(text));
  assert.ok(positions.every((index) => index >= 0), flow);
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b), flow);

  assert.equal(lines[1], "alpha: ok");
  assert.equal(lines[2], "a-ded");
  assert.equal(lines[3], "z-ded");
  assert.equal(lines[4], "grid-row");
  env.host.shutdown();
});

test("widget order is stable across unregister and re-register", () => {
  const env = setupDefaultHost();
  env.register({ id: "z.flow", kind: "flow", content: ["ZZ"] });
  env.register({ id: "a.flow", kind: "flow", content: ["AA"] });
  const flowLine = () => stripAnsi(env.render(300)[0]!).trimEnd();
  assert.ok(flowLine().endsWith(" AA │ ZZ"));

  env.events.emit(MODULAR_FOOTER_UNREGISTER_WIDGET, { id: "a.flow" });
  assert.ok(flowLine().endsWith(" ZZ"));
  assert.ok(!flowLine().includes("AA"));

  env.register({ id: "a.flow", kind: "flow", content: ["AA"] });
  assert.ok(flowLine().endsWith(" AA │ ZZ"));
  env.host.shutdown();
});

test("default slots are scoped to the band of their definition kind", () => {
  const flowEnv = setupDefaultHost();
  flowEnv.register({
    id: "provider.statuses",
    kind: "flow",
    content: ["statuses-flow"],
    key: "statuses",
    override: true,
  });
  flowEnv.register({
    id: "provider.early",
    kind: "flow",
    content: ["early-flow"],
    key: "aaa.flow",
  });
  const flowLine = stripAnsi(flowEnv.render(300)[0]!).trimEnd();
  assert.ok(flowLine.indexOf("early-flow") < flowLine.indexOf("statuses-flow"), flowLine);
  flowEnv.host.shutdown();

  const dedicatedEnv = setupDefaultHost();
  dedicatedEnv.ctx.ui.setStatus("alpha", "alpha: ok");
  dedicatedEnv.register({
    id: "provider.model",
    kind: "dedicated",
    content: ["model-ded"],
    key: "model",
    override: true,
  });
  dedicatedEnv.register({
    id: "provider.ded",
    kind: "dedicated",
    content: ["aaa-ded"],
    key: "aaa.ded",
  });
  const lines = dedicatedEnv.render(300).map((line) => stripAnsi(line).trimEnd());
  assert.equal(lines[1], "alpha: ok");
  assert.equal(lines[2], "aaa-ded");
  assert.equal(lines[3], "model-ded");
  dedicatedEnv.host.shutdown();
});

test("built-in slot ownership follows key claims; duplicate ids are rejected", () => {
  const env = setupDefaultHost();
  env.register({ id: "modular-footer.model", kind: "flow", content: ["id-owned"], key: "x.other" });
  env.register({
    id: "provider.model",
    kind: "flow",
    content: ["key-owned"],
    key: "model",
    override: true,
  });
  const line = stripAnsi(env.render(300)[0]!).trimEnd();
  assert.ok(line.includes("key-owned │ context:"), line);
  assert.ok(line.endsWith(" │ id-owned"), line);

  env.register({ id: "provider.other", kind: "flow", content: ["first"] });
  env.register({ id: "provider.other", kind: "flow", content: ["second"], override: true });
  const updated = stripAnsi(env.render(300)[0]!).trimEnd();
  assert.ok(updated.includes("first"), updated);
  assert.ok(!updated.includes("second"), updated);
  const warnings = env.notifications.map(([message]) => message).join("\n");
  assert.match(warnings, /cannot be overridden/);
  env.host.shutdown();
});

test("default yields to a provider that claimed its key before default registration", () => {
  const env = setupDefaultHost({
    preStartRegistrations: [
      { id: "provider.claimed", kind: "flow", content: ["claimed-model"], key: "model" },
    ],
  });
  const line = stripAnsi(env.render(300)[0]!).trimEnd();
  assert.ok(line.includes("claimed-model │ context:"), line);
  assert.ok(!line.includes("model-a"), line);
  env.host.shutdown();
});

test("keyed and unkeyed ordering uses locale-independent code-unit order", () => {
  const env = setupDefaultHost();
  env.register({ id: "a.flow", kind: "flow", content: ["lower-id"] });
  env.register({ id: "B.flow", kind: "flow", content: ["upper-id"] });
  env.register({ id: "provider.a", kind: "flow", content: ["lower-key"], key: "a.key" });
  env.register({ id: "provider.B", kind: "flow", content: ["upper-key"], key: "B.key" });
  const line = stripAnsi(env.render(300)[0]!).trimEnd();
  const positions = ["upper-key", "lower-key", "upper-id", "lower-id"].map((text) =>
    line.indexOf(text),
  );
  assert.ok(positions.every((index) => index >= 0), line);
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b), line);
  env.host.shutdown();
});

test("statuses default widget renders sorted sanitized extension statuses on a dedicated row", () => {
  const env = setupDefaultHost();
  assert.equal(env.render(160).length, 1);

  env.ctx.ui.setStatus("zeta", "zeta: done");
  env.ctx.ui.setStatus("alpha", "\x1b[32malpha:\tready\n now\x1b[39m");
  env.ctx.ui.setStatus("empty", " \n\t ");
  let lines = env.render(160);
  assert.equal(lines.length, 2);
  assert.ok(!stripAnsi(lines[0]!).includes("zeta"));
  assert.equal(
    lines[1]!.trimEnd(),
    "\x1b[32malpha: ready now\x1b[39m zeta: done",
  );
  assert.equal(visibleWidth(lines[1]!), 160);

  env.ctx.ui.setStatus("zeta", undefined);
  env.ctx.ui.setStatus("alpha", "alpha: updated");
  lines = env.render(40);
  assert.equal(stripAnsi(lines.at(-1)!).trimEnd(), "alpha: updated");
  assert.equal(visibleWidth(lines.at(-1)!), 40);

  env.ctx.ui.setStatus("alpha", "x".repeat(100));
  lines = env.render(20);
  assert.equal(visibleWidth(lines.at(-1)!), 20);
  assert.equal(stripAnsi(lines.at(-1)!).trimEnd(), `${"x".repeat(17)}...`);

  env.ctx.ui.setStatus("alpha", undefined);
  assert.equal(env.render(160).length, 1);

  env.host.shutdown();
});

test("formatStatusesWidget sorts keys, sanitizes whitespace, and hides empty statuses", () => {
  assert.deepEqual(formatStatusesWidget(new Map()), []);
  assert.deepEqual(formatStatusesWidget(new Map([["empty", " \t\n "]])), []);
  assert.deepEqual(
    formatStatusesWidget(
      new Map([
        ["z", " z \t\n done "],
        ["a", "a  ok"],
      ]),
    ),
    ["a ok z done"],
  );
  const ansi = "\x1b[32mgreen\x1b[39m";
  assert.deepEqual(formatStatusesWidget(new Map([["x", ansi]])), [ansi]);
});

test("provider can override the statuses default by key", () => {
  const env = setupDefaultHost();
  env.ctx.ui.setStatus("alpha", "ignored status");
  env.register({
    id: "provider.statuses",
    kind: "flow",
    content: ["custom statuses"],
    key: "statuses",
    override: true,
  });

  const lines = env.render(160);
  assert.equal(lines.length, 1);
  assert.ok(stripAnsi(lines[0]!).includes("custom statuses"));
  assert.ok(!stripAnsi(lines.join("\n")).includes("ignored status"));

  env.ctx.ui.setStatus("alpha", "changed status");
  assert.ok(!stripAnsi(env.render(160).join("\n")).includes("changed status"));
  env.host.shutdown();
});

test("usage widget renders cumulative tokens and latest cache hit rate", () => {
  const env = setupDefaultHost();
  assert.ok(!stripAnsi(env.render(160)[0]!).includes("↑"));

  env.setEntries([
    usageMessage({ input: 750000, output: 200000, cacheRead: 0, cacheWrite: 0 }),
    usageMessage({ input: 350000, output: 438000, cacheRead: 69000000, cacheWrite: 0 }),
  ]);
  const line = env.render(160)[0]!;
  assert.ok(stripAnsi(line).includes("↑1.1M ↓638K R69M CH99.5%"));
  assert.ok(line.includes(colored("muted", "↑1.1M ↓638K R69M CH99.5%")));

  const reads = env.usageReads();
  env.render(160);
  assert.equal(env.usageReads(), reads);

  env.setEntries([
    usageMessage({ input: 750000, output: 200000, cacheRead: 0, cacheWrite: 0 }),
    usageMessage({ input: 350000, output: 438000, cacheRead: 69000000, cacheWrite: 0 }),
    usageMessage({ input: 1000, output: 250, cacheRead: 0, cacheWrite: 0 }),
  ]);
  const updated = stripAnsi(env.render(160)[0]!);
  assert.ok(updated.includes("↑1.1M ↓638K R69M CH0.0%"));

  env.host.shutdown();
});

test("computeUsageTotals sums entry sources and formatUsageWidget formats conditional parts", () => {
  const totals = computeUsageTotals([
    { type: "usage", usage: usage({ input: 25, output: 5, cacheRead: 10, cacheWrite: 2 }) } as any,
    {
      type: "message",
      message: { role: "toolResult", usage: usage({ input: 50, output: 10, cacheRead: 0, cacheWrite: 0 }) },
    } as any,
    {
      type: "message",
      message: { role: "assistant", usage: usage({ input: 100, output: 20, cacheRead: 0, cacheWrite: 0 }) },
    } as any,
    { type: "compaction", usage: usage({ input: 5, output: 2, cacheRead: 3, cacheWrite: 1 }) } as any,
    { type: "branch_summary", usage: usage({ input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }) } as any,
  ]);
  assert.deepEqual(totals, {
    input: 181,
    output: 38,
    cacheRead: 13,
    cacheWrite: 3,
    cacheHitRate: 0,
  });

  const theme = makeTheme();
  assert.deepEqual(
    formatUsageWidget(theme as any, {
      input: 1100000,
      output: 638000,
      cacheRead: 69000000,
      cacheWrite: 0,
      cacheHitRate: 99.5,
    }),
    [colored("muted", "↑1.1M ↓638K R69M CH99.5%")],
  );
  assert.deepEqual(
    formatUsageWidget(theme as any, {
      input: 1000,
      output: 500,
      cacheRead: 0,
      cacheWrite: 0,
      cacheHitRate: 0,
    }),
    [colored("muted", "↑1K ↓500")],
  );
  assert.deepEqual(formatUsageWidget(theme as any, undefined), []);
  assert.deepEqual(
    formatUsageWidget(theme as any, {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      cacheHitRate: undefined,
    }),
    [],
  );
});

test("formatTokenCount produces compact uppercase token counts", () => {
  assert.equal(formatTokenCount(999), "999");
  assert.equal(formatTokenCount(1000), "1K");
  assert.equal(formatTokenCount(12500), "12.5K");
  assert.equal(formatTokenCount(51200), "51.2K");
  assert.equal(formatTokenCount(128000), "128K");
  assert.equal(formatTokenCount(250000), "250K");
  assert.equal(formatTokenCount(1000000), "1M");
  assert.equal(formatTokenCount(1500000), "1.5M");
});

test("formatModelWidget combines model and thinking level", () => {
  const theme = makeTheme();
  assert.deepEqual(formatModelWidget(theme as any, "deepseek", "high", true), [
    `${colored("thinkingHigh", "deepseek")}${colored("dim", " • ")}${colored("thinkingHigh", "high")}`,
  ]);
  assert.deepEqual(formatModelWidget(theme as any, "deepseek", "off", true), [
    `${colored("thinkingOff", "deepseek")}${colored("dim", " • ")}${colored("thinkingOff", "thinking off")}`,
  ]);
  assert.deepEqual(formatModelWidget(theme as any, "deepseek", undefined, true), [
    `${colored("thinkingOff", "deepseek")}${colored("dim", " • ")}${colored("thinkingOff", "thinking off")}`,
  ]);
  assert.deepEqual(formatModelWidget(theme as any, "deepseek", "high", false), [
    colored("thinkingOff", "deepseek"),
  ]);
  assert.deepEqual(formatModelWidget(theme as any, undefined, "high", true), []);
});

test("parseGitStatus handles clean, dirty, ahead/behind, and conflicts", () => {
  assert.deepEqual(
    parseGitStatus(
      [
        "# branch.oid 123456",
        "# branch.head main",
        "# branch.ab +3 -2",
      ].join("\n"),
    ),
    { dirty: false, conflicted: false, ahead: 3, behind: 2 },
  );

  assert.deepEqual(
    parseGitStatus(
      [
        "# branch.oid 123456",
        "# branch.head main",
        "1 .M N... 100644 100644 100644 abc abc file.txt",
        "? untracked.txt",
      ].join("\n"),
    ),
    { dirty: true, conflicted: false, ahead: 0, behind: 0 },
  );

  assert.deepEqual(
    parseGitStatus(
      [
        "# branch.oid 123456",
        "# branch.head main",
        "u UU N... 100644 100644 100644 abc abc conflict.txt",
      ].join("\n"),
    ),
    { dirty: true, conflicted: true, ahead: 0, behind: 0 },
  );
});

test("formatGitWidget follows git color conventions", () => {
  const theme = makeTheme();
  const clean = { dirty: false, conflicted: false, ahead: 0, behind: 0 };
  const dirty = { dirty: true, conflicted: false, ahead: 0, behind: 0 };
  const conflict = { dirty: true, conflicted: true, ahead: 0, behind: 0 };

  assert.deepEqual(formatGitWidget(theme as any, "main", clean), [
    colored("success", "⎇ main"),
  ]);
  assert.deepEqual(formatGitWidget(theme as any, "main", dirty), [
    colored("warning", "⎇ main*"),
  ]);
  assert.deepEqual(formatGitWidget(theme as any, "main", conflict), [
    colored("error", "⎇ main!"),
  ]);
  assert.deepEqual(formatGitWidget(theme as any, "detached", clean), [
    colored("warning", "⎇ detached"),
  ]);
  assert.deepEqual(formatGitWidget(theme as any, "main", undefined), [
    colored("muted", "⎇ main"),
  ]);
  assert.deepEqual(formatGitWidget(theme as any, "", clean), []);
});

test("formatCwdForFooter shortens paths inside home and leaves outside paths intact", () => {
  const home = resolve("/tmp/pi-home");
  assert.equal(formatCwdForFooter(home, home), "~");
  assert.equal(formatCwdForFooter(join(home, "proj"), home), `~${sep}proj`);
  assert.equal(
    formatCwdForFooter(resolve(home, "..", "other"), home),
    resolve(home, "..", "other"),
  );
});

test("thinkingColorFor maps pi thinking levels to theme tokens", () => {
  assert.equal(thinkingColorFor("off"), "thinkingOff");
  assert.equal(thinkingColorFor("minimal"), "thinkingMinimal");
  assert.equal(thinkingColorFor("low"), "thinkingLow");
  assert.equal(thinkingColorFor("medium"), "thinkingMedium");
  assert.equal(thinkingColorFor("high"), "thinkingHigh");
  assert.equal(thinkingColorFor("xhigh"), "thinkingXhigh");
  assert.equal(thinkingColorFor("max"), "thinkingMax");
  assert.equal(thinkingColorFor(undefined), "thinkingOff");
});
