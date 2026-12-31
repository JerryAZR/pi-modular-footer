# Provider development guide

How another pi extension depends on `pi-modular-footer`, contributes footer widgets, follows the interaction conventions, and defines custom widgets.

See [design.md](design.md) for architecture, [protocol.md](protocol.md) for the raw event contract, and [status.md](status.md) for what is implemented vs. planned.

## 1. Install as a provider dependency

Providers normally depend on this package as a library rather than asking users to install it as a separate extension.

```bash
npm install pi-modular-footer
```

In the provider's `package.json`:

```json
{
  "name": "pi-my-provider",
  "type": "module",
  "pi": {
    "extensions": ["./index.ts"]
  },
  "dependencies": {
    "pi-modular-footer": "^0.1.0"
  },
  "peerDependencies": {
    "@earendil-works/pi-coding-agent": "*",
    "@earendil-works/pi-tui": "*"
  }
}
```

- Put `pi-modular-footer` in `dependencies`; users install only the provider package and its dependencies come with it.
- Do **not** add `node_modules/pi-modular-footer/index.ts` to the provider's `pi.extensions` list. Dependency extension paths are not a supported loading mechanism. Calling `createFooterWidget` (or `installModularFooter`) installs the host in the current runtime.
- Do not bundle a second copy of the pi runtime packages; they are peers supplied by pi.
- The package exports TypeScript source at `pi-modular-footer/api`, matching the pi extension ecosystem convention. Import from `pi-modular-footer/api`; the root entry is the standalone extension.

Installation is runtime-agnostic across module copies: the host claim uses a synchronous probe/ack handshake on the shared event bus, so multiple providers and multiple package copies produce one host. Installing `pi-modular-footer` itself as an extension also works and shares the same host.

## 2. Quick start

Create widgets during the extension factory. `createFooterWidget` installs the host if needed, registers on `session_start`, re-registers across sessions, and unregisters on `session_shutdown`.

```ts
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createFooterWidget } from "pi-modular-footer/api";

export default function (pi: ExtensionAPI) {
  const widget = createFooterWidget(pi, {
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

Useful handle methods:

| Method | Purpose |
| --- | --- |
| `update(lines)` | Push explicit content, overriding the `content` option across session transitions until `refresh()`. |
| `refresh()` | Re-evaluate the configured `content` source with the current focus state and push it. |
| `getContext()` | Current active session context, or `undefined` outside a session / after dispose. |
| `setFocusable(boolean)` | Change whether footer focus can land on this widget (`focus-changed` exits focus if it becomes non-focusable). |
| `isFocused()` | Whether this widget currently has footer keyboard focus. |
| `dispose()` | Unregister and remove lifecycle listeners; the widget can never resurrect. |

`content` callback semantics:

- Evaluated once at `session_start`, on focus changes (when no explicit `update()` override is active), and on `refresh()`.
- Receives `(ctx, { focused })`; callbacks `onInput`, `onFocus`, and `onWidth` receive `(value, ctx)`.
- After `update(lines)`, focus changes still apply `focusVisual` to those explicit lines, but the `content` callback is not re-run until `refresh()` clears the override. An explicit override is retained across `session_shutdown`/`session_start` transitions.

## 3. Widget ids, keys, and labels

### `id` — generated automatically

`createFooterWidget` generates a UUID internally for every widget and uses it to route `focus-changed`, `input`, and `width-changed`; **you do not pass an `id`**. The generated id stays stable for the widget handle across sessions, and is exposed as the read-only `widget.id` if you need it for debugging or logs.

- Because ids are unique UUIDs, two providers cannot collide on `id` in normal use, and the losing provider in a keyed override can never write to the winner's widget (different ids).
- Manual protocol users (section 9) must still supply an id matching `/^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/`; a UUID works.

### `label` — human-readable diagnostics name

`label` is an optional human-readable name such as `"Model"` or `"Subagents list"`. It is used in host diagnostics alongside the opaque generated id (for example conflict warnings), and does not participate in identity, dedupe, layout, or event routing.

### `key` — optional semantic slot

`key` names a semantic slot (for example `model`, `cwd`, `subagents.usage`). It also determines layout order within each band (flow area, then dedicated bands): built-in default slots declared for that band's kind (matched by `key`) lead in fixed order, then provider widgets with a `key` sort by `key` (code-unit order), then unkeyed widgets sort by `id`. Namespace provider keys (`<extension>.<widget>`) so an extension's widgets group together and order by name.

- `id` is an opaque unique routing handle: a duplicate id is always rejected — `override` never applies to ids. Helper widgets and built-in defaults use generated UUIDs.
- `key` collisions conflict. Without `override: true`, a conflicting registration is rejected with a diagnostic.
- With `override: true`, the new widget replaces key-conflicting widgets and renders in the slot its key claims within its `kind`'s band (the key is the sort value; changing `kind` moves it to keyed ordering in the other band); it keeps its own id.
- Two providers claiming the same key with different ids and `override: true`: last registration wins. The loser's widget is removed; its id no longer routes, so it cannot update, unregister, or receive focus/input/width events for the winner's widget. If the loser was focused, footer focus exits before replacement.

Relative order between providers without coordinated keys is **not** a contract: pi may load extensions in any order. Order within a band is stable across unregister/re-register, however, because it is derived from `key`/`id` at render time rather than registration timing.

### Default keyed widgets

The host automatically registers these non-focusable default widgets (hidden while their data is unavailable). Each keeps the same behavior on session transitions and updates when its data changes:

| Key | Display | Styling |
| --- | --- | --- |
| `cwd` | Home-shortened current directory (`~/project`) | `muted` |
| `git` | Branch glyph `⎇` prefix and branch name, with `*` dirty, `!` conflict, and `↑n`/`↓n` ahead/behind markers | Whole entry (including icon) uses clean `success` (green), dirty/detached `warning` (yellow), conflict `error` (red), status unknown `muted` |
| `model` | `<model-id> • <thinking-level>` (for non-reasoning models only the model id; off is `thinking off`); never includes the provider | Both parts use Pi's thinking-level palette (`thinkingOff` … `thinkingMax`), matching the editor border; bullet is `dim` |
| `context` | `context:` label, 10-cell `━` progress line (filled portion uses a contrast-boosted threshold color — brighter/more saturated on dark themes, darker on light themes — plus bold; unfilled portion `dim`), rounded percentage, and compact used/cap tokens (e.g. `40% 51.2K/128K`); unknown usage shows an unfilled line and `?/cap` (for example after compaction); hidden without a context window | `<50%` `success` (green), `50–75%` `warning` (yellow), `>75%` `error` (red); unfilled track and label `dim`; token counts `muted` |
| `usage` | Compact cumulative session totals from `ctx.sessionManager.getEntries()`: `↑input`, `↓output`, `RcacheRead`, and latest-assistant cache hit rate `CH99.5%` (also from tool/compaction/branch-summary/usage entries); parts are omitted when zero, tokens use the existing uppercase compact formatter (`638K`), and the widget is hidden until any part is non-zero | `muted` |
| `statuses` | Dedicated full-width row after the flow area showing extension statuses set through `ctx.ui.setStatus(key, text)` / `footerData.getExtensionStatuses()`: sorted alphabetically by key, newlines/tabs collapsed and whitespace sanitized, ANSI styling preserved, non-empty texts joined with spaces; hidden when empty | Raw extension-provided styling is preserved; the host does not wrap status text in a theme color |

Default flow widgets render in the deterministic order `cwd`, `git`, `model`, `context`, `usage` (left-to-right in flow), ahead of all provider flow widgets. The `statuses` default is a dedicated row, so it renders after all flow rows and first among dedicated rows; it updates when `ctx.ui.setStatus()` triggers a render and can be overridden with `key: "statuses"` + `override: true`. Provider widgets follow the defaults within their band: keyed widgets sorted by `key`, then unkeyed widgets sorted by `id`.

Extensions do not need to use the widget API just to contribute status text: existing `ctx.ui.setStatus()` calls keep working and are collected into the `statuses` row. Several small examples live in `examples/status-agent.ts`, `examples/status-tools.ts`, and `examples/status-ticker.ts`; run them together with the standalone host via `pi -e ./index.ts -e examples/status-agent.ts -e examples/status-tools.ts -e examples/status-ticker.ts`.

Default widgets are ordinary keyed registry entries: to replace one, register a widget with the same `key` and `override: true` (without `override`, the registration is rejected with a diagnostics warning). Overriding keeps the replaced widget's slot position when `kind` matches because the key is the sort value; a `kind` change moves it into the other band's keyed ordering. The host registers defaults during session startup before normal provider helper registrations; if a provider has already claimed a key earlier, the default yields to that widget instead of replacing it.

## 4. Flow vs. dedicated widgets

- **`flow`**: intrinsic-width content, packed left-to-right by the host with a dim ` │ ` separator. The whole widget wraps to the next flow line when it does not fit. **Never receives `width-changed`**; it cannot adapt to footer width.
- **`dedicated`**: full-width band after the flow area, one widget per row, any number of lines. Receives `width-changed` (deduplicated, also once for late registration) and may reflow using `onWidth`.

Content is an array of pre-rendered terminal lines. The host measures ANSI-aware visible width, truncates overlong lines, pads to the footer width, and records layout boxes. Newlines inside a line are normalized to spaces. Lines may contain ANSI styling. Keep content bounded and truncate/pad cells yourself where alignment matters.

## 5. Focus visual and width stability

`createFooterWidget` applies a default focus visual: bold (SGR 1/22) on all lines of the focused widget. It is zero-width, preserves original colors, and re-applies bold after embedded ANSI resets.

- Choose the built-in emphasis with `focusEmphasis: "bold" | "inverse"` (default `"bold"`; `"inverse"` uses SGR 7/27 reverse video).
- Override with `focusVisual: (lines, { focused, ctx }) => lines` (`focused` can be true or false; it runs on every push; when present, `focusEmphasis` is ignored).
- Opt out of default focus theming with an identity function (`focusVisual: (lines) => lines`) and render your own styling from `content(ctx, { focused })`.
- For custom content, `emphasizeLine(text, emphasis)` and `emphasizeLines(lines, emphasis)` are exported from `pi-modular-footer/api`; both are width-stable and re-apply the attribute after embedded SGR resets.
- **`focusVisual` vs `onFocus`:** `focusVisual` is a pure render transform applied automatically to content before it is pushed; it changes appearance only. `onFocus` is an optional side-effect notification called after that automatic update; use it for state/effects (for example closing a preview, pausing work, or notifying an external view). Most widgets do not need `onFocus`; styling should use `focusVisual`/`content(ctx, { focused })`. Calling `refresh()`/`update()` from `onFocus` triggers another push.
- **Focus styling must be width-stable**: zero-width ANSI style changes or fixed-width marker swaps. Do not change visible width or line count when focus moves; layout boxes are derived from content, so reflow moves navigation targets mid-focus.
- Whole-widget bold is intended for simple buttons/status widgets. List/grid widgets should disable it and apply marker/emphasis styling only to the selected element (see patterns below).

## 6. Keyboard interaction conventions

- While the composer is focused: `Alt+Down` enters footer focus always; plain `Down` enters only when the composer is empty and no autocomplete is open.
- Entry focuses the first focusable rendered widget. Escape exits footer focus after the focused widget declines it. `Up` at the topmost focusable row also exits footer focus back to the composer (the key is consumed and not forwarded). `Tab` is not a host traversal key.
- Focus is modal over the composer while active: all keys go to the focused widget first and never leak to the composer. If TUI focus moves to an overlay/dialog, footer focus exits and input is no longer consumed. Global app keys (for example Ctrl+C) are still consumed while footer focus is active, so Escape first.
- `onInput(data, ctx)` is synchronous. Return `true` to consume the key; return `false`/`undefined` (or omit) to decline. The helper emits `unhandled-input` synchronously and the host falls back to directional navigation or Escape exit.
- Host fallback: `Left`/`Right` within a row; `Up`/`Down` to adjacent rows (horizontal overlap, then nearest center); `Up` with no row above exits footer focus to the composer; `Down` in the bottom row stays a consumed no-op; `Escape` exits. Declined other keys are consumed no-ops.
- Key-release events are filtered by the host; providers only see press/repeat input.
- Mouse is not wired yet.

**Edge fallthrough** is the standard pattern for internal selection:

- Horizontal list (`1×N` grid in a flow widget): consume `Left`/`Right` to move selection; at the first/last item decline that direction so the host moves focus to a neighboring widget. Decline `Up`/`Down` to host row navigation.
- Vertical list (`N×1` grid): consume `Up`/`Down`; decline at top/bottom; decline `Left`/`Right`.
- Grid (`R×C`): consume arrows inside; decline at the corresponding boundary. Inconsistent row wrapping (e.g. Right wrapping to the next row while Left declines) is confusing; prefer explicit boundary fallthrough.
- Activate with `Enter`/`Space` consumed by the widget. Prefer declining `Escape` and top-edge `Up` so users can always leave footer focus.

## 7. Using prebuilt widget templates

Templates build on `createFooterWidget` and own their visual/interaction chrome while obeying the same width-stable, edge-fallthrough contracts.

**Available now:** `createFlowListWidget` (horizontal flow list), `createFooterGridWidget` (dedicated equal-width tree grid), and `createVerticalListWidget` (single-column tree list built on the grid).

Template rules:

- Templates/helper generate the unique UUID `id` automatically; you never supply one.
- Supply a diagnostic `label`, and a semantic `key` plus `override: true` only when deliberately claiming a well-known slot.
- Supply item callbacks such as `renderItem`, `key`, `onActivate`, and `onSelectionChange` (see each template's options); item styling stays width-stable and boundary keys decline to the host.
- Call template factories during the extension factory (see lifecycle note below), not lazily mid-session.

### `createFlowListWidget`

Renders a horizontal single-line flow list with marker-based selection:

```
unfocused:  Run: ▷ typecheck  ▷ build  ▷ test  ▷ package
focused:    Run: ▷ typecheck  ▶ build  ▷ test  ▷ package
```

- Unfocused means no visible selection: all markers are hollow.
- Focused selected item uses the filled marker plus bold emphasis (keeping original colors) by default; the internal selection is remembered across blur and restored on refocus.
- `Left`/`Right` move selection and decline at the ends (edge fallthrough); `Up`/`Down`/`Escape` decline to host navigation/exit; `Space`/`Enter` activate.
- Empty lists become non-focusable; provide `emptyText` to render a muted placeholder.
- `selectionEmphasis` defaults to `"bold"`; set `"none"` for marker-only display or `"inverse"` for reverse video.

```ts
import { createFlowListWidget } from "pi-modular-footer/api";

const list = createFlowListWidget(pi, {
  title: "Run",                     // optional muted prefix: "Run: "
  label: "run task list",           // diagnostics name
  items: ["typecheck", "build", "test", "package"],
  key: (task) => task,              // preserve selection across setItems/reorder
  renderItem: (task) => task,       // label text only; template adds marker/chrome
  selectionEmphasis: "bold", // default: "none" | "bold" | "inverse"
  markers: { unselected: "▷", selected: "▶" }, // optional glyph override
  onSelectionChange: (task, index, ctx) => {},
  onActivate: (task, index, ctx) => ctx.ui.notify(`run ${task}`, "info"),
});

list.setItems(["typecheck", "test"]); // selection preserved by key or clamped
list.selectIndex(0);
list.selectKey("test");
list.refresh();
list.dispose();
```

Markers are width-normalized automatically if custom glyphs have different visible widths. `renderItem` returns label content only (may contain ANSI); the template applies marker, spacing, truncation, and selection/focus styling so width does not change on focus transitions.

### `createFooterGridWidget`

Dedicated full-width tree grid with equal-width cells:

```
Run
├─ ▶ build      typecheck     lint
├─   test       package       deploy
└─   docs       release       clean
```

With `maxRows`, long grids/lists render a minimal-scrolling row window and show hidden row counts in the header/cap:

```
Run  ↑ +2 ↓ +3
├─   typecheck
├─ ▶ test
├─   package
├─   deploy
```

- `items` is a **flat row-major list**: it is rendered left-to-right, then wrapped into rows according to the column count (it is not an array of row arrays). Selection indices, `selectIndex`, and `renderItem(item, index)` all use this flat row-major index; reflow changes the row/column mapping while `key` preserves the selected item.
- Cells are equal width and reflow columns/rows on `width-changed`; selection is preserved by `key`. An explicit `columns` count is capped to what fits the marker slot at the current width.
- Unfocused cells all have blank reserved markers; focused selected cell shows `▶` plus `selectionEmphasis` (default `"bold"`).
- All four arrows move inside the grid and decline at boundaries for host edge fallthrough; when the next row is partially filled, `Down` moves to that row's last available cell. `Space`/`Enter` activate; `Escape` declines to host exit.
- `maxRows` caps visible item rows (excluding the header/cap line). The window scrolls minimally to keep the selected item visible, counts hidden rows above/below in the header/cap, and only the actual final row uses `└─`. Omitted `maxRows` renders all rows. `maxRows` is coerced to a positive integer (fractions floor; values below 1 or non-finite values clamp to 1). Counts and indicators are omitted when everything fits.
- When width is tight, the title is truncated/dropped before the hidden-row indicators; extremely narrow widths truncate the indicator itself.
- Title is always useful. If `title` is omitted, the first line is a full-width cap; windowed cap lines carry hidden counts after the cap dashes:

```
┌────────────
├─ ▶ build
├─   typecheck
└─   test
```

For example, a windowed cap at width 20 with two hidden rows above:

```
┌────────────── ↑ +2
├─   test
└─ ▶ package
```

```ts
import { createFooterGridWidget } from "pi-modular-footer/api";

const grid = createFooterGridWidget(pi, {
  title: "Run",
  items: tasks,
  key: (task) => task.id,
  renderItem: (task) => task.name,
  columns: "auto",          // or a number
  minCellWidth: 12,         // includes the marker slot
  gap: 2,
  markers: { selected: "▶" }, // unselected defaults to a blank reserved slot
  selectionEmphasis: "bold",
  maxRows: 4,               // optional positive-integer window; omitted = all rows
  emptyText: "(none)",
  onSelectionChange: (task, index, ctx) => {},
  onActivate: (task, index, ctx) => {},
});
```

### `createVerticalListWidget`

Single-column tree list using the same template/interface as the grid (`columns: 1` internally, flat row-major `items` effectively become top-to-bottom rows). Its options omit the grid-only `columns`, `gap`, and `minCellWidth`; `maxRows` windowing works the same way. Use it for vertical lists; keep the dedicated wrapper even if its formatting diverges later.

```ts
import { createVerticalListWidget } from "pi-modular-footer/api";

createVerticalListWidget(pi, {
  title: "Run",
  items: ["build", "typecheck", "test", "package"],
  key: (task) => task,
  renderItem: (task) => task,
  onActivate: (task, index, ctx) => ctx.ui.notify(`run ${task}`, "info"),
});
```

Still custom patterns (no dedicated template yet):

1. **Status/readout (non-focusable flow):** text from `ctx`/events via `refresh()`.
2. **Button/toggle (focusable flow):** default whole-widget bold focus; handle activation (`Space`/`Enter`) and update state.
3. **Custom rendering:** use `createFooterWidget` directly when item layout/input differs from the tree/grid conventions.

## 8. Defining custom widgets

### Status widget (non-focusable flow)

```ts
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createFooterWidget } from "pi-modular-footer/api";

export default function (pi: ExtensionAPI) {
  const statusText = "ready";
  createFooterWidget(pi, {
    kind: "flow",
    label: "status",
    content: (ctx) => [ctx.ui.theme.fg("dim", statusText)],
    // focusable defaults to false
  });
}
```

### Toggle button (focusable flow)

```ts
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { matchesKey } from "@earendil-works/pi-tui";
import { createFooterWidget } from "pi-modular-footer/api";

export default function (pi: ExtensionAPI) {
let enabled = false;
const toggle = createFooterWidget(pi, {
  kind: "flow",
  label: "toggle",
  focusable: true,
  content: (ctx, { focused }) => [
    ctx.ui.theme.fg(enabled ? "success" : "muted", `${enabled ? "on" : "off"}`),
  ],
  onInput: (data) => {
    if (!matchesKey(data, "space") && !matchesKey(data, "enter")) return false;
    enabled = !enabled;
    toggle.refresh();
    return true;
  },
});
}
```

Default focus visual bolds the whole toggle when focused.

### Horizontal list (custom, without template)

```ts
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { matchesKey } from "@earendil-works/pi-tui";
import { createFooterWidget, type FooterWidgetHandle } from "pi-modular-footer/api";

export default function (pi: ExtensionAPI) {
let selected = 0;
const items = ["one", "two", "three"];
let list!: FooterWidgetHandle;

list = createFooterWidget(pi, {
  kind: "flow",
  label: "list",
  focusable: true,
  focusVisual: (lines) => lines, // render item-level selection ourselves
  content: (ctx, { focused }) => [
    items
      .map((item, index) =>
        focused && index === selected
          ? ctx.ui.theme.inverse(ctx.ui.theme.fg("accent", item))
          : ctx.ui.theme.fg("muted", item),
      )
      .join("  "),
  ],
  onInput: (data) => {
    if (matchesKey(data, "left")) {
      if (selected === 0) return false; // edge fallthrough to host
      selected--;
      list.refresh();
      return true;
    }
    if (matchesKey(data, "right")) {
      if (selected === items.length - 1) return false;
      selected++;
      list.refresh();
      return true;
    }
    if (matchesKey(data, "space") || matchesKey(data, "enter")) {
      // activate items[selected]
      return true;
    }
    return false;
  },
});
}
```

### Responsive dedicated grid (custom, without template)

```ts
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { matchesKey } from "@earendil-works/pi-tui";
import { createFooterWidget, type FooterWidgetHandle } from "pi-modular-footer/api";

export default function (pi: ExtensionAPI) {
let width: number | undefined;
let selected = 0;
const cells = Array.from({ length: 12 }, (_, i) => `cell ${i + 1}`);
let grid!: FooterWidgetHandle;

const columnsFor = (footerWidth: number) =>
  Math.max(1, Math.min(cells.length, Math.floor((footerWidth + 2) / 14)));

const renderGrid = (ctx: ExtensionContext, focused: boolean): string[] => {
  if (width === undefined) return [];
  const cols = columnsFor(width);
  const gap = "  ";
  const lines: string[] = [];
  for (let start = 0; start < cells.length; start += cols) {
    const row: string[] = [];
    for (let col = 0; col < cols; col++) {
      const index = start + col;
      const cell = cells[index];
      if (!cell) {
        row.push("");
        continue;
      }
      const styled = ctx.ui.theme.bg("selectedBg", ctx.ui.theme.fg("text", cell.padEnd(12)));
      row.push(focused && index === selected ? ctx.ui.theme.inverse(styled) : styled);
    }
    lines.push(row.join(gap));
  }
  return lines;
};

grid = createFooterWidget(pi, {
  kind: "dedicated",
  label: "grid",
  focusable: true,
  focusVisual: (lines) => lines,
  content: (ctx, { focused }) => renderGrid(ctx, focused),
  onWidth: (nextWidth) => {
    width = nextWidth;
    grid.refresh();
  },
  onInput: (data) => {
    if (width === undefined) return false;
    const cols = columnsFor(width);
    const col = selected % cols;
    if (matchesKey(data, "left")) {
      if (col === 0) return false;
      selected--;
      grid.refresh();
      return true;
    }
    if (matchesKey(data, "right")) {
      if (col === cols - 1 || selected === cells.length - 1) return false;
      selected++;
      grid.refresh();
      return true;
    }
    if (matchesKey(data, "up")) {
      if (selected < cols) return false;
      selected -= cols;
      grid.refresh();
      return true;
    }
    if (matchesKey(data, "down")) {
      if (selected + cols >= cells.length) return false;
      selected += cols;
      grid.refresh();
      return true;
    }
    if (matchesKey(data, "space") || matchesKey(data, "enter")) {
      // activate cells[selected]
      return true;
    }
    return false;
  },
});
}
```

`renderGrid` is illustrative: in production compute per-cell visible widths with `visibleWidth`/`truncateToWidth`, handle narrow widths with a one-column fallback, and keep selection stable across reflows (for example by item id).

### Dynamic focusability

Use `setFocusable(false)` for transient empty lists so focus skips them; use `refresh()`/`update()` to change content. A focused widget that becomes non-focusable or whose content has no visible width exits footer focus immediately.

### Lifecycle and dynamic creation

- Call `createFooterWidget` during the extension factory, before the `session_start` event is emitted (not from inside a `session_start` handler or later). The helper wires its own `session_start`/`session_shutdown` listeners when created; creating a widget lazily during an already-running session will not register it until a later session unless you use the manual protocol or a provider helper built for dynamic registration.
- Create all long-lived widgets up front and hide/show them with content/focusability rather than creating/disposing them per event.
- Call `dispose()` when permanently removing a widget (with this base helper, session listeners are removed, so it will not resurrect).

## 9. Manual protocol (advanced)

If you need custom registration timing or non-helper behavior, call `installModularFooter(pi)` during the factory and emit the channels in [protocol.md](protocol.md):

- `register-widget` on `session_start`, `update-widget` when state changes, `unregister-widget` on `session_shutdown`.
- Subscribe to `focus-changed`, `input`, `width-changed` and filter by your unique id.
- On declined `input`, emit `unhandled-input` synchronously with the matching `id` and `token`. Late or mismatched declines are ignored and treated as handled.

Prefer `createFooterWidget` unless you need something the helper deliberately does not expose.

## 10. Testing and diagnostics

- Run the standalone demos (Alt+Down enters focus; arrows navigate; Up at the top returns to the composer; Space/Enter prints; Escape exits):
  - `pi -e examples/status-widget.ts`
  - `pi -e examples/print-buttons.ts`
  - `pi -e examples/flow-list.ts`
  - `pi -e examples/responsive-grid.ts`
  - `pi -e examples/vertical-list.ts`
  - `pi -e examples/windowed-grid.ts`
  - `pi -e examples/windowed-list.ts`
  - `pi -e examples/live-clock.ts`
  - `pi -e ./index.ts -e examples/status-agent.ts -e examples/status-tools.ts -e examples/status-ticker.ts` (default `statuses` row)
- Host diagnostics are delivered through `ctx.ui.notify` (or `console.warn` without UI) with a `[modular-footer]` prefix; collision and invalid-registration warnings are deduplicated per widget/attempt.
- Run this package's checks with `npm run check` (typecheck + tests).
