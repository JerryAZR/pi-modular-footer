/**
 * Windowed vertical list demo: uses `createVerticalListWidget` with `maxRows`.
 *
 * Long lists render a minimal-scrolling window around the selected item.
 * The header shows how many rows are hidden above/below:
 *   Run  ↑ +2 ↓ +3
 *
 * Up/Down move selection and scroll the window; Escape exits footer focus.
 *
 * Run with: pi -e examples/windowed-list.ts
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createVerticalListWidget } from "pi-modular-footer/api";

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
  "archive",
];

export default function (pi: ExtensionAPI): void {
  createVerticalListWidget(pi, {
    title: "Run",
    label: "windowed task list",
    items: TASKS,
    key: (task) => task,
    renderItem: (task) => task,
    maxRows: 4,
    onActivate: (task, _index, ctx) => {
      ctx.ui.notify(`run ${task}`, "info");
    },
  });
}
