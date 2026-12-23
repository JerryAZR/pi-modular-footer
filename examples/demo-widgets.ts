/**
 * Interactive footer demo: print widgets, a horizontal flow list, and a
 * width-responsive dedicated grid.
 *
 * Enter footer focus with Alt+Down while the composer is focused (or plain Down
 * when the composer is empty and no autocomplete is open). Navigate with arrow
 * keys; press Space (or Enter on list/grid elements) to print the focused
 * element; Escape exits footer focus.
 *
 * - Print widgets use the client helper's default whole-widget inverse focus.
 * - List/grid elements consume arrows internally and decline at their edges so
 *   the host can fall back to widget navigation (edge fallthrough).
 * - The grid is a dedicated widget that reflows its columns and cell widths
 *   when `width-changed` fires.
 *
 * Run with: pi -e examples/demo-widgets.ts
 */
import type { ExtensionAPI, ExtensionContext, Theme, ThemeBg, ThemeColor } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { createFooterWidget, type FooterWidgetHandle } from "../src/api.ts";

type Palette = { fg: ThemeColor; bg: ThemeBg };

const PALETTE: Palette[] = [
  { fg: "accent", bg: "selectedBg" },
  { fg: "success", bg: "toolSuccessBg" },
  { fg: "warning", bg: "toolPendingBg" },
  { fg: "error", bg: "toolErrorBg" },
  { fg: "text", bg: "userMessageBg" },
  { fg: "accent", bg: "customMessageBg" },
];

type DemoItem = { label: string; fg: ThemeColor; bg: ThemeBg };

function makeItems(prefix: string, count: number): DemoItem[] {
  return Array.from({ length: count }, (_, index) => {
    const palette = PALETTE[index % PALETTE.length]!;
    return {
      label: `${prefix} ${String(index + 1).padStart(2, "0")}`,
      fg: palette.fg,
      bg: palette.bg,
    };
  });
}

function styleCell(theme: Theme, item: DemoItem, selected: boolean, padWidth?: number): string {
  const raw = padWidth === undefined ? item.label : truncateToWidth(item.label, padWidth);
  const text =
    padWidth === undefined ? raw : raw + " ".repeat(Math.max(0, padWidth - visibleWidth(raw)));
  const styled = theme.bg(item.bg, theme.fg(item.fg, text));
  return selected ? theme.inverse(styled) : styled;
}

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

/** Horizontal list: a 1×N grid rendered as a single-line flow widget. */
function addFlowList(pi: ExtensionAPI): void {
  const items = makeItems("list", 6);
  let ctx: ExtensionContext | undefined;
  let focused = false;
  let selected = 0;

  const render = (theme: Theme): string[] => [
    items
      .map((item, index) => styleCell(theme, item, focused && index === selected))
      .join("  "),
  ];

  const draw = () => {
    if (ctx) widget.update(render(ctx.ui.theme));
  };

  const widget: FooterWidgetHandle = createFooterWidget(pi, {
    id: "demo.list",
    kind: "flow",
    label: "demo list",
    focusable: true,
    // Highlight the selected element ourselves; skip whole-widget inverse.
    focusVisual: (lines) => lines,
    content: (sessionCtx, state) => {
      ctx = sessionCtx;
      focused = state.focused;
      return render(sessionCtx.ui.theme);
    },
    onFocus: (nextFocused) => {
      focused = nextFocused;
      draw();
    },
    onInput: (data) => {
      if (matchesKey(data, "left")) {
        if (selected === 0) return false; // edge fallthrough to host
        selected--;
        draw();
        return true;
      }
      if (matchesKey(data, "right")) {
        if (selected === items.length - 1) return false;
        selected++;
        draw();
        return true;
      }
      if (matchesKey(data, "space") || matchesKey(data, "enter")) {
        ctx?.ui.notify(`print ${items[selected]!.label}`, "info");
        return true;
      }
      return false;
    },
  });
}

/** Width-responsive grid: a dedicated R×C grid whose rows/columns adapt to width. */
function addResponsiveGrid(pi: ExtensionAPI): void {
  const items = makeItems("grid", 12);
  const gap = 2;
  const minCellWidth = 12;
  let ctx: ExtensionContext | undefined;
  let focused = false;
  let width: number | undefined;
  let selected = 0;

  const getColumns = (footerWidth: number): number =>
    Math.max(1, Math.min(items.length, Math.floor((footerWidth + gap) / (minCellWidth + gap))));

  const render = (theme: Theme): string[] => {
    if (width === undefined) return [];
    const cols = getColumns(width);
    const available = Math.max(1, width - gap * (cols - 1));
    const baseCellWidth = Math.max(1, Math.floor(available / cols));
    // Give the last column the remainder so rows span the full footer width.
    const colWidths = Array.from({ length: cols }, (_, col) =>
      col === cols - 1 ? Math.max(1, available - baseCellWidth * (cols - 1)) : baseCellWidth,
    );

    const lines: string[] = [];
    for (let start = 0; start < items.length; start += cols) {
      const cells: string[] = [];
      for (let col = 0; col < cols; col++) {
        const index = start + col;
        const item = items[index];
        const cellWidth = colWidths[col]!;
        cells.push(
          item
            ? styleCell(theme, item, focused && index === selected, cellWidth)
            : " ".repeat(cellWidth),
        );
      }
      lines.push(cells.join(" ".repeat(gap)));
    }
    return lines;
  };

  const draw = () => {
    if (!ctx || width === undefined) return;
    widget.update(render(ctx.ui.theme));
  };

  const widget: FooterWidgetHandle = createFooterWidget(pi, {
    id: "demo.grid",
    kind: "dedicated",
    label: "demo grid",
    focusable: true,
    focusVisual: (lines) => lines,
    content: (sessionCtx, state) => {
      ctx = sessionCtx;
      focused = state.focused;
      return render(sessionCtx.ui.theme);
    },
    onFocus: (nextFocused) => {
      focused = nextFocused;
      draw();
    },
    onWidth: (nextWidth) => {
      width = nextWidth;
      draw();
    },
    onInput: (data) => {
      const cols = width === undefined ? 1 : getColumns(width);
      const col = selected % cols;
      if (matchesKey(data, "left")) {
        if (col === 0) return false;
        selected--;
        draw();
        return true;
      }
      if (matchesKey(data, "right")) {
        if (col === cols - 1 || selected === items.length - 1) return false;
        selected++;
        draw();
        return true;
      }
      if (matchesKey(data, "up")) {
        if (selected < cols) return false;
        selected -= cols;
        draw();
        return true;
      }
      if (matchesKey(data, "down")) {
        if (selected + cols >= items.length) return false;
        selected += cols;
        draw();
        return true;
      }
      if (matchesKey(data, "space") || matchesKey(data, "enter")) {
        ctx?.ui.notify(`print ${items[selected]!.label}`, "info");
        return true;
      }
      return false;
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

  const printWidgets = ["A", "B", "C", "D", "E", "F"].map((suffix, index) => {
    const palette = PALETTE[index % PALETTE.length]!;
    return { suffix, ...palette };
  });
  for (const printWidget of printWidgets) {
    addPrintWidget(pi, {
      id: `demo.print.${printWidget.suffix.toLowerCase()}`,
      label: `print widget ${printWidget.suffix}`,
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

  addFlowList(pi);
  addResponsiveGrid(pi);
}
