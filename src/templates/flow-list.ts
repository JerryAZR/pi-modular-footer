import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { matchesKey, visibleWidth } from "@earendil-works/pi-tui";
import { createFooterWidget, type FooterWidgetHandle } from "../client.ts";
import { emphasizeLine, type Emphasis } from "../emphasis.ts";
import { singleLine } from "../util.ts";
import {
  createListSelection,
  createListWidgetHandle,
  type ListWidgetHandle,
} from "./selection.ts";

export type FlowListMarkers = {
  unselected?: string;
  selected?: string;
};

export type FlowListSelectionEmphasis = Emphasis;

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
   * Default "bold" (keeps original colors); set "none" for marker-only display
   * or "inverse" for reverse video.
   */
  selectionEmphasis?: FlowListSelectionEmphasis;
  /** Text shown when the list is empty; omitted means render nothing. */
  emptyText?: string;
};

export type FlowListWidgetHandle<T> = ListWidgetHandle<T>;

function titleParts(title: string | undefined): { visible: string; label: string } {
  const trimmed = singleLine(title?.trim() ?? "");
  if (!trimmed) return { visible: "", label: "" };
  if (trimmed.endsWith(":")) {
    return { visible: trimmed, label: trimmed.slice(0, -1).trimEnd() };
  }
  return { visible: `${trimmed}:`, label: trimmed };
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
  let sessionCtx: ExtensionContext | undefined;
  const selection = createListSelection<T>({
    items: options.items,
    key: options.key,
    onSelectionChange: options.onSelectionChange,
  });

  const selectedMarker = singleLine(options.markers?.selected ?? "▶");
  const unselectedMarker = singleLine(options.markers?.unselected ?? "▷");
  const markerWidth = Math.max(visibleWidth(selectedMarker), visibleWidth(unselectedMarker));
  const paddedMarker = (marker: string) =>
    marker + " ".repeat(Math.max(0, markerWidth - visibleWidth(marker)));
  const selectedMark = paddedMarker(selectedMarker);
  const unselectedMark = paddedMarker(unselectedMarker);
  const emphasis = options.selectionEmphasis ?? "bold";
  const title = titleParts(options.title);

  const render = (theme: Theme, focused: boolean): string[] => {
    const items = selection.getItems();
    const selectedIndex = selection.getSelectedIndex();
    const prefix = title.visible ? `${theme.fg("muted", title.visible)} ` : "";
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
      return isSelected ? emphasizeLine(segment, emphasis) : segment;
    });
    return [prefix + segments.join("  ")];
  };

  const widget: FooterWidgetHandle = createFooterWidget(pi, {
    kind: "flow",
    label: options.label ?? (title.label ? `${title.label} list` : "flow list"),
    focusable: selection.getItems().length > 0,
    // The template owns focus/selection display via the marker swap.
    focusVisual: (lines) => lines,
    content: (ctx, state) => {
      sessionCtx = ctx;
      return render(ctx.ui.theme, state.focused);
    },
    onInput: (data, ctx) => {
      const items = selection.getItems();
      const selectedIndex = selection.getSelectedIndex();
      if (items.length === 0) return false;
      if (matchesKey(data, "left")) {
        if (selectedIndex <= 0) return false; // edge fallthrough to host
        selection.selectIndex(selectedIndex - 1, ctx, () => widget.refresh());
        return true;
      }
      if (matchesKey(data, "right")) {
        if (selectedIndex < 0 || selectedIndex >= items.length - 1) return false;
        selection.selectIndex(selectedIndex + 1, ctx, () => widget.refresh());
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

  const offSessionShutdown = pi.on("session_shutdown", () => {
    sessionCtx = undefined;
  });

  return createListWidgetHandle(widget, selection, () => sessionCtx, offSessionShutdown);
}
