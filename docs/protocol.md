# Widget protocol

Runtime communication uses `pi.events` with the channel constants in `src/events.ts`. Payload types are defined in `src/types.ts` and exported from `pi-modular-footer/api`.

Status note: register/update/unregister, `width-changed`, `focus-changed`, `input`, and `unhandled-input` are implemented. Mouse channels are planned but not wired or exported yet. See [status.md](status.md).

## Provider entry points

- **Recommended:** `createFooterWidget(pi, options)` from `pi-modular-footer/api`. It installs the host if needed, registers on `session_start`, unregisters on `session_shutdown`, filters host events for the widget id, and rejects unhandled keys by default.
- **Manual:** call `installModularFooter(pi)` in the extension factory, then emit `register-widget` on `session_start`, `update-widget` as state changes, and `unregister-widget` on `session_shutdown`.

`installModularFooter` is idempotent per shared `pi.events` bus and handles multiple provider/module copies and extension reloads.

## Provider lifecycle

1. Call `installModularFooter(pi)` (or `createFooterWidget`) during extension factory execution. The host registers its bus listeners at load, so it is listening before any `session_start` handler runs regardless of extension load order.
2. **Register during `session_start`** with content available for that session.
3. **Update** content whenever the widget's state changes (agent events, selection moves, etc.).
4. **Unregister during `session_shutdown`.** The host also clears its widget registry on shutdown.

The host keeps its bus listeners registered across session transitions. All bus emissions are synchronous fire-and-forget calls.

## Channels

### Provider → host

#### `modular-footer:register-widget`

```ts
{
  id: string;
  kind: "flow" | "dedicated";
  label?: string;
  key?: string;
  override?: boolean;
  content?: readonly string[];
  focusable?: boolean;
}
```

- `id` must match `/^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/`. Convention for manual registrations: extension-scoped, e.g. `subagents.list` (helper widgets and built-in defaults use generated UUIDs). Not enforced beyond the pattern.
- `kind` selects the layout band (`flow` = packed rows from intrinsic content; `dedicated` = full-width band that receives `width-changed`).
- `label` is optional; the host includes it in diagnostics alongside the id. It does not affect identity, dedupe, layout, or routing.
- `key` is an optional semantic slot (e.g. `"model"`, `"cwd"`) and also the primary layout sort key. Must be a non-empty string if present. Namespace provider keys (e.g. `"<extension>.<widget>"`) so an extension's widgets group and order together.
- `id` is an opaque unique routing handle: a duplicate id is always rejected; `override` never applies to ids.
- A `key` conflict without `override: true` is rejected with a one-time warning naming the existing widget.
- With `override: true`, key-conflicting widgets are replaced; the replacement keeps its own id and renders in the slot its key claims within its `kind`'s band (the key is the sort value; changing `kind` moves it to keyed ordering in the other band).
- Layout order is per band (flow area, then dedicated bands) and computed at render time: built-in default slots declared for that band's kind lead in fixed order (matched by `key`), then keyed widgets sorted by `key`, then unkeyed widgets sorted by `id` (code-unit order).
- `content` defaults to `[]`. It must be an array of strings; newlines inside a line are normalized to spaces. Invalid content rejects the registration (with a one-time warning per widget).
- `focusable` defaults to `false`; only focusable widgets with rendered content participate in keyboard focus navigation.
- Invalid payloads are ignored with a one-time warning.

#### `modular-footer:update-widget`

```ts
{ id: string; content?: readonly string[]; focusable?: boolean }
```

- Updates content and/or focusability of an existing widget. `kind`, `key`, and ownership cannot be changed; unregister and re-register instead.
- Unknown `id` is ignored with a warning. Invalid content rejects the whole update (with a warning).
- If the focused widget becomes non-focusable or its content becomes empty, footer focus exits.
- Widget ids are shared bus-wide; providers are trusted to update only their own widgets.

#### `modular-footer:unregister-widget`

```ts
{ id: string } | string
```

- Removing an unknown id is silently ignored. Removing the focused widget exits footer focus.

#### `modular-footer:unhandled-input` (implemented)

```ts
{ id: string; data: string; token: number }
```

- Emitted synchronously by the focused widget to decline an `input` event. Must echo the `id` and `token` from the triggering `input` event.
- Late, wrong-token, or wrong-id replies are ignored (the key is treated as handled). Provider client helpers reject all keys by default, so providers whitelist handled keys.

### Host → provider

#### `modular-footer:width-changed` (implemented, dedicated widgets only)

```ts
{ id: string; width: number }
```

- Emitted **only for `dedicated` widgets**; flow widgets never receive this event. A dedicated widget is a full-width band, so `width` is the footer width in terminal columns.
- Emitted after a render when the footer width changes, batched out-of-band and deduped per widget. Also emitted once for dedicated widgets registered later.
- Dedicated widgets may use the width to format or re-push content.

#### `modular-footer:focus-changed` (implemented)

```ts
{ id: string; focused: boolean }
```

- Tells a widget it gained or lost footer focus so it can re-push focus-styled content. A widget loses focus on move, Up-at-top exit, Escape, shutdown, disposal, or when it disappears/becomes non-focusable/empty. The host does not add focus chrome itself.

#### `modular-footer:input` (implemented)

```ts
{ id: string; data: string; token: number }
```

- Raw terminal key data routed to the currently focused widget while footer focus is active. The footer consumes all key input while focused; nothing reaches the editor. If TUI focus moves away from the composer (for example, a widget opens an overlay/dialog), footer focus exits and input is no longer consumed.
- The provider handles the key itself (including its own inner navigation) or declines by emitting `unhandled-input` with the same `id` and `token`, synchronously within this event.
- After a decline, host fallback handles: Left/Right (same row; flow rows, dedicated bands are rows of one), Up/Down (adjacent row; horizontal overlap then nearest center), Up when no row above exists (exit footer focus back to the composer; the key is consumed and not forwarded to the editor), Escape (exit footer focus); Tab, Down at the bottom row, and other declined keys are consumed no-ops.
- Entry into footer focus (composer must be focused, at least one focusable rendered widget must exist): Alt+Down always; plain Down only when the composer is empty and no autocomplete menu is open. Entry selects the first focusable widget in layout order.

#### `modular-footer:mouse` (planned)

```ts
{ id: string; event: TuiMouseEvent; token: number }
```

- Mouse event forwarded to the widget under the pointer. `event.x`/`event.y` are **local to the widget's rendered box**; the host hit-tests using the latest layout boxes and retargets coordinates.
- Mouse dispatch is only available in the fullscreen renderer; keyboard is the primary input path.

### Provider → host (fallback, planned)

#### `modular-footer:unhandled-mouse`

```ts
{ id: string; event: TuiMouseEvent; token: number }
```

- Same correlation rules as `unhandled-input`, for mouse.

## Provider client helper

```ts
const widget = createFooterWidget(pi, {
  kind: "flow",
  label: "Model",
  content: (ctx, state) => [
    `${ctx.ui.theme.fg("dim", "model:")} ${ctx.ui.theme.fg("accent", ctx.model?.id ?? "none")}`,
  ],
  // Optional: focusEmphasis defaults to "bold" (zero-width, keeps original colors);
  // also supports "inverse". focusVisual, if given, overrides it.
  // focusEmphasis: "bold",
  // focusVisual: (lines) => lines, // identity opts out of default styling
  onInput: (data, ctx) => {
    if (!matchesKey(data, "space")) return false; // reject -> host handles navigation
    // ...whitelisted key action...
    return true;
  },
  onFocus: (focused, ctx) => { /* optional notification */ },
  onWidth: (width, ctx) => { /* dedicated widgets only */ },
});
widget.update(["new content"]); // explicit content override
widget.refresh();                 // re-evaluate content source
widget.setFocusable(true);        // update focusability
widget.getContext();              // active session ctx, or undefined outside a session
```

- Calls `installModularFooter(pi)` and generates a unique UUID `id` internally (exposed as `widget.id`); providers do not pass an id.
- Handles `session_start` registration (resolving function content once with `ctx` and `{ focused }`), `session_shutdown` unregistration, and event filtering by `id`. `dispose()` unregisters and removes the helper's lifecycle listeners.
- Focus changes re-evaluate the configured content source and push an update automatically when no explicit `update()` override is active. By default focus applies SGR bold to the focused widget's lines (width-stable, preserves colors; re-applied after embedded ANSI resets). Choose `focusEmphasis: "bold" | "inverse"` for the built-in choices (`inverse` uses SGR 7/27), or provide `focusVisual`, a pure render transform `(lines, { focused, ctx }) => lines` applied on every push, which takes precedence and ignores `focusEmphasis`. Providers can also render their own focus styling based on `state.focused` (using an identity `focusVisual: (lines) => lines` to opt out of automatic styling). `emphasizeLine` / `emphasizeLines` from `pi-modular-footer/api` provide ANSI-reset-aware bold/inverse formatting for custom rendering. Focus styling must not change visible width or line count.
- `onFocus(focused, ctx)` is an optional side-effect notification called after the automatic focus update; it is not needed for styling. `update(lines)` installs an explicit base content override; focus changes still apply `focusVisual` to those lines. The override persists across session transitions until `refresh()` clears it and re-evaluates the configured `content` source with the current focus state. Calling `update()` before `session_start` holds the content for registration.
- `onInput` defaults to rejecting all keys; return `true` to handle, `false`/`undefined` to emit `unhandled-input` synchronously. `onInput`, `onFocus`, and `onWidth` receive `ctx` as their second argument.
- `setFocusable(boolean)` changes whether focus may land on the widget; `isFocused()` reports current footer focus; `getContext()` returns the active session context (or `undefined` outside a session / after dispose).
- `FooterWidgetContentSource`, `FooterWidgetFocusState`, `FooterWidgetFocusVisual`, and `Emphasis` are exported from `pi-modular-footer/api` alongside the helper options/handle types and `emphasizeLine`/`emphasizeLines` helpers.

## Provider checklist

- Call `installModularFooter(pi)` or use `createFooterWidget` in the factory; register during `session_start` (manual path), unregister on `session_shutdown`.
- `createFooterWidget` generates UUID ids; manual-protocol providers use extension-scoped ids. Declare `key`/`override: true` to replace a known keyed widget, including host defaults (`cwd`, `git`, `context`, `model`, `usage`, `statuses`).
- Own your content styling (including focus/selection appearance) and your interaction state.
- Namespace provider keys (`<extension>.<widget>`) to group and order an extension's widgets within a band; relative order between providers without coordinated keys is not a contract.
- Flow widgets: push intrinsic content; let the host wrap/reposition. They never receive `width-changed`. Dedicated widgets: may format to the footer width from `width-changed`.
- Whitelist handled keys in input handlers; when declining, synchronously emit `unhandled-input` with the matching `id`/`token`.
- Keep pushed content bounded; oversized lines are truncated by the host.
