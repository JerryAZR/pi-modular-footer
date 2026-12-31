# pi-modular-footer

A cooperative, modular Pi footer host. One extension owns `ctx.ui.setFooter(...)`; other extensions register widgets and push content over the shared event bus (`pi.events`).

## Goal

Only one extension can own `ctx.ui.setFooter(...)`. Extensions that want footer space — a text status, a multi-line list, a toggle control — otherwise overwrite each other's footer changes.

This package is that one shared owner. Other extensions register **widgets** over `pi.events`, push their own pre-rendered content, and get layout, width notifications for full-width widgets, and keyboard focus/input routing from the host. Providers can depend on this package as a library and call `installModularFooter(pi)` or `createFooterWidget(pi, ...)`; installing the package directly as an extension also works.

Origin use case: a subagents extension shows active subagents as a navigable list in the footer and, on selection, opens that subagent's transcript. The subagent extension implements the transcript view; the footer host provides the shared list surface and interaction routing without displacing the footers of other extensions.

## Install / use

Requires Node.js `>=22.19.0`.

**Standalone extension** — install it so pi loads the host and its default widgets:

```bash
pi install npm:pi-modular-footer
# or from git:
pi install git:github.com/JerryAZR/pi-modular-footer
```

From a local clone, run it one-off with `pi -e ./index.ts`.

**Library dependency for providers** — depend on the package and import the provider API:

```bash
npm install pi-modular-footer
```

```ts
import { createFooterWidget } from "pi-modular-footer/api";
```

The root entry (`pi-modular-footer` / `index.ts`) is the standalone extension; `pi-modular-footer/api` (`src/api.ts`) is the library surface for provider extensions.

## Model at a glance

The footer is a vertical sequence of lines:

1. **Flow area** — `flow` widgets are packed left-to-right into host-maintained lines with a dim ` │ ` separator. If a widget does not fit on the current line, the host moves the whole widget to the next flow line.
2. **Dedicated widgets** — each `dedicated` widget gets its own full-width band after the flow area and may render any number of lines.

Providers push rendered terminal lines and own their widget's styling and interaction state (selection, toggles, etc.). The host caches content, measures with ANSI-aware `visibleWidth`, truncates with `truncateToWidth`, pads to full width, and records widget boxes for focus navigation and future hit-testing. Only dedicated widgets are notified of footer width changes; flow widgets are laid out by the host from intrinsic content.

Keyboard interaction: while the composer is focused, Alt+Down enters footer focus (plain Down also enters when the composer is empty and no autocomplete is open). Navigation is directional: the focused widget gets keys first; after it declines, Left/Right move within a row, Up/Down move between rows, Up at the top row returns focus to the composer, and Escape exits footer focus. The client helper provides a width-stable bold focus visual by default; choose `focusEmphasis: "bold" | "inverse"`, or override via `focusVisual`/render your own focus styling from `focus-changed` (an identity `focusVisual` opts out of default theming). `emphasizeLines` is exported for custom bold/inverse formatting.

Layout order is computed per band (flow, then dedicated) at render time: built-in default slots render first in fixed order, then provider widgets with a `key` sorted by key, then unkeyed widgets sorted by `id` (code-unit order). Relative order between providers without coordinated keys is not a contract. Registrations may declare an optional semantic `key`; namespace keys (`<extension>.<widget>`) to group and order an extension's widgets. Widget `id` collisions are always rejected (ids are opaque unique handles — UUIDs for helper widgets and built-in defaults); `key` collisions are rejected unless `override: true` is set.

The host provides default keyed flow widgets that render in order: `cwd`, `git` (`⎇` branch plus dirty/conflict/ahead/behind state), `model` (model id with thinking level, colored with Pi's thinking-level palette), `context` (10-cell `━` progress line + percentage + used/cap tokens, green/yellow/red thresholds), and `usage` (cumulative `↑input ↓output RcacheRead CHhit%`, muted, hidden until non-zero). A final dedicated `statuses` row bridges extension statuses set via `ctx.ui.setStatus()` (sorted by key, whitespace-sanitized, hidden when empty). Providers can replace any default by claiming the same `key` with `override: true`.

## Docs

- [docs/guide.md](docs/guide.md) — provider development guide: dependency setup, id/key conventions, helper lifecycle, keyboard/focus patterns, widget templates, and custom widgets
- [docs/design.md](docs/design.md) — architecture and design decisions (ownership, content model, layout, interaction, boundaries)
- [docs/protocol.md](docs/protocol.md) — event channels, payload contract, and provider rules
- [docs/status.md](docs/status.md) — what is implemented now vs. planned/not wired, and open policy decisions

## Example provider

```ts
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createFooterWidget, type FooterWidgetHandle } from "pi-modular-footer/api";

export default function (pi: ExtensionAPI) {
  const widget: FooterWidgetHandle = createFooterWidget(pi, {
    kind: "flow",
    label: "Model",
    content: (ctx) => {
      const theme = ctx.ui.theme;
      return [`${theme.fg("dim", "model:")} ${theme.fg("accent", ctx.model?.id ?? "none")}`];
    },
  });

  pi.on("model_select", async () => {
    widget.refresh();
  });
}
```

`createFooterWidget` calls `installModularFooter(pi)` and handles registration on `session_start` and unregistration on `session_shutdown`. `refresh()` re-evaluates the configured `content` callback; `update(lines)` installs an explicit content override until the next `refresh()`. With manual event emissions, providers should register during `session_start` (not during extension factory execution); the host listens from extension load, before any `session_start` handler runs regardless of extension load order.

See `examples/` for small standalone demos, one per usage:

- `pi -e examples/status-widget.ts` — minimal non-focusable flow status widget
- `pi -e ./index.ts -e examples/status-agent.ts -e examples/status-tools.ts -e examples/status-ticker.ts` — several extensions using `ctx.ui.setStatus()` rendered by the default `statuses` row
- `pi -e examples/print-buttons.ts` — focusable flow buttons with default bold focus visual
- `pi -e examples/flow-list.ts` — prebuilt flow list template with ▷/▶ marker selection and edge fallthrough
- `pi -e examples/responsive-grid.ts` — prebuilt tree-grid template reflowing equal-width cells on `width-changed`
- `pi -e examples/vertical-list.ts` — prebuilt single-column tree list template
- `pi -e examples/windowed-grid.ts` — multi-column tree grid with a `maxRows` scrolling window and hidden-row counts
- `pi -e examples/windowed-list.ts` — vertical list template with a `maxRows` scrolling window and hidden-row counts
- `pi -e examples/live-clock.ts` — non-focusable flow widget pushing a time update every second

## Development

```bash
npm install
npm run check   # typecheck + tests
```

## Publishing

Pushing a `v*` tag publishes to npm automatically via `.github/workflows/publish.yml` using npm trusted publishing (OIDC, no npm token secret needed) with provenance. The tag must match `package.json` (`v0.3.0` for version `0.3.0`).

Before the first automated release, configure a Trusted Publisher for the package on npmjs.com (package Settings → Trusted Publishing): GitHub Actions, owner `JerryAZR`, repository `pi-modular-footer`, workflow filename `publish.yml`.

```bash
npm version 0.3.0 --no-git-tag-version # update package.json + lockfile
# update CHANGELOG.md, commit, then:
git tag v0.3.0
git push origin main v0.3.0
```

The workflow can also be run manually from the Actions tab.
