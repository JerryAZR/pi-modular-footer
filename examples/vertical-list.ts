/**
 * Vertical list demo: uses the prebuilt `createVerticalListWidget` template.
 *
 * A single-column tree list with a title line and marker-based selection.
 * Up/Down move within the list and decline at the ends (edge fallthrough);
 * Left/Right decline to host navigation; Space/Enter activates; Escape exits.
 *
 * Run with: pi -e examples/vertical-list.ts
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createVerticalListWidget } from "pi-modular-footer/api";

const TASKS = ["build", "typecheck", "test", "package"];

export default function (pi: ExtensionAPI): void {
  createVerticalListWidget(pi, {
    title: "Run",
    label: "run task list",
    items: TASKS,
    key: (task) => task,
    renderItem: (task) => task,
    onActivate: (task, _index, ctx) => {
      ctx.ui.notify(`run ${task}`, "info");
    },
  });
}
