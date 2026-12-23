/**
 * Status widget demo: a minimal non-focusable flow widget.
 *
 * Non-focusable widgets are rendered and updated like any other widget, but
 * footer focus skips them.
 *
 * Run with: pi -e examples/status-widget.ts
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createFooterWidget } from "pi-modular-footer/api";

export default function (pi: ExtensionAPI): void {
  createFooterWidget(pi, {
    kind: "flow",
    label: "status widget",
    focusable: false,
    content: (ctx) => [ctx.ui.theme.fg("dim", "status: ready")],
  });
}
