/**
 * Windowed grid demo: uses `createFooterGridWidget` with `maxRows`.
 *
 * A multi-column tree grid capped at 3 visible item rows. As you move the
 * selection down, the window scrolls minimally and the header reports hidden
 * rows above/below, e.g.:
 *   Run  ↑ +1 ↓ +1
 * Resize the terminal to reflow columns while keeping the selection visible.
 *
 * Arrow keys move within the grid; Space/Enter activates; Escape exits focus.
 *
 * Run with: pi -e examples/windowed-grid.ts
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createFooterGridWidget } from "pi-modular-footer/api";

const TASKS = [
  "build",
  "typecheck",
  "lint",
  "test",
  "package",
  "deploy",
  "docs",
  "release",
  "clean",
  "verify",
  "benchmark",
  "profile",
  "archive",
  "publish",
  "tag",
];

export default function (pi: ExtensionAPI): void {
  createFooterGridWidget(pi, {
    title: "Run",
    label: "windowed task grid",
    items: TASKS,
    key: (task) => task,
    renderItem: (task) => task,
    minCellWidth: 12,
    gap: 2,
    maxRows: 3,
    onActivate: (task, _index, ctx) => {
      ctx.ui.notify(`run ${task}`, "info");
    },
  });
}
