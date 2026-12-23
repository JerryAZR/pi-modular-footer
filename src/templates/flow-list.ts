import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { matchesKey, visibleWidth } from "@earendil-works/pi-tui";
import { createFooterWidget, type FooterWidgetHandle } from "../client.ts";

export type FlowListMarkers = {
  unselected?: string;
  selected?: string;
};

export type FlowListSelectionEmphasis = "none" | "bold" | "inverse";

export type FlowListWidgetOptions<T> = {
  /** Diagnostics name (defaults from title or "flow list"). */
  label?: string;
  /** Optional visible prefix, rendered muted as "<title>: " (e.g. "Run"). */
  title?: string;
  items?: readonly T[];
  /** Stable item identity for preserving selection across setItems/reorder. Defaults to index. */
  key?: (item: T, index: number) => string | number;
  /** Single-line label content. The template owns marker, spacing, and selection styling. */
  renderItem: (item: T, index: number) => string;
  onActivate?: (item: T, index: number, ctx: ExtensionContext) => void;
  onSelectionChange?: (item: T, index: number, ctx: ExtensionContext) => void;
  /** Marker glyphs; default hollow "▷" / filled "▶". Widths are normalized for stability. */
  markers?: FlowListMarkers;
  /**
   * Emphasis for the focused selected item in addition to the filled marker.
   * Default "inverse" (reverse video); set "none" for marker-only display or
   * "bold" for a lighter emphasis.
   */
  selectionEmphasis?: FlowListSelectionEmphasis;
  /** Text shown when the list is empty; omitted means render nothing. */
  emptyText?: string;
};

export type FlowListWidgetHandle<T> = {
  readonly id: string;
  getItems(): readonly T[];
  setItems(items: readonly T[]): void;
  getSelected(): T | undefined;
  getSelectedIndex(): number;
  /** Programmatically select by index. Returns false if out of range. */
  selectIndex(index: number): boolean;
  /** Programmatically select by key (requires the `key` option). Returns false if not found. */
  selectKey(key: string | number): boolean;
  /** Re-render after mutating items in place. */
  refresh(): void;
  dispose(): void;
};

function singleLine(text: string): string {
  return text.replace(/[\r\n]+/g, " ");
}

function normalizeTitle(title: string | undefined): string {
  const trimmed = title?.trim();
  if (!trimmed) return "";
  return trimmed.endsWith(":") ? trimmed : `${trimmed}:`;
}

function emphasize(
  theme: Theme,
  segment: string,
  emphasis: FlowListSelectionEmphasis,
): string {
  if (emphasis === "bold") return theme.bold(segment);
  if (emphasis === "inverse") return theme.inverse(segment);
  return segment;
}

/**
 * Prebuilt horizontal flow-list template.
 *
 * Renders a single-line flow widget of marker-prefixed items:
 *   Run: ▷ typecheck  ▶ build  ▷ test
 *
 * Selection/focus display:
 *   - Unfocused: all items show the hollow marker (no visible selection).
 *   - Focused: only the internally selected item shows the filled marker.
 * The internal selection is retained while unfocused and restored on re-entry.
 *
 * Left/Right move selection internally and decline at the ends so the host can
 * move widget focus (edge fallthrough). Up/Down and Escape decline to host
 * navigation/exit. Space/Enter activate the selected item.
 */
export function createFlowListWidget<T>(
  pi: ExtensionAPI,
  options: FlowListWidgetOptions<T>,
): FlowListWidgetHandle<T> {
  let items: readonly T[] = options.items ? [...options.items] : [];
  let selectedIndex = items.length > 0 ? 0 : -1;
  let sessionCtx: ExtensionContext | undefined;
  let focusable = items.length > 0;

  const keyOption = options.key;
  const selectedMarker = singleLine(options.markers?.selected ?? "▶");
  const unselectedMarker = singleLine(options.markers?.unselected ?? "▷");
  const markerWidth = Math.max(visibleWidth(selectedMarker), visibleWidth(unselectedMarker));
  const paddedMarker = (marker: string) =>
    marker + " ".repeat(Math.max(0, markerWidth - visibleWidth(marker)));
  const selectedMark = paddedMarker(selectedMarker);
  const unselectedMark = paddedMarker(unselectedMarker);
  const emphasis = options.selectionEmphasis ?? "inverse";
  const visibleTitle = normalizeTitle(options.title);

  const tokenOf = (item: T, index: number): string | number =>
    keyOption ? keyOption(item, index) : index;

  const render = (theme: Theme, focused: boolean): string[] => {
    const prefix = visibleTitle ? `${theme.fg("muted", visibleTitle)} ` : "";
    if (items.length === 0) {
      return options.emptyText === undefined
        ? []
        : [prefix + theme.fg("muted", singleLine(options.emptyText))];
    }

    const segments = items.map((item, index) => {
      const isSelected = focused && index === selectedIndex;
      const marker = isSelected ? selectedMark : unselectedMark;
      const label = singleLine(String(options.renderItem(item, index) ?? ""));
      const segment = `${marker} ${label}`;
      return isSelected ? emphasize(theme, segment, emphasis) : segment;
    });
    return [prefix + segments.join("  ")];
  };

  const widget: FooterWidgetHandle = createFooterWidget(pi, {
    kind: "flow",
    label: options.label ?? (visibleTitle ? `${visibleTitle} list` : "flow list"),
    focusable,
    // The template owns focus/selection display via the marker swap.
    focusVisual: (lines) => lines,
    content: (ctx, state) => {
      sessionCtx = ctx;
      return render(ctx.ui.theme, state.focused);
    },
    onInput: (data, ctx) => {
      if (items.length === 0) return false;
      if (matchesKey(data, "left")) {
        if (selectedIndex <= 0) return false; // edge fallthrough to host
        selectedIndex--;
        widget.refresh();
        options.onSelectionChange?.(items[selectedIndex]!, selectedIndex, ctx);
        return true;
      }
      if (matchesKey(data, "right")) {
        if (selectedIndex < 0 || selectedIndex >= items.length - 1) return false;
        selectedIndex++;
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
        const found = items.findIndex(
          (item, index) => keyOption(item, index) === previousToken,
        );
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
