/**
 * Extension status demo: reports whether the agent is streaming or idle using
 * `ctx.ui.setStatus()`.
 *
 * Status extensions do not need to know about pi-modular-footer; the host's
 * default `statuses` row collects statuses from every loaded extension.
 *
 * Run alongside the host and other status demos:
 *   pi -e ./index.ts -e examples/status-agent.ts -e examples/status-tools.ts -e examples/status-ticker.ts
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const KEY = "demo:agent";

function report(ctx: ExtensionContext, streaming: boolean): void {
  const theme = ctx.ui.theme;
  const state = streaming ? theme.fg("accent", "streaming") : theme.fg("muted", "idle");
  ctx.ui.setStatus(KEY, `${theme.fg("dim", "agent:")} ${state}`);
}

export default function (pi: ExtensionAPI): void {
  pi.on("session_start", async (_event, ctx) => {
    report(ctx, false);
  });
  pi.on("agent_start", async (_event, ctx) => {
    report(ctx, true);
  });
  pi.on("agent_end", async (_event, ctx) => {
    report(ctx, false);
  });
  pi.on("session_shutdown", async (_event, ctx) => {
    ctx.ui.setStatus(KEY, undefined);
  });
}
