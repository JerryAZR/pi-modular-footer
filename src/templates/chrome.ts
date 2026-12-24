import { visibleWidth } from "@earendil-works/pi-tui";
import { singleLine } from "../util.ts";

export type MarkerPair = {
  selected?: string;
  unselected?: string;
};

export type MarkerSet = {
  /** Padded selected marker. */
  selected: string;
  /** Padded unselected marker. */
  unselected: string;
  /** Shared visible width of both marker slots. */
  width: number;
};

export function createMarkerSet(
  markers: MarkerPair | undefined,
  defaults: { selected: string; unselected: string },
  minWidth = 0,
): MarkerSet {
  const selected = singleLine(markers?.selected ?? defaults.selected);
  const unselected = singleLine(markers?.unselected ?? defaults.unselected);
  const width = Math.max(minWidth, visibleWidth(selected), visibleWidth(unselected));
  const pad = (marker: string) =>
    marker + " ".repeat(Math.max(0, width - visibleWidth(marker)));
  return {
    selected: pad(selected),
    unselected: pad(unselected),
    width,
  };
}
