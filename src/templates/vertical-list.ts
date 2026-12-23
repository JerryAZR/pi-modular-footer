import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  createFooterGridWidget,
  type GridWidgetHandle,
  type GridWidgetOptions,
} from "./grid.ts";

export type VerticalListWidgetOptions<T> = Omit<
  GridWidgetOptions<T>,
  "columns" | "gap" | "minCellWidth"
>;
export type VerticalListWidgetHandle<T> = GridWidgetHandle<T>;

/**
 * Prebuilt vertical list template: a single-column tree list sharing the grid's
 * title/cap, marker, emphasis, selection, and keyed-update semantics.
 */
export function createVerticalListWidget<T>(
  pi: ExtensionAPI,
  options: VerticalListWidgetOptions<T>,
): VerticalListWidgetHandle<T> {
  const title = options.title?.trim().replace(/:$/, "");
  const label = options.label ?? (title ? `${title} vertical list` : "vertical list");
  return createFooterGridWidget(pi, { ...options, columns: 1, label });
}
