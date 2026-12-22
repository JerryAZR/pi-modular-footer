# Status

## Implemented

- Single owner of `ctx.ui.setFooter(...)` with session lifecycle (`start` on `session_start`, cleanup on `session_shutdown`, listeners registered at extension load and kept alive across sessions).
- Widget registry with validation, one-time diagnostics, duplicate/replacement handling: register, update, unregister.
- Layout: flow row packing with ` │ ` separators and whole-widget wrapping, dedicated full-width bands, ANSI-aware measurement, truncation, padding to width, and widget boxes in footer-local coordinates.
- `width-changed` notifications for dedicated widgets only (footer width, batched after render, deduped per widget).
- Public API entry (`pi-modular-footer/api`) exporting channel constants and payload types.
- Event constants and payload types for focus/input/mouse/unhandled routing.
- `getWidgetBoxes()` scaffold on the host for hit-testing.
- Tests: pure layout tests and host tests using fake events/TUI.

## Scaffolded, not wired

- `focus-changed` emission and focus traversal among `focusable` widgets.
- Footer focus entry/exit and global key capture while the footer is focused.
- `input` routing, footer-level fallback, and synchronous `unhandled-input` correlation.
- Mouse dispatch: hit-testing against layout boxes, coordinate retargeting, `mouse`/`unhandled-mouse` delivery (fullscreen renderer only).

## Open policy decisions (not architectural)

- Which keybinding(s) enter and leave footer focus, and how they are surfaced to users.
- Whether/when a provider/owner identity field is added to payloads for stricter isolation.
- Whether any cross-provider ordering or priority mechanism is ever introduced (none is promised today).
- How footer height is bounded when many widgets are registered (no height budget/overflow policy is defined yet).
