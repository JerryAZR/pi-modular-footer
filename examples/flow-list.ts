/**
 * Flow list demo: a horizontal list rendered as a single-line flow widget.
 *
 * Left/Right move the selected element internally. At the ends the widget
 * declines the key so the host can move focus to a neighboring widget (edge
 * fallthrough). Up/Down are declined to host row navigation. Space/Enter
 * prints the selected element; Escape exits footer focus.
 *
 * Run with: pi -e examples/flow-list.ts
 */
import type { ExtensionAPI, Theme, ThemeBg, ThemeColor } from "@earendil-works/pi-coding-agent";
import { matchesKey } from "@earendil-works/pi-tui";
import { createFooterWidget, type FooterWidgetHandle } from "../src/api.ts";

type Palette = { fg: ThemeColor; bg: ThemeBg };
type Item = { label: string; fg: ThemeColor; bg: ThemeBg };

const PALETTE: Palette[] = [
  { fg: "accent", bg: "selectedBg" },
  { fg: "success", bg: "toolSuccessBg" },
  { fg: "warning", bg: "toolPendingBg" },
  { fg: "error", bg: "toolErrorBg" },
  { fg: "text", bg: "userMessageBg" },
  { fg: "accent", bg: "customMessageBg" },
];

const ITEMS: Item[] = Array.from({ length: 6 }, (_, index) => {
  const palette = PALETTE[index % PALETTE.length]!;
  return {
    label: `list ${String(index + 1).padStart(2, "0")}`,
    fg: palette.fg,
    bg: palette.bg,
  };
});

function styleItem(theme: Theme, item: Item, selected: boolean): string {
  const styled = theme.bg(item.bg, theme.fg(item.fg, item.label));
  return selected ? theme.inverse(styled) : styled;
}

export default function (pi: ExtensionAPI): void {
  let selected = 0;

  const widget: FooterWidgetHandle = createFooterWidget(pi, {
    kind: "flow",
    label: "flow list demo",
    focusable: true,
    // Highlight the selected element ourselves; skip whole-widget inverse.
    focusVisual: (lines) => lines,
    content: (ctx, state) => [
      ITEMS.map((item, index) => styleItem(ctx.ui.theme, item, state.focused && index === selected)).join("  "),
    ],
    onInput: (data, ctx) => {
      if (matchesKey(data, "left")) {
        if (selected === 0) return false; // edge fallthrough to host
        selected--;
        widget.refresh();
        return true;
      }
      if (matchesKey(data, "right")) {
        if (selected === ITEMS.length - 1) return false;
        selected++;
        widget.refresh();
        return true;
      }
      if (matchesKey(data, "space") || matchesKey(data, "enter")) {
        ctx.ui.notify(`print ${ITEMS[selected]!.label}`, "info");
        return true;
      }
      return false;
    },
  });
}
