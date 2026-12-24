/**
 * Extension status demo: shows the currently running tool (and count of other
 * active tools) using `ctx.ui.setStatus()`.
 *
 * Run alongside the host and other status demos:
 *   pi -e ./index.ts -e examples/status-agent.ts -e examples/status-tools.ts -e examples/status-ticker.ts
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const KEY = "demo:tools";

export default function (pi: ExtensionAPI): void {
  const active = new Map<string, string>();

  const report = (ctx: ExtensionContext) => {
    const theme = ctx.ui.theme;
    const label = theme.fg("dim", "tools:");
    if (active.size === 0) {
      ctx.ui.setStatus(KEY, `${label} ${theme.fg("muted", "idle")}`);
      return;
    }
    const names = [...active.values()];
    const latest = names[names.length - 1]!;
    const extra = names.length > 1 ? ` +${names.length - 1}` : "";
    ctx.ui.setStatus(KEY, `${label} ${theme.fg("warning", `${latest}${extra}`)}`);
  };

  pi.on("session_start", async (_event, ctx) => {
    active.clear();
    report(ctx);
  });
  pi.on("tool_execution_start", async (event, ctx) => {
    active.set(event.toolCallId, event.toolName);
    report(ctx);
  });
  pi.on("tool_execution_end", async (event, ctx) => {
    active.delete(event.toolCallId);
    report(ctx);
  });
  pi.on("agent_end", async (_event, ctx) => {
    active.clear();
    report(ctx);
  });
  pi.on("session_shutdown", async (_event, ctx) => {
    active.clear();
    ctx.ui.setStatus(KEY, undefined);
  });
}
