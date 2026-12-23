import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { FooterWidgetBox, FooterWidgetKind } from "./types.ts";

export const DEFAULT_SEPARATOR = " │ ";

export type LayoutWidget = {
  id: string;
  kind: FooterWidgetKind;
  content: readonly string[];
};

export type FooterLayoutOptions = {
  width: number;
  flow: readonly LayoutWidget[];
  dedicated: readonly LayoutWidget[];
  /** Already-styled separator inserted between flow widgets on the same line. */
  separator: string;
};

export type FooterLayoutResult = {
  lines: string[];
  boxes: FooterWidgetBox[];
};

function stripNewlines(text: string): string {
  return text.replace(/[\r\n]+/g, " ");
}

function padToWidth(line: string, width: number): string {
  return line + " ".repeat(Math.max(0, width - visibleWidth(line)));
}

function maxLineWidth(lines: readonly string[]): number {
  let width = 0;
  for (const line of lines) width = Math.max(width, visibleWidth(line));
  return width;
}

function normalizeLines(content: readonly string[]): string[] {
  return content.map(stripNewlines);
}

type FlowItem = {
  id: string;
  lines: string[];
  width: number;
  height: number;
};

/**
 * Lay out footer widgets:
 *   1. flow widgets are packed left-to-right into host-maintained lines
 *   2. dedicated widgets each get their own full-width band afterward
 *
 * Every emitted line fits within `width` and is padded to `width`.
 */
export function layoutFooter(options: FooterLayoutOptions): FooterLayoutResult {
  const width = Number.isFinite(options.width) ? Math.max(0, Math.floor(options.width)) : 0;
  if (width <= 0) return { lines: [], boxes: [] };

  const separatorWidth = visibleWidth(options.separator);
  const lines: string[] = [];
  const boxes: FooterWidgetBox[] = [];

  const flowItems: FlowItem[] = [];
  for (const widget of options.flow) {
    const widgetLines = normalizeLines(widget.content);
    if (widgetLines.length === 0) continue;
    const rawWidth = maxLineWidth(widgetLines);
    if (rawWidth <= 0) continue;
    const itemWidth = Math.min(rawWidth, width);
    flowItems.push({
      id: widget.id,
      lines: widgetLines.map((line) => truncateToWidth(line, itemWidth)),
      width: itemWidth,
      height: widgetLines.length,
    });
  }

  const rows: FlowItem[][] = [];
  let currentRow: FlowItem[] = [];
  let usedWidth = 0;
  for (const item of flowItems) {
    const needed = currentRow.length === 0 ? item.width : usedWidth + separatorWidth + item.width;
    if (currentRow.length > 0 && needed > width) {
      rows.push(currentRow);
      currentRow = [];
      usedWidth = 0;
    }
    usedWidth = currentRow.length === 0 ? item.width : usedWidth + separatorWidth + item.width;
    currentRow.push(item);
  }
  if (currentRow.length > 0) rows.push(currentRow);

  for (const row of rows) {
    const startY = lines.length;
    const rowHeight = Math.max(...row.map((item) => item.height));
    const xPositions: number[] = [];
    let x = 0;
    row.forEach((item, index) => {
      if (index > 0) x += separatorWidth;
      xPositions.push(x);
      x += item.width;
    });

    for (let lineIndex = 0; lineIndex < rowHeight; lineIndex++) {
      let lastActive = -1;
      for (let index = 0; index < row.length; index++) {
        if (lineIndex < row[index]!.height) lastActive = index;
      }
      let line = "";
      for (let index = 0; index <= lastActive; index++) {
        const item = row[index]!;
        if (index > 0) line += options.separator;
        if (lineIndex < item.height) {
          line += padToWidth(truncateToWidth(item.lines[lineIndex] ?? "", item.width), item.width);
        } else {
          line += " ".repeat(item.width);
        }
      }
      lines.push(padToWidth(truncateToWidth(line, width), width));
    }

    row.forEach((item, index) => {
      boxes.push({
        id: item.id,
        kind: "flow",
        x: xPositions[index] ?? 0,
        y: startY,
        width: item.width,
        height: item.height,
      });
    });
  }

  for (const widget of options.dedicated) {
    const widgetLines = normalizeLines(widget.content);
    if (widgetLines.length === 0) continue;
    if (maxLineWidth(widgetLines) <= 0) continue;
    const startY = lines.length;
    for (const line of widgetLines) {
      lines.push(padToWidth(truncateToWidth(line, width), width));
    }
    boxes.push({
      id: widget.id,
      kind: "dedicated",
      x: 0,
      y: startY,
      width,
      height: widgetLines.length,
    });
  }

  return { lines, boxes };
}
