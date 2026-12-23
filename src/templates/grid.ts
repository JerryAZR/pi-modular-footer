import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { createFooterWidget, type FooterWidgetHandle } from "../client.ts";
import { emphasizeLine, type Emphasis } from "../emphasis.ts";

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
  /** Marker glyphs; default selected "▶", unselected blank (reserved slot). */
  markers?: GridMarkers;
  /** Emphasis for focused selected cell. Default "bold"; also "none" | "inverse". */
  selectionEmphasis?: Emphasis;
  /** Text shown on a final branch line when empty; omitted means render nothing. */
  emptyText?: string;
};

export type GridWidgetHandle<T> = {
  readonly id: string;
  getItems(): readonly T[];
  setItems(items: readonly T[]): void;
  getSelected(): T | undefined;
  getSelectedIndex(): number;
  selectIndex(index: number): boolean;
  selectKey(key: string | number): boolean;
  refresh(): void;
  dispose(): void;
};

const TREE_PREFIX = "├─ ";
const TREE_LAST_PREFIX = "└─ ";
const TREE_PREFIX_WIDTH = 3;

function singleLine(text: string): string {
  return text.replace(/[\r\n]+/g, " ");
}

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
 *   - Height grows with rows; scrolling is a later concern.
 */
export function createFooterGridWidget<T>(
  pi: ExtensionAPI,
  options: GridWidgetOptions<T>,
): GridWidgetHandle<T> {
  let items: readonly T[] = options.items ? [...options.items] : [];
  let selectedIndex = items.length > 0 ? 0 : -1;
  let width: number | undefined;
  let sessionCtx: ExtensionContext | undefined;
  let focusable = items.length > 0;

  const keyOption = options.key;
  const explicitColumns =
    typeof options.columns === "number" && Number.isFinite(options.columns)
      ? Math.max(1, Math.floor(options.columns))
      : "auto";
  const minCellWidth = positiveInt(options.minCellWidth, 12);
  const gap = nonNegativeInt(options.gap, 2);
  const selectedMarker = singleLine(options.markers?.selected ?? "▶");
  const unselectedMarker = singleLine(options.markers?.unselected ?? "");
  const markerWidth = Math.max(1, visibleWidth(selectedMarker), visibleWidth(unselectedMarker));
  const markerSlotWidth = markerWidth + 1;
  const paddedMarker = (marker: string) =>
    marker + " ".repeat(Math.max(0, markerWidth - visibleWidth(marker)));
  const selectedMark = paddedMarker(selectedMarker);
  const unselectedMark = paddedMarker(unselectedMarker);
  const emphasis = options.selectionEmphasis ?? "bold";
  const visibleTitle = options.title?.trim() ? singleLine(options.title.trim()) : "";

  const tokenOf = (item: T, index: number): string | number =>
    keyOption ? keyOption(item, index) : index;

  const getColumns = (footerWidth: number, itemCount: number): number => {
    if (itemCount <= 0) return 1;
    const usable = Math.max(1, footerWidth - TREE_PREFIX_WIDTH);
    if (typeof explicitColumns === "number") {
      return Math.max(1, Math.min(explicitColumns, itemCount));
    }
    const fit = Math.floor((usable + gap) / (minCellWidth + gap));
    return Math.max(1, Math.min(itemCount, Math.max(1, fit)));
  };

  const getCellWidth = (cols: number, footerWidth: number): number => {
    const usable = Math.max(1, footerWidth - TREE_PREFIX_WIDTH);
    const totalGaps = gap * (cols - 1);
    return Math.max(1, Math.floor((usable - totalGaps) / cols));
  };

  const render = (theme: Theme, focused: boolean): string[] => {
    if (width === undefined || width <= 0) return [];

    const header = visibleTitle
      ? theme.fg("muted", truncateToWidth(visibleTitle, width))
      : theme.fg("dim", "┌" + "─".repeat(Math.max(0, width - 1)));

    if (items.length === 0) {
      if (options.emptyText === undefined) return [];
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
    const lines: string[] = [header];

    for (let row = 0; row < rowCount; row++) {
      const isLastRow = row === rowCount - 1;
      const prefix = theme.fg("dim", isLastRow ? TREE_LAST_PREFIX : TREE_PREFIX);
      const cells: string[] = [];
      for (let col = 0; col < cols; col++) {
        const index = row * cols + col;
        const item = items[index];
        if (item === undefined) break;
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
    focusable,
    focusVisual: (lines) => lines,
    content: (ctx, state) => {
      sessionCtx = ctx;
      return render(ctx.ui.theme, state.focused);
    },
    onWidth: (nextWidth, ctx) => {
      width = nextWidth;
      sessionCtx = ctx;
      widget.refresh();
    },
    onInput: (data, ctx) => {
      if (items.length === 0 || width === undefined) return false;
      const cols = getColumns(width, items.length);
      const col = selectedIndex % cols;
      if (matchesKey(data, "left")) {
        if (col === 0) return false;
        selectedIndex--;
        widget.refresh();
        options.onSelectionChange?.(items[selectedIndex]!, selectedIndex, ctx);
        return true;
      }
      if (matchesKey(data, "right")) {
        if (col === cols - 1 || selectedIndex >= items.length - 1) return false;
        selectedIndex++;
        widget.refresh();
        options.onSelectionChange?.(items[selectedIndex]!, selectedIndex, ctx);
        return true;
      }
      if (matchesKey(data, "up")) {
        if (selectedIndex < cols) return false;
        selectedIndex -= cols;
        widget.refresh();
        options.onSelectionChange?.(items[selectedIndex]!, selectedIndex, ctx);
        return true;
      }
      if (matchesKey(data, "down")) {
        const nextRowStart = (Math.floor(selectedIndex / cols) + 1) * cols;
        if (nextRowStart >= items.length) return false;
        const nextIndex = Math.min(nextRowStart + (selectedIndex % cols), items.length - 1);
        selectedIndex = nextIndex;
        widget.refresh();
        options.onSelectionChange?.(items[selectedIndex]!, selectedIndex, ctx);
        return true;
      }
      if (matchesKey(data, "space") || matchesKey(data, "enter")) {
        if (selectedIndex < 0 || selectedIndex >= items.length) return false;
        options.onActivate?.(items[selectedIndex]!, selectedIndex, ctx);
        return true;
      }
      return false;
    },
  });

  const selectIndexInternal = (index: number, ctx: ExtensionContext | undefined): boolean => {
    if (index < 0 || index >= items.length) return false;
    if (index === selectedIndex) return true;
    selectedIndex = index;
    widget.refresh();
    if (ctx) options.onSelectionChange?.(items[index]!, index, ctx);
    return true;
  };

  return {
    get id() {
      return widget.id;
    },
    getItems() {
      return items;
    },
    setItems(nextItems) {
      const previousIndex = selectedIndex;
      const previousItem = previousIndex >= 0 ? items[previousIndex] : undefined;
      const previousToken = previousItem !== undefined ? tokenOf(previousItem, previousIndex) : undefined;

      items = [...nextItems];
      if (items.length === 0) {
        selectedIndex = -1;
      } else if (previousItem !== undefined && keyOption) {
        const found = items.findIndex((item, index) => keyOption(item, index) === previousToken);
        selectedIndex = found >= 0 ? found : Math.min(Math.max(previousIndex, 0), items.length - 1);
      } else {
        selectedIndex = Math.min(Math.max(previousIndex, 0), items.length - 1);
      }

      const nextFocusable = items.length > 0;
      if (nextFocusable !== focusable) {
        focusable = nextFocusable;
        widget.setFocusable(focusable);
      }
      widget.refresh();

      const nextItem = selectedIndex >= 0 ? items[selectedIndex] : undefined;
      const nextToken = nextItem !== undefined ? tokenOf(nextItem, selectedIndex) : undefined;
      if (sessionCtx && nextItem !== undefined && nextToken !== previousToken) {
        options.onSelectionChange?.(nextItem, selectedIndex, sessionCtx);
      }
    },
    getSelected() {
      return selectedIndex >= 0 ? items[selectedIndex] : undefined;
    },
    getSelectedIndex() {
      return selectedIndex;
    },
    selectIndex(index) {
      return selectIndexInternal(index, sessionCtx);
    },
    selectKey(key) {
      if (!keyOption) return false;
      const index = items.findIndex((item, itemIndex) => keyOption(item, itemIndex) === key);
      return index >= 0 ? selectIndexInternal(index, sessionCtx) : false;
    },
    refresh() {
      widget.refresh();
    },
    dispose() {
      widget.dispose();
    },
  };
}
