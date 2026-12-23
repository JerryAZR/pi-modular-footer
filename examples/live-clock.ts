/**
 * Live clock demo: a non-focusable flow widget that pushes updates every
 * second with `widget.update(...)`.
 *
 * The timer starts on session_start and stops on session_shutdown so it does
 * not leak across reloads or update after the widget is gone.
 *
 * Run with: pi -e examples/live-clock.ts
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { createFooterWidget } from "pi-modular-footer/api";

function formatTime(ctx: ExtensionContext): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  const time = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  const theme = ctx.ui.theme;
  return `${theme.fg("dim", "time:")} ${theme.fg("accent", time)}`;
}

export default function (pi: ExtensionAPI): void {
  let sessionCtx: ExtensionContext | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;

  const widget = createFooterWidget(pi, {
    kind: "flow",
    label: "system time",
    focusable: false,
    content: (ctx) => {
      sessionCtx = ctx;
      return [formatTime(ctx)];
    },
  });

  const stopTimer = () => {
    if (timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  };

  pi.on("session_start", async (_event, ctx) => {
    sessionCtx = ctx;
    stopTimer();
    timer = setInterval(() => {
      if (sessionCtx) widget.update([formatTime(sessionCtx)]);
    }, 1000);
  });

  pi.on("session_shutdown", async () => {
    stopTimer();
    sessionCtx = undefined;
  });
}
