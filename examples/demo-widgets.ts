/**
 * Interactive footer demo: print widgets.
 *
 * Enter footer focus with Alt+Down while the composer is focused (or plain Down
 * when the composer is empty and no autocomplete is open). Navigate with arrow
 * keys; press Space on a focused widget to print its label; Escape exits footer
 * focus. Focused widgets use the client helper's default inverse focus visual.
 *
 * Run with: pi -e examples/demo-widgets.ts
 */
import type { ExtensionAPI, ExtensionContext, ThemeBg, ThemeColor } from "@earendil-works/pi-coding-agent";
import { matchesKey } from "@earendil-works/pi-tui";
import { createFooterWidget } from "../src/api.ts";

function addPrintWidget(
  pi: ExtensionAPI,
  options: {
    id: string;
    label: string;
    kind: "flow" | "dedicated";
    fg: ThemeColor;
    bg: ThemeBg;
  },
): void {
  let ctx: ExtensionContext | undefined;

  createFooterWidget(pi, {
    id: options.id,
    kind: options.kind,
    label: options.label,
    focusable: true,
    content: (sessionCtx) => {
      ctx = sessionCtx;
      const theme = sessionCtx.ui.theme;
      return [theme.bg(options.bg, theme.fg(options.fg, options.label))];
    },
    onInput: (data) => {
      if (!matchesKey(data, "space")) return false;
      ctx?.ui.notify(`print ${options.label}`, "info");
      return true;
    },
  });
}

export default function (pi: ExtensionAPI): void {
  createFooterWidget(pi, {
    id: "demo.status",
    kind: "flow",
    content: (ctx) => [ctx.ui.theme.fg("dim", "modular footer demo")],
    focusable: false,
  });

  const printWidgets: Array<{ label: string; fg: ThemeColor; bg: ThemeBg }> = [
    { label: "A", fg: "accent", bg: "selectedBg" },
    { label: "B", fg: "success", bg: "toolSuccessBg" },
    { label: "C", fg: "warning", bg: "toolPendingBg" },
    { label: "D", fg: "error", bg: "toolErrorBg" },
    { label: "E", fg: "text", bg: "userMessageBg" },
    { label: "F", fg: "accent", bg: "customMessageBg" },
  ];
  for (const printWidget of printWidgets) {
    addPrintWidget(pi, {
      id: `demo.print.${printWidget.label.toLowerCase()}`,
      label: `print widget ${printWidget.label}`,
      kind: "flow",
      fg: printWidget.fg,
      bg: printWidget.bg,
    });
  }

  addPrintWidget(pi, {
    id: "demo.print.dedicated",
    label: "print widget dedicated",
    kind: "dedicated",
    fg: "accent",
    bg: "selectedBg",
  });
}
