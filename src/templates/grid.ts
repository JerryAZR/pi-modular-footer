import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { createFooterWidget, type FooterWidgetHandle } from "../client.ts";
import { emphasizeLine, type Emphasis } from "../emphasis.ts";
import { singleLine } from "../util.ts";
import { createMarkerSet } from "./chrome.ts";
import {
  createListSelection,
  createListWidgetHandle,
  type ListWidgetHandle,
} from "./selection.ts";

export type GridMarkers = {
  selected?: string;
  unselected?: string;
};

export type GridWidgetOptions<T> = {
  /** Diagnostics name (defaults from title or "grid"). */
  label?: string;
  /** Optional title line; without it the template renders a "┌───" cap line. */
  title?: string;
  /** Flat, row-major item list: rendered left-to-right, wrapped into rows by column count. */
  items?: readonly T[];
  /** Stable item identity for preserving selection across setItems/reflow. Defaults to index. */
  key?: (item: T, index: number) => string | number;
  /** Single-line label content. Template owns tree guides, marker, padding, and emphasis. */
  renderItem: (item: T, index: number) => string;
  onActivate?: (item: T, index: number, ctx: ExtensionContext) => void;
  onSelectionChange?: (item: T, index: number, ctx: ExtensionContext) => void;
  /** "auto" computes columns from minCellWidth; a number fixes columns (1 = vertical list). Rows are chunks of this size over the flat row-major `items` list. */
  columns?: "auto" | number;
  /** Minimum equal cell width for auto columns, including the marker slot. Default 12. */
  minCellWidth?: number;
  /** Gap in columns between cells. Default 2. */
  gap?: number;
  /**
   * Maximum visible item rows before windowing; omitted renders all rows.
   * Excludes the header/cap line. Fractional values are floored; values below 1
   * or non-finite values clamp to 1. Hidden row counts are shown in the header/cap.
   */
  maxRows?: number;
  /** Marker glyphs; default selected "▶", unselected blank (reserved slot). */
  markers?: GridMarkers;
  /** Emphasis for focused selected cell. Default "bold"; also "none" | "inverse". */
  selectionEmphasis?: Emphasis;
  /** Text shown on a final branch line when empty; omitted means render nothing. */
  emptyText?: string;
};

export type GridWidgetHandle<T> = ListWidgetHandle<T>;

const TREE_PREFIX = "├─ ";
const TREE_LAST_PREFIX = "└─ ";
const TREE_PREFIX_WIDTH = 3;

function positiveInt(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.floor(value));
}

function nonNegativeInt(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.floor(value));
}

/**
 * Prebuilt dedicated tree-grid template (also the base for the vertical list).
 *
 * Look:
 *   Run
 *   ├─ ▶ build      typecheck     lint
 *   ├─   test       package       deploy
 *   └─   docs       release       clean
 *
 * Without a title, the first line is a full-width "┌───..." cap:
 *   ┌────────────
 *   ├─ ▶ build
 *   └─   test
 *
 * Rules:
 *   - Every cell reserves a marker slot; unfocused cells all show blanks.
 *   - Focused selected cell shows ▶ plus selectionEmphasis (default bold).
 *   - Columns are equal width and reflow on width-changed.
 *   - Arrow keys move within the grid and decline at boundaries (edge fallthrough).
 *   - With maxRows, renders a minimal-scrolling row window and shows hidden rows
 *     in the header/cap (e.g. "Run  ↑ +2 ↓ +3"); without it all rows render.
 */
export function createFooterGridWidget<T>(
  pi: ExtensionAPI,
  options: GridWidgetOptions<T>,
): GridWidgetHandle<T> {
  let width: number | undefined;
  let windowStartRow = 0;
  const selection = createListSelection<T>({
    items: options.items,
    key: options.key,
    onSelectionChange: options.onSelectionChange,
  });

  const explicitColumns =
    typeof options.columns === "number" && Number.isFinite(options.columns)
      ? Math.max(1, Math.floor(options.columns))
      : "auto";
  const minCellWidth = positiveInt(options.minCellWidth, 12);
  const gap = nonNegativeInt(options.gap, 2);
  const markers = createMarkerSet(options.markers, { selected: "▶", unselected: "" }, 1);
  const markerSlotWidth = markers.width + 1;
  const selectedMark = markers.selected;
  const unselectedMark = markers.unselected;
  const emphasis = options.selectionEmphasis ?? "bold";
  const visibleTitle = options.title?.trim() ? singleLine(options.title.trim()) : "";
  const maxVisibleRows =
    options.maxRows === undefined ? undefined : positiveInt(options.maxRows, 1);

  const usableWidth = (footerWidth: number): number =>
    Math.max(1, footerWidth - TREE_PREFIX_WIDTH);

  const maxColumnsAtWidth = (footerWidth: number, minimumCellWidth: number): number => {
    const usable = usableWidth(footerWidth);
    return Math.max(1, Math.floor((usable + gap) / (minimumCellWidth + gap)));
  };

  const getColumns = (footerWidth: number, itemCount: number): number => {
    if (itemCount <= 0) return 1;
    if (typeof explicitColumns === "number") {
      return Math.max(
        1,
        Math.min(explicitColumns, itemCount, maxColumnsAtWidth(footerWidth, markerSlotWidth)),
      );
    }
    return Math.max(
      1,
      Math.min(itemCount, maxColumnsAtWidth(footerWidth, Math.max(minCellWidth, markerSlotWidth))),
    );
  };

  const getCellWidth = (cols: number, footerWidth: number): number => {
    const usable = usableWidth(footerWidth);
    const totalGaps = gap * (cols - 1);
    return Math.max(1, Math.floor((usable - totalGaps) / cols));
  };

  const renderHeader = (theme: Theme, footerWidth: number, indicatorText: string): string => {
    if (visibleTitle) {
      if (!indicatorText) return theme.fg("muted", truncateToWidth(visibleTitle, footerWidth));
      const indicator = truncateToWidth(indicatorText, footerWidth);
      const indicatorWidth = visibleWidth(indicator);
      const availableTitleWidth = footerWidth - indicatorWidth - 2;
      if (availableTitleWidth >= 1) {
        const title = truncateToWidth(visibleTitle, availableTitleWidth);
        return `${theme.fg("muted", title)}  ${theme.fg("dim", indicator)}`;
      }
      if (indicatorWidth > 0) return theme.fg("dim", indicator);
      return theme.fg("muted", truncateToWidth(visibleTitle, footerWidth));
    }

    if (!indicatorText) {
      return theme.fg("dim", "┌" + "─".repeat(Math.max(0, footerWidth - 1)));
    }
    const indicator = truncateToWidth(indicatorText, footerWidth);
    const indicatorWidth = visibleWidth(indicator);
    if (indicatorWidth <= 0) {
      return theme.fg("dim", "┌" + "─".repeat(Math.max(0, footerWidth - 1)));
    }
    if (footerWidth >= indicatorWidth + 2) {
      const dashCount = footerWidth - 1 - 1 - indicatorWidth;
      return theme.fg("dim", `┌${"─".repeat(dashCount)} ${indicator}`);
    }
    if (footerWidth >= 2) {
      return theme.fg("dim", `┌ ${truncateToWidth(indicatorText, footerWidth - 2)}`);
    }
    return theme.fg("dim", "┌");
  };

  const render = (theme: Theme, focused: boolean): string[] => {
    if (width === undefined || width <= 0) return [];
    const items = selection.getItems();
    const selectedIndex = selection.getSelectedIndex();

    if (items.length === 0) {
      if (options.emptyText === undefined) return [];
      const header = renderHeader(theme, width, "");
      const branch = theme.fg("dim", TREE_LAST_PREFIX);
      const emptyLabel = truncateToWidth(
        singleLine(options.emptyText),
        Math.max(0, width - TREE_PREFIX_WIDTH),
      );
      return [header, branch + theme.fg("muted", emptyLabel)];
    }

    const cols = getColumns(width, items.length);
    const cellWidth = getCellWidth(cols, width);
    const labelWidth = Math.max(0, cellWidth - markerSlotWidth);
    const rowCount = Math.ceil(items.length / cols);
    const visibleRows = maxVisibleRows === undefined ? rowCount : Math.min(rowCount, maxVisibleRows);
    if (maxVisibleRows === undefined) {
      windowStartRow = 0;
    } else {
      const selectedRow = selectedIndex >= 0 ? Math.floor(selectedIndex / cols) : 0;
      if (selectedRow < windowStartRow) windowStartRow = selectedRow;
      else if (selectedRow >= windowStartRow + maxVisibleRows) {
        windowStartRow = selectedRow - maxVisibleRows + 1;
      }
      windowStartRow = Math.max(0, Math.min(rowCount - maxVisibleRows, windowStartRow));
    }
    const hiddenAbove = windowStartRow;
    const hiddenBelow = rowCount - (windowStartRow + visibleRows);
    const indicatorParts: string[] = [];
    if (hiddenAbove > 0) indicatorParts.push(`↑ +${hiddenAbove}`);
    if (hiddenBelow > 0) indicatorParts.push(`↓ +${hiddenBelow}`);
    const header = renderHeader(theme, width, indicatorParts.join(" "));
    const lines: string[] = [header];

    for (let row = windowStartRow; row < windowStartRow + visibleRows; row++) {
      const isLastRow = row === rowCount - 1;
      const prefix = theme.fg("dim", isLastRow ? TREE_LAST_PREFIX : TREE_PREFIX);
      const cells: string[] = [];
      for (let col = 0; col < cols; col++) {
        const index = row * cols + col;
        if (index >= items.length) break;
        const item = items[index] as T;
        const isSelected = focused && index === selectedIndex;
        const marker = isSelected ? selectedMark : unselectedMark;
        const rawLabel = singleLine(String(options.renderItem(item, index) ?? ""));
        const truncated = truncateToWidth(rawLabel, labelWidth);
        const padded = truncated + " ".repeat(Math.max(0, labelWidth - visibleWidth(truncated)));
        const cell = `${marker} ${padded}`;
        cells.push(isSelected ? emphasizeLine(cell, emphasis) : cell);
      }
      lines.push(prefix + cells.join(" ".repeat(gap)));
    }
    return lines;
  };

  const widget: FooterWidgetHandle = createFooterWidget(pi, {
    kind: "dedicated",
    label: options.label ?? (visibleTitle ? `${visibleTitle} grid` : "grid"),
    focusable: selection.getItems().length > 0,
    focusVisual: (lines) => lines,
    content: (ctx, state) => render(ctx.ui.theme, state.focused),
    onWidth: (nextWidth) => {
      width = nextWidth;
      widget.refresh();
    },
    onInput: (data, ctx) => {
      const items = selection.getItems();
      const selectedIndex = selection.getSelectedIndex();
      if (items.length === 0 || width === undefined) return false;
      const cols = getColumns(width, items.length);
      const col = selectedIndex % cols;

      if (matchesKey(data, "left")) {
        if (col === 0) return false;
        selection.selectIndex(selectedIndex - 1, ctx, () => widget.refresh());
        return true;
      }
      if (matchesKey(data, "right")) {
        if (col === cols - 1 || selectedIndex >= items.length - 1) return false;
        selection.selectIndex(selectedIndex + 1, ctx, () => widget.refresh());
        return true;
      }
      if (matchesKey(data, "up")) {
        if (selectedIndex < cols) return false;
        selection.selectIndex(selectedIndex - cols, ctx, () => widget.refresh());
        return true;
      }
      if (matchesKey(data, "down")) {
        const nextRowStart = (Math.floor(selectedIndex / cols) + 1) * cols;
        if (nextRowStart >= items.length) return false;
        const nextIndex = Math.min(nextRowStart + (selectedIndex % cols), items.length - 1);
        selection.selectIndex(nextIndex, ctx, () => widget.refresh());
        return true;
      }
      if (matchesKey(data, "space") || matchesKey(data, "enter")) {
        if (selectedIndex < 0 || selectedIndex >= items.length) return false;
        options.onActivate?.(items[selectedIndex] as T, selectedIndex, ctx);
        return true;
      }
      return false;
    },
  });

  return createListWidgetHandle(widget, selection);
}
