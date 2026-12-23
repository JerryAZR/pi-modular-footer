/**
 * Responsive grid demo: a dedicated widget that reflows its columns and cell
 * widths when `width-changed` fires.
 *
 * Arrow keys move the selected cell internally and decline at grid boundaries
 * so the host can move focus to neighboring rows/widgets. Space/Enter prints
 * the selected cell; Escape exits footer focus. Resize the terminal while
 * footer-focused to see the grid reflow.
 *
 * Run with: pi -e examples/responsive-grid.ts
 */
import type { ExtensionAPI, Theme, ThemeBg, ThemeColor } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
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

const ITEMS: Item[] = Array.from({ length: 12 }, (_, index) => {
  const palette = PALETTE[index % PALETTE.length]!;
  return {
    label: `grid ${String(index + 1).padStart(2, "0")}`,
    fg: palette.fg,
    bg: palette.bg,
  };
});

const GAP = 2;
const MIN_CELL_WIDTH = 12;

function styleCell(theme: Theme, item: Item, selected: boolean, width: number): string {
  const raw = truncateToWidth(item.label, width);
  const text = raw + " ".repeat(Math.max(0, width - visibleWidth(raw)));
  const styled = theme.bg(item.bg, theme.fg(item.fg, text));
  return selected ? theme.inverse(styled) : styled;
}

export default function (pi: ExtensionAPI): void {
  let width: number | undefined;
  let selected = 0;

  const getColumns = (footerWidth: number): number =>
    Math.max(1, Math.min(ITEMS.length, Math.floor((footerWidth + GAP) / (MIN_CELL_WIDTH + GAP))));

  const render = (theme: Theme, focused: boolean): string[] => {
    if (width === undefined) return [];
    const cols = getColumns(width);
    const available = Math.max(1, width - GAP * (cols - 1));
    const baseCellWidth = Math.max(1, Math.floor(available / cols));
    // Give the last column the remainder so rows span the full footer width.
    const colWidths = Array.from({ length: cols }, (_, col) =>
      col === cols - 1 ? Math.max(1, available - baseCellWidth * (cols - 1)) : baseCellWidth,
    );

    const lines: string[] = [];
    for (let start = 0; start < ITEMS.length; start += cols) {
      const cells: string[] = [];
      for (let col = 0; col < cols; col++) {
        const index = start + col;
        const item = ITEMS[index];
        const cellWidth = colWidths[col]!;
        cells.push(
          item ? styleCell(theme, item, focused && index === selected, cellWidth) : " ".repeat(cellWidth),
        );
      }
      lines.push(cells.join(" ".repeat(GAP)));
    }
    return lines;
  };

  const widget: FooterWidgetHandle = createFooterWidget(pi, {
    kind: "dedicated",
    label: "responsive grid demo",
    focusable: true,
    focusVisual: (lines) => lines,
    content: (ctx, state) => render(ctx.ui.theme, state.focused),
    onWidth: (nextWidth) => {
      width = nextWidth;
      widget.refresh();
    },
    onInput: (data, ctx) => {
      const cols = width === undefined ? 1 : getColumns(width);
      const col = selected % cols;
      if (matchesKey(data, "left")) {
        if (col === 0) return false;
        selected--;
        widget.refresh();
        return true;
      }
      if (matchesKey(data, "right")) {
        if (col === cols - 1 || selected === ITEMS.length - 1) return false;
        selected++;
        widget.refresh();
        return true;
      }
      if (matchesKey(data, "up")) {
        if (selected < cols) return false;
        selected -= cols;
        widget.refresh();
        return true;
      }
      if (matchesKey(data, "down")) {
        if (selected + cols >= ITEMS.length) return false;
        selected += cols;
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
