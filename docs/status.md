# Status

## Implemented

- Single owner of `ctx.ui.setFooter(...)` with install/bootstrapping (`installModularFooter`) and bus probe/ack claim handshake across distinct `pi.events` wrappers, multiple providers/module copies, and extension reloads; session lifecycle (`start` on `session_start`, cleanup on `session_shutdown`, listeners retained across sessions until retire).
- Widget registry with validation, one-time diagnostics, unique ids (duplicate ids rejected; built-in defaults use UUIDs like helper widgets), keyed collisions with `key`/`override` replacement, render-time per-band ordering (band-scoped built-in slots by key, then keyed by key, then unkeyed by id), update, unregister.
- Layout: flow row packing with ` │ ` separators and whole-widget wrapping, dedicated full-width bands, ANSI-aware measurement, truncation, padding to width, and widget boxes in footer-local coordinates.
- `width-changed` notifications for dedicated widgets only (footer width, batched after render, deduped per widget).
- Keyboard interactivity: footer focus entry via Alt+Down and conservative plain Down (empty composer, no autocomplete) only when a focusable rendered widget exists; modal key consumption; widget-first `input` routing with synchronous `unhandled-input` fallback; directional navigation (Left/Right within row, Up/Down between adjacent rows; declined Up at the topmost row exits footer focus back to the composer); Escape exit after decline; focus exits when the focused widget disappears/becomes non-focusable/empty.
- `focus-changed` emission on entry, move, exit, and disappearance.
- Provider client helper base (`createFooterWidget`) with automatic UUID `id` generation (exposed via `widget.id`), automatic lifecycle/disposal, event filtering, default input rejection, focus/width/input subscriptions (callbacks receive `ctx`), `{ focused }` content state, explicit `update()`/`refresh()` content semantics, `setFocusable()`/`isFocused()`, label-inclusive diagnostics, width-stable focus emphasis (`focusEmphasis`: bold default, inverse; identity `focusVisual` opts out) with `emphasizeLine`/`emphasizeLines` helpers, custom `focusVisual` override, and `onFocus` side-effect notification hook.
- Public API entry (`pi-modular-footer/api`) exporting constants, types, `installModularFooter`, `createFooterWidget`, emphasis helpers, and templates.
- Default keyed widgets registered by the host: flow widgets `cwd`, `git` (`⎇` branch, dirty/conflict, ahead/behind with git color conventions), `model` (model id + thinking level, no provider, colored with Pi's thinking-level palette), `context` (10-cell `━` progress line + percentage + used/cap tokens with green/yellow/red thresholds), and `usage` (cumulative `↑input ↓output RcacheRead CHhit%` from session entries, muted, hidden until non-zero), plus a dedicated `statuses` row collecting extension statuses from `ctx.ui.setStatus()` / `footerData.getExtensionStatuses()` (alphabetical by key, sanitized, ANSI preserved, hidden when empty); all overrideable with `key` + `override: true`.
- Prebuilt templates sharing a selection core: `createFlowListWidget` (horizontal flow list with ▷/▶ marker selection plus default bold emphasis, selection retained across blur, keyed `setItems`, empty/emphasis options); `createFooterGridWidget` (dedicated equal-width tree grid with title or `┌─` cap, blank/▶ marker slots, width reflow, keyed selection, optional `maxRows` vertical window with hidden-row counts, width-capped columns); `createVerticalListWidget` (single-column tree list wrapper sharing the same windowing).
- Tests: layout, directional focus geometry, host focus/input routing, registry key/override, install claims, client helper, flow list/grid/vertical-list templates, default widgets, public API surface, and inactive-event-API tolerance.
- No additional built-in widgets are currently planned; extension-specific diagnostics belong in provider widgets. Demo extensions producing statuses live in `examples/status-agent.ts`, `examples/status-tools.ts`, and `examples/status-ticker.ts`.

## Planned / not wired

- Mouse dispatch: hit-testing against layout boxes, coordinate retargeting, `mouse`/`unhandled-mouse` delivery (fullscreen renderer only). Mouse constants/types are not exported until implemented.
- Fuller plain-Down heuristic (cursor at end of a typed prompt with no future history) — requires public editor history state or host-owned composer; currently only the conservative empty-composer public-state heuristic is implemented.

## Open policy decisions (not architectural)

- Whether/when a provider/owner identity field is added to payloads for stricter isolation.
- Whether a priority or arbitrary-position ordering mechanism beyond key/id sorting is ever introduced (none is promised today).
- How footer height is bounded when many widgets are registered (no height budget/overflow policy is defined yet).
