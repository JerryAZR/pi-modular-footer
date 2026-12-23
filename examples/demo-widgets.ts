/**
 * Interactive footer demo: print widgets.
 *
 * Enter footer focus with Alt+Down while the composer is focused (or plain Down
 * when the composer is empty and no autocomplete is open). Navigate with arrow
 * keys; press Space on a focused widget to print its label; Escape exits footer
 * focus.
 *
 * Run with: pi -e examples/demo-widgets.ts
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { matchesKey } from "@earendil-works/pi-tui";
import { createFooterWidget, type FooterWidgetHandle } from "../src/api.ts";

function addPrintWidget(
  pi: ExtensionAPI,
  options: { id: string; label: string; kind: "flow" | "dedicated" },
): void {
  let ctx: ExtensionContext | undefined;
  let focused = false;
  let widget: FooterWidgetHandle;

  const render = () => {
    if (!ctx) return [options.label];
    const theme = ctx.ui.theme;
    return [focused ? theme.fg("accent", `[${options.label}]`) : theme.fg("dim", options.label)];
  };

  widget = createFooterWidget(pi, {
    id: options.id,
    kind: options.kind,
    label: options.label,
    focusable: true,
    content: (sessionCtx) => {
      ctx = sessionCtx;
      return render();
    },
    onFocus: (next) => {
      focused = next;
      widget.update(render());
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

  for (const label of ["A", "B", "C", "D", "E", "F"]) {
    addPrintWidget(pi, { id: `demo.print.${label.toLowerCase()}`, label: `print widget ${label}`, kind: "flow" });
  }

  addPrintWidget(pi, {
    id: "demo.print.dedicated",
    label: "print widget dedicated",
    kind: "dedicated",
  });
}
