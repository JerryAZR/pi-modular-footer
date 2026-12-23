/**
 * Print buttons demo: focusable flow widgets using the default inverse focus
 * visual, with foreground/background colors swapped by reverse video on focus.
 *
 * Alt+Down enters footer focus; arrow keys navigate; Space prints the focused
 * button; Escape exits footer focus.
 *
 * Run with: pi -e examples/print-buttons.ts
 */
import type { ExtensionAPI, ThemeBg, ThemeColor } from "@earendil-works/pi-coding-agent";
import { matchesKey } from "@earendil-works/pi-tui";
import { createFooterWidget } from "../src/api.ts";

type Palette = { fg: ThemeColor; bg: ThemeBg };

const PALETTE: Palette[] = [
  { fg: "accent", bg: "selectedBg" },
  { fg: "success", bg: "toolSuccessBg" },
  { fg: "warning", bg: "toolPendingBg" },
  { fg: "error", bg: "toolErrorBg" },
  { fg: "text", bg: "userMessageBg" },
  { fg: "accent", bg: "customMessageBg" },
];

export default function (pi: ExtensionAPI): void {
  const buttons = ["A", "B", "C", "D", "E", "F"].map((suffix, index) => {
    const palette = PALETTE[index % PALETTE.length]!;
    return { suffix, text: `print ${suffix}`, ...palette };
  });

  for (const button of buttons) {
    createFooterWidget(pi, {
      kind: "flow",
      label: `print button ${button.suffix}`,
      focusable: true,
      content: (ctx) => {
        const theme = ctx.ui.theme;
        return [theme.bg(button.bg, theme.fg(button.fg, button.text))];
      },
      onInput: (data, ctx) => {
        if (!matchesKey(data, "space")) return false;
        ctx.ui.notify(button.text, "info");
        return true;
      },
    });
  }
}
