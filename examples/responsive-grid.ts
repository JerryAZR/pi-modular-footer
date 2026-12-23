/**
 * Responsive grid demo: uses the prebuilt `createFooterGridWidget` template.
 *
 * The grid is a dedicated tree band with a title, equal-width cells, and
 * marker-based selection. Resize the terminal while footer-focused to see the
 * columns and rows reflow.
 *
 * Arrow keys move within the grid and decline at boundaries (edge fallthrough);
 * Space/Enter activates the selected cell; Escape exits footer focus.
 *
 * Run with: pi -e examples/responsive-grid.ts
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
];

export default function (pi: ExtensionAPI): void {
  createFooterGridWidget(pi, {
    title: "Run",
    label: "run task grid",
    items: TASKS,
    key: (task) => task,
    renderItem: (task) => task,
    minCellWidth: 12,
    gap: 2,
    onActivate: (task, _index, ctx) => {
      ctx.ui.notify(`run ${task}`, "info");
    },
  });
}
