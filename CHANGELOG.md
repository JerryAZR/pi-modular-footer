# Changelog

## [0.4.0]

- Widget layout order is now computed per band (flow rows, then dedicated bands) at render time: band-scoped built-in default slots lead in canonical order (matched by key), then keyed widgets sort by key, then unkeyed widgets sort by id (code-unit order). Order no longer depends on registration timing or extension load order, and unregistering/re-registering a widget keeps its position; providers should namespace keys (`<extension>.<widget>`).
- Widget ids are strictly unique routing handles: duplicate ids are always rejected (never `override`-able), `override: true` applies only to `key` conflicts, and built-in default widgets use generated UUID ids instead of fixed `modular-footer.*` ids. A key override keeps its own id and renders in the slot its key claims within its `kind`'s band.
- Refreshed registry/ordering docs, JSDoc, and coverage (band-scoped default slots, key takeover vs id rejection, duplicate-id rejection, key-claim default yield, locale-independent ordering).

## [0.3.0]

- Declined `Up` in the topmost focusable footer row now exits footer focus back to the composer; the key is consumed and not forwarded to the editor. `Down` in the bottom row remains a consumed no-op.
- Narrowed `createFooterWidget`'s `focusEmphasis` option to `"bold" | "inverse"` (default `"bold"`). Opting out of default focus theming now requires an explicit identity `focusVisual`; when `focusVisual` is provided, `focusEmphasis` is ignored.

## [0.2.0]

- Added optional `maxRows` row-window scrolling to `createFooterGridWidget` and `createVerticalListWidget`: minimal-scroll window keeping selection visible across navigation, reflow, and `setItems`, with hidden-row counts (`↑ +N` / `↓ +M`) in the title or cap line and truthful `└─` guides.
- Documented `maxRows` coercion and narrow-width header behavior; added windowed grid/list demos and coverage for upward scrolling, invalid limits, explicit columns, narrow widths, and empty states.

## [0.1.0]

Initial release.

- Cooperative footer host owning `ctx.ui.setFooter()`, with shared-event-bus claim handshake, flow/dedicated layout, keyboard focus and input routing, width notifications, and keyed widget collisions/overrides.
- Provider client helper `createFooterWidget` with generated UUID ids, lifecycle management, explicit `update()`/`refresh()`, focus emphasis, and `getContext()`.
- Prebuilt `createFlowListWidget`, `createFooterGridWidget`, and `createVerticalListWidget` templates.
- Default flow widgets: `cwd`, `git`, `model`, `context`, and `usage`; dedicated `statuses` row bridging `ctx.ui.setStatus()`.
- Documentation, examples, and tests.
