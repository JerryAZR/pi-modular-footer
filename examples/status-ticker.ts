/**
 * Extension status demo: a timer-updated status that changes color every
 * second using `ctx.ui.setStatus()`.
 *
 * Run alongside the host and other status demos:
 *   pi -e ./index.ts -e examples/status-agent.ts -e examples/status-tools.ts -e examples/status-ticker.ts
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const KEY = "demo:ticker";

export default function (pi: ExtensionAPI): void {
  let ctx: ExtensionContext | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let startedAt = 0;

  const report = () => {
    if (!ctx) return;
    const theme = ctx.ui.theme;
    const elapsed = Math.floor((Date.now() - startedAt) / 1000);
    const color = elapsed % 2 === 0 ? "accent" : "success";
    ctx.ui.setStatus(
      KEY,
      `${theme.fg("dim", "ticker:")} ${theme.fg(color, `${elapsed}s`)}`,
    );
  };

  const stop = () => {
    if (timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  };

  pi.on("session_start", async (_event, sessionCtx) => {
    ctx = sessionCtx;
    stop();
    startedAt = Date.now();
    report();
    timer = setInterval(report, 1000);
  });
  pi.on("session_shutdown", async (_event, sessionCtx) => {
    stop();
    sessionCtx.ui.setStatus(KEY, undefined);
    ctx = undefined;
  });
}
