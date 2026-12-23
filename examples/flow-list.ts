/**
 * Flow list demo: uses the prebuilt `createFlowListWidget` template.
 *
 * Left/Right move the selection internally and decline at the ends so the host
 * can move focus to a neighboring widget (edge fallthrough). Up/Down and Escape
 * decline to host navigation/exit. Space/Enter activates the selected item.
 *
 * When unfocused, all items show hollow markers; when focused, the selected
 * item shows the filled marker with inverse color emphasis.
 *
 * Run with: pi -e examples/flow-list.ts
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createFlowListWidget } from "../src/api.ts";

const TASKS = ["typecheck", "build", "test", "package"];

export default function (pi: ExtensionAPI): void {
  createFlowListWidget(pi, {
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
