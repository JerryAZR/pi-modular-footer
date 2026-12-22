# Widget protocol

Runtime communication uses `pi.events` with the channel constants in `src/events.ts`. Payload types are defined in `src/types.ts` and exported from `pi-modular-footer/api`.

Status note: register/update/unregister and `width-changed` are implemented. The focus/input/mouse channels exist as typed constants and payload types but are **reserved/scaffolded** — not wired in the host yet. See [status.md](status.md).

## Provider lifecycle

1. **Register during `session_start`**, not during extension factory execution. The host registers its bus listeners when its own extension loads, so it is listening before any `session_start` handler runs regardless of extension load order.
2. **Update** content whenever the widget's state changes (agent events, selection moves, etc.).
3. **Unregister during `session_shutdown`.** The host also clears its widget registry on shutdown.

The host keeps its bus listeners registered across session transitions. All bus emissions are synchronous fire-and-forget calls.

## Channels

### Provider → host

#### `modular-footer:register-widget`

```ts
{ id: string; kind: "flow" | "dedicated"; label?: string; content?: readonly string[]; focusable?: boolean }
```

- `id` must match `/^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/`. Convention: extension-scoped, e.g. `subagents.list`. Not enforced by the host.
- `kind` selects the layout band (`flow` = packed rows from intrinsic content; `dedicated` = full-width band that receives `width-changed`).
- `label` is optional, for diagnostics only.
- `content` defaults to `[]`. It must be an array of strings; newlines inside a line are normalized to spaces. Invalid content rejects the registration (with a one-time warning per widget).
- `focusable` defaults to `false`; only focusable widgets participate in keyboard focus traversal (planned).
- Registering an existing `id` replaces the previous record ("latest wins") with a warning; subsequent updates for that id address the shared record.
- Invalid payloads are ignored with a one-time warning.

#### `modular-footer:update-widget`

```ts
{ id: string; content?: readonly string[]; focusable?: boolean }
```

- Updates content and/or focusability of an existing widget. `kind` cannot be changed; unregister and re-register instead.
- Unknown `id` is ignored with a warning. Invalid content rejects the whole update (with a warning).
- Widget ids are shared bus-wide; providers are trusted to update only their own widgets.

#### `modular-footer:unregister-widget`

```ts
{ id: string } | string
```

- Removing an unknown id is silently ignored.

### Host → provider

#### `modular-footer:width-changed` (implemented, dedicated widgets only)

```ts
{ id: string; width: number }
```

- Emitted **only for `dedicated` widgets**; flow widgets never receive this event. A dedicated widget is a full-width band, so `width` is the footer width in terminal columns.
- Emitted after a render when the footer width changes, batched out-of-band and deduped per widget. Also emitted once for dedicated widgets registered later.
- Dedicated widgets may use the width to format or re-push content.

#### `modular-footer:focus-changed` (planned)

```ts
{ id: string; focused: boolean }
```

- Tells a widget it gained or lost footer focus so it can re-push focus-styled content. The host does not add focus chrome itself.

#### `modular-footer:input` (planned)

```ts
{ id: string; data: string; token: number }
```

- Raw terminal key data routed to the currently focused widget. The footer consumes all key input while focused; nothing reaches the editor.
- The provider handles the key itself (including its own inner navigation) or declines by emitting `unhandled-input` with the same `id` and `token`, synchronously within this event so the host can run footer-level fallback in the same keypress.

#### `modular-footer:mouse` (planned)

```ts
{ id: string; event: TuiMouseEvent; token: number }
```

- Mouse event forwarded to the widget under the pointer. `event.x`/`event.y` are **local to the widget's rendered box**; the host hit-tests using the latest layout boxes and retargets coordinates.
- Mouse dispatch is only available in the fullscreen renderer; keyboard is the primary input path.

### Provider → host (fallback, planned)

#### `modular-footer:unhandled-input`

```ts
{ id: string; data: string; token: number }
```

- Emitted synchronously by the focused provider to decline an input event; the host then runs footer-level fallback (e.g. focus movement). Must echo the `id` and `token` from the triggering `input` event.

#### `modular-footer:unhandled-mouse`

```ts
{ id: string; event: TuiMouseEvent; token: number }
```

- Same correlation rules as `unhandled-input`, for mouse.

## Provider checklist

- Register on `session_start`, unregister on `session_shutdown`.
- Use extension-scoped ids.
- Own your content styling (including focus/selection appearance) and your interaction state.
- Do not rely on widget ordering or extension load order.
- Flow widgets: push intrinsic content; let the host wrap/reposition. They never receive `width-changed` and must not size content to the window. Dedicated widgets: may format to the footer width from `width-changed`.
- When declining input, synchronously emit `unhandled-input` with the matching `id`/`token`.
- Keep pushed content bounded; oversized lines are truncated by the host.
