/**
 * Example widget provider extension (not loaded by default).
 *
 * Register with: pi -e examples/demo-widgets.ts
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  MODULAR_FOOTER_REGISTER_WIDGET,
  MODULAR_FOOTER_UNREGISTER_WIDGET,
  MODULAR_FOOTER_UPDATE_WIDGET,
  MODULAR_FOOTER_WIDTH_CHANGED,
} from "../src/events.ts";

const FLOW_ID = "demo.model";
const DEDICATED_ID = "demo.agents";

export default function (pi: ExtensionAPI): void {
  let ctx: ExtensionContext | undefined;
  let width = 0;

  const pushFlow = () => {
    if (!ctx) return;
    const theme = ctx.ui.theme;
    pi.events.emit(MODULAR_FOOTER_UPDATE_WIDGET, {
      id: FLOW_ID,
      content: [
        `${theme.fg("dim", "model:")} ${theme.fg("accent", "demo-model")}`,
      ],
    });
  };

  const pushDedicated = () => {
    if (!ctx) return;
    const theme = ctx.ui.theme;
    const widthNote = width > 0 ? theme.fg("dim", ` (width ${width})`) : "";
    pi.events.emit(MODULAR_FOOTER_UPDATE_WIDGET, {
      id: DEDICATED_ID,
      content: [
        `${theme.fg("dim", "agents:")} ${theme.fg("success", "delegate-1 ●")}${widthNote}`,
      ],
    });
  };

  pi.on("session_start", async (_event, sessionCtx) => {
    ctx = sessionCtx;
    const theme = ctx.ui.theme;
    pi.events.emit(MODULAR_FOOTER_REGISTER_WIDGET, {
      id: FLOW_ID,
      kind: "flow",
      label: "Demo model",
      content: [`${theme.fg("dim", "model:")} ${theme.fg("accent", "demo-model")}`],
    });
    pi.events.emit(MODULAR_FOOTER_REGISTER_WIDGET, {
      id: DEDICATED_ID,
      kind: "dedicated",
      label: "Demo agents",
      content: [`${theme.fg("dim", "agents:")} ${theme.fg("success", "delegate-1 ●")}`],
    });
  });

  pi.events.on(MODULAR_FOOTER_WIDTH_CHANGED, (data) => {
    const event = data as { id: string; width: number };
    if (event.id !== DEDICATED_ID) return;
    width = event.width;
    pushDedicated();
  });

  pi.on("turn_end", async () => {
    pushFlow();
    pushDedicated();
  });

  pi.on("session_shutdown", async () => {
    pi.events.emit(MODULAR_FOOTER_UNREGISTER_WIDGET, { id: FLOW_ID });
    pi.events.emit(MODULAR_FOOTER_UNREGISTER_WIDGET, { id: DEDICATED_ID });
    ctx = undefined;
    width = 0;
  });
}
