# Changelog

## [0.1.0]

Initial release.

- Cooperative footer host owning `ctx.ui.setFooter()`, with shared-event-bus claim handshake, flow/dedicated layout, keyboard focus and input routing, width notifications, and keyed widget collisions/overrides.
- Provider client helper `createFooterWidget` with generated UUID ids, lifecycle management, explicit `update()`/`refresh()`, focus emphasis, and `getContext()`.
- Prebuilt `createFlowListWidget`, `createFooterGridWidget`, and `createVerticalListWidget` templates.
- Default flow widgets: `cwd`, `git`, `model`, `context`, and `usage`; dedicated `statuses` row bridging `ctx.ui.setStatus()`.
- Documentation, examples, and tests.
