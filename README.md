# pi-modular-footer

A cooperative, modular Pi footer host. One extension owns `ctx.ui.setFooter(...)`; other extensions register widgets and push content over the shared event bus (`pi.events`).

## Goal

Only one extension can own `ctx.ui.setFooter(...)`. Extensions that want footer space — a text status, a multi-line list, a toggle control — otherwise overwrite each other's footer changes.

This package is that one shared owner. Other extensions register **widgets** over `pi.events`, push their own pre-rendered content, and get layout, width notifications for full-width widgets, and (planned) focus/input routing from the host.

Origin use case: a subagents extension shows active subagents as a navigable list in the footer and, on selection, opens that subagent's transcript. The subagent extension implements the transcript view; the footer host provides the shared list surface and interaction routing without displacing the footers of other extensions.

## Model at a glance

The footer is a vertical sequence of lines:

1. **Flow area** — `flow` widgets are packed left-to-right into host-maintained lines with a dim ` │ ` separator. If a widget does not fit on the current line, the host moves the whole widget to the next flow line.
2. **Dedicated widgets** — each `dedicated` widget gets its own full-width band after the flow area and may render any number of lines.

Providers push rendered terminal lines and own their widget's styling and interaction state (selection, toggles, etc.). The host caches content, measures with ANSI-aware `visibleWidth`, truncates with `truncateToWidth`, pads to full width, and records widget boxes for hit-testing. Only dedicated widgets are notified of footer width changes; flow widgets are laid out by the host from intrinsic content.

Widget ordering is not a contract: pi may load extensions in any order, the host renders widgets in registration order, and providers must not rely on relative placement or extension load order.

## Docs

- [docs/design.md](docs/design.md) — architecture and design decisions (ownership, content model, layout, interaction, boundaries)
- [docs/protocol.md](docs/protocol.md) — event channels, payload contract, and provider rules
- [docs/status.md](docs/status.md) — what is implemented now vs. scaffolded, and open policy decisions

## Example provider

```ts
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  MODULAR_FOOTER_REGISTER_WIDGET,
  MODULAR_FOOTER_UNREGISTER_WIDGET,
  MODULAR_FOOTER_UPDATE_WIDGET,
} from "pi-modular-footer/api";

export default function (pi: ExtensionAPI) {
  const render = (theme: any, modelId: string) => [
    `${theme.fg("dim", "model:")} ${theme.fg("accent", modelId)}`,
  ];

  pi.on("session_start", async (_event, ctx) => {
    pi.events.emit(MODULAR_FOOTER_REGISTER_WIDGET, {
      id: "my-extension.model",
      kind: "flow",
      label: "Model",
      content: render(ctx.ui.theme, ctx.model?.id ?? "none"),
    });
  });

  pi.on("model_select", async (_event, ctx) => {
    pi.events.emit(MODULAR_FOOTER_UPDATE_WIDGET, {
      id: "my-extension.model",
      content: render(ctx.ui.theme, ctx.model?.id ?? "none"),
    });
  });

  pi.on("session_shutdown", async () => {
    pi.events.emit(MODULAR_FOOTER_UNREGISTER_WIDGET, { id: "my-extension.model" });
  });
}
```

Providers should register during `session_start` (not during extension factory execution). The host registers its bus listeners when its own extension loads, so it is already listening before any `session_start` handler runs regardless of extension load order.

See `examples/demo-widgets.ts` for a runnable demo:
`pi -e examples/demo-widgets.ts`.

## Development

```bash
npm install
npm run typecheck
npm test
```
