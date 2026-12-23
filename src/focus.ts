import type { FooterWidgetBox } from "./types.ts";

export type FocusDirection = "left" | "right" | "up" | "down";

function buildRows(boxes: readonly FooterWidgetBox[]): FooterWidgetBox[][] {
  const sorted = [...boxes].sort((a, b) => a.y - b.y || a.x - b.x || a.id.localeCompare(b.id));
  const rows: FooterWidgetBox[][] = [];
  for (const box of sorted) {
    const last = rows[rows.length - 1];
    if (last && last[0]!.y === box.y) last.push(box);
    else rows.push([box]);
  }
  for (const row of rows) row.sort((a, b) => a.x - b.x || a.id.localeCompare(b.id));
  return rows;
}

function pickTargetInRow(row: readonly FooterWidgetBox[], current: FooterWidgetBox): FooterWidgetBox {
  const currentCenter = current.x + current.width / 2;
  let best = row[0]!;
  let bestOverlap = -1;
  let bestDistance = Infinity;
  for (const box of row) {
    const overlap = Math.max(
      0,
      Math.min(current.x + current.width, box.x + box.width) - Math.max(current.x, box.x),
    );
    const distance = Math.abs(box.x + box.width / 2 - currentCenter);
    if (overlap > bestOverlap || (overlap === bestOverlap && distance < bestDistance)) {
      best = box;
      bestOverlap = overlap;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * Find the focusable widget adjacent in a direction from `currentId`.
 * Boxes are in footer-local coordinates; boxes sharing a y form a row.
 * Left/right move within the current row; up/down move to the adjacent row.
 * Within a target row, prefer horizontal overlap, then nearest center.
 */
export function findDirectionalTarget(
  boxes: readonly FooterWidgetBox[],
  currentId: string,
  direction: FocusDirection,
): string | undefined {
  const current = boxes.find((box) => box.id === currentId);
  if (!current) return undefined;
  const rows = buildRows(boxes);
  const rowIndex = rows.findIndex((row) => row.some((box) => box.id === currentId));
  if (rowIndex < 0) return undefined;

  if (direction === "left" || direction === "right") {
    const row = rows[rowIndex]!;
    const currentIndex = row.findIndex((box) => box.id === currentId);
    const targetIndex = direction === "left" ? currentIndex - 1 : currentIndex + 1;
    return row[targetIndex]?.id;
  }

  const targetRowIndex = direction === "up" ? rowIndex - 1 : rowIndex + 1;
  const targetRow = rows[targetRowIndex];
  if (!targetRow || targetRow.length === 0) return undefined;
  return pickTargetInRow(targetRow, current).id;
}
