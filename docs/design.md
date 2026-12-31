# Design

This document records the architecture and the decisions behind it. For the event-level contract see [protocol.md](protocol.md); for current implementation status see [status.md](status.md).

## Ownership model

- Exactly one host owns `ctx.ui.setFooter(...)`. Every other extension is a **provider**: it registers widgets and pushes content over the shared `pi.events` bus.
- The model is **cooperative**. Providers are trusted not to target each other's widgets. There is no capability enforcement or ownership token today. `createFooterWidget` generates UUID ids, built-in defaults also use generated UUIDs, and manual-protocol registrations use extension-scoped ids by convention.
- Widget `id` collisions are always rejected (ids are opaque unique routing handles); semantic `key` collisions are rejected unless the registration sets `override: true` (see [Widget keys, overrides, and built-ins](#widget-keys-overrides-and-built-ins)). There is no implicit "latest wins".
- A sender/owner identity can be carried in payloads if cross-extension isolation is ever needed. That is a protocol extension, not a structural change to the model.
- The bus is the only integration seam: providers never touch the host's layout, cache, or footer component directly, and the host never imports provider code.

## Distribution and bootstrap

The package is both a standalone extension and a library dependency:

- Providers depend on `pi-modular-footer` and call `installModularFooter(pi)` (or `createFooterWidget(pi, ...)`, which calls it) during their extension factory. Users install only the provider; dependency resolution brings this package. The standalone `index.ts` calls the same function, so installing this package directly also works.
- `installModularFooter` claims ownership with a synchronous probe/ack handshake over the shared event bus. Pi gives each extension a distinct `pi.events` wrapper object over one underlying bus, so wrapper identity cannot key ownership; the handshake scopes the claim to the actual bus.
- Claim lifecycle: `pending` (created in a factory) → `active` (`session_start`) → `stopped` (`session_shutdown`). Additional installs while `pending`/`active` are no-ops (existing host acks the probe). A stopped claim that is probed retires itself — unsubscribing bus and session listeners — without acking, so the next extension generation can claim the bus. Normal session switches do not re-run factories, so the same stopped host resumes on the next `session_start`.
- The host's lifecycle handlers belong to the extension whose factory called `installModularFooter` first. On reload all extension factories rerun, re-electing a host from whichever provider calls install first.
- Pi does not auto-load dependency packages' extensions, and managed installs do not guarantee a shared dependency module instance, so the runtime claim is required; relying on dependency `node_modules` manifest paths is not supported.

## Layers

| Module | Responsibility |
| --- | --- |
| `index.ts` | Standalone extension entry: calls `installModularFooter(pi)`. |
| `src/install.ts` | Bootstrap and single-owner claim handshake over the shared event bus. |
| `src/host.ts` | Stateful owner: widget registry/cache, lifecycle, width notifications, render callback, and delegation to internal controllers. |
| `src/default-controller.ts` | Internal runtime for host defaults: data-source gathering, usage totals cache, git status refresh, and default-widget lifecycle event wiring. Defaults remain ordinary registry entries, not a public extension seam. |
| `src/focus-controller.ts` | Internal footer keyboard focus/input state: focused widget, widget-first input routing, fallback navigation/Escape, Up-at-top composer return, focus validity, and layout-box retention. |
| `src/layout.ts` | Pure layout: flow packing, dedicated bands, ANSI-aware measurement/truncation/padding, widget boxes. Uses TUI text utilities only (no TUI components or event bus). |
| `src/focus.ts` | Pure directional navigation over `FooterWidgetBox[]`: row grouping, left/right within a row, up/down between adjacent rows. |
| `src/composer.ts` | Focused-composer detection and entry-key heuristics using public editor state. |
| `src/client.ts` | Provider client helper: lifecycle, event filtering, default input decline, widget subscriptions, and active session context access. |
| `src/defaults.ts` | Default footer widget definitions, formatting, usage totals, extension status sanitization/formatting, Pi thinking-level color mapping, and git status parsing/reading. |
| `src/emphasis.ts` | Width-stable ANSI bold/inverse line emphasis helpers. |
| `src/templates/selection.ts` | Shared selection/keyed-list state and handle behavior for prebuilt list/grid templates. |
| `src/templates/chrome.ts` | Shared marker width normalization/padding for templates. |
| `src/templates/*.ts` | Prebuilt flow-list, tree-grid, and vertical-list templates. |
| `src/util.ts` | Shared internal payload/text normalization helpers. |
| `src/events.ts` | Channel name constants. |
| `src/types.ts` | Payload and widget type contract. |
| `src/api.ts` | Public provider entry point re-exporting constants, types, `installModularFooter`, `createFooterWidget`, emphasis helpers, and templates (`pi-modular-footer/api`). |

The split keeps layout, focus geometry, and input routing testable without TUI or bus fakes, and keeps the provider contract (events + types + client helper) separate from host internals.

## Content model: providers push pre-rendered lines

- Widget content is an array of terminal lines. Providers style their own content (typically with `ctx.ui.theme`); the host never parses or re-styles it.
- The host measures lines with `visibleWidth` and truncates with `truncateToWidth`, so ANSI styling is preserved without affecting layout geometry. Every emitted footer line is padded to the full footer width.
- Newlines inside a pushed line are normalized to spaces; content is line-array only.
- **Providers own interaction state and appearance**, including selection highlights, focus styling, and toggles. The host does not impose focus chrome. When focus changes, the host emits `focus-changed` and the provider re-pushes content if its appearance depends on focus.
- Consequence: the host remains generic — any extension can render arbitrary text UI — at the cost of not being able to restyle widget content itself.
- **Focus styling must be width-stable** (zero-width ANSI style changes or fixed-width marker swaps; no visible-width or line-count changes on focus). Layout boxes are derived from content, so width-changing focus styling reflows rows and moves navigation targets mid-focus.
- **Default focus visual in the client helper:** bold (SGR 1/22) on the focused widget's lines, with `focusEmphasis` allowing `"bold"` (default) or `"inverse"`. Bold is zero-width, preserves original colors, and is ANSI-reset aware (re-applied after embedded SGR resets); `emphasizeLine`/`emphasizeLines` expose the same formatting helper. Providers can override via `focusVisual` (for example `theme.inverse` or custom styling; when present it ignores `focusEmphasis`), or receive `{ focused }` in the `content` callback and render their own focus styling (passing an identity `focusVisual` to opt out of the default). The host itself draws no focus chrome.

## Layout model

- Two widget kinds, fixed by the public contract:
  - `flow`: packed left-to-right into host-maintained rows. A flow widget's intrinsic width is the max visible width of its lines, clamped to the footer width. Multi-line flow widgets are placed as blocks; shorter widgets in the same row are padded to the row's height.
  - `dedicated`: rendered after the flow area, one full-width band per widget, any number of lines.
- **Overflow is the host's job.** A flow widget that does not fit in the remaining row space moves as a whole to the next flow line. Lines are never wrapped inside a flow item; oversized lines are truncated to the footer width.
- A dim ` │ ` separator is inserted between widgets on the same flow row. The separator is supplied by the host and is already styled.
- Widgets do not declare widths or heights; both are derived from pushed content. There is no reserved space, even for focusable widgets.
- Layout produces `FooterWidgetBox` entries (`id`, `kind`, `x`, `y`, `width`, `height`) in **footer-local coordinates**. The host retains the latest boxes internally (via `FooterHost.getWidgetBoxes()`) and uses them for keyboard focus navigation (and, in a future slice, mouse hit-testing); box types are not part of the provider API.
- **Layout order is computed per band at render time.** Within each band (the flow area, then dedicated bands), built-in default slots declared for that band's kind lead in `DEFAULT_WIDGETS` order (`cwd`, `git`, `model`, `context`, `usage` in flow; `statuses` in dedicated), matched by `key`; then remaining widgets with a `key` sort by `key`; then unkeyed widgets sort by `id` (code-unit order, locale-independent). Order therefore does not depend on registration timing or extension load order, and unregistering/re-registering a widget keeps its position. Providers should namespace keys (`<extension>.<widget>`) to group and order their widgets; relative order between widgets without coordinated keys is not a contract. A key override keeps the replaced slot when its `kind` matches the definition; a kind change moves the widget into the other band's keyed ordering.
- **Dedicated widgets are rows of one** for directional navigation.
- Template windowing (`maxRows` on grid/vertical-list templates) is provider-local: the widget renders fewer lines and keeps its selection visible, so the host applies no clipping or height budget. A host-level footer height budget remains an open policy decision.

## Widget keys, overrides, and built-ins

- Registration accepts an optional semantic `key` in addition to the widget `id` (e.g. `"model"`, `"cwd"`, `"git"`, `"context"`, `"usage"`, `"statuses"`).
- A registration is rejected if its `id` is already registered. Ids are unique routing handles; `override` never applies to them.
- A registration conflicts if an existing widget has the same `key`. Without `override: true`, it is rejected with a one-time diagnostic naming the existing widget.
- With `override: true`, key-conflicting widgets are replaced; the replacement keeps its own id and renders in the slot its key claims within its `kind`'s band (the key is the sort value; changing `kind` moves it to keyed ordering in the other band).
- Default widgets are ordinary keyed registry entries registered by the host during host startup; there is no separate precedence system. An extension taking over a reserved key declares `override: true` with its own id; without it the registration is rejected as a conflict. Defaults yield to a widget whose key was already claimed before default registration.
- Implemented default keys (`src/defaults.ts`):
  - `cwd`: home-shortened cwd, `muted`.
  - `git`: `⎇` branch glyph prefix plus branch name and dirty (`*`), conflict (`!`), and ahead/behind (`↑n`/`↓n`) markers from `footerData.getGitBranch()` and asynchronous `git status --porcelain=v2 --branch`; clean `success`, dirty/detached `warning`, conflict `error`, unknown `muted`. Refreshed on branch changes and tool/turn/agent/bash events.
  - `model`: model id plus thinking level (`<id> • <level>`, or `thinking off`; model id alone for non-reasoning models), colored with Pi's `thinkingOff`…`thinkingMax` palette; provider prefix is omitted.
  - `context`: `context:` label, a 10-cell `━` progress line where the filled portion uses a contrast-boosted version of the threshold color (more saturated/brighter on dark themes, darker on light themes) plus bold and the unfilled remainder is `dim`, rounded percentage, and compact used/cap tokens (`250K/1M`) from `ctx.getContextUsage()` (falling back to `ctx.model.contextWindow`); green `success` below 50%, yellow `warning` from 50% through 75%, red `error` above 75%; unknown usage shows a dim unfilled line and `?/cap`; hidden without a context window. Refreshed on message/tool/turn/agent/compaction/tree events and every render sync.
  - `usage`: compact cumulative session totals from `ctx.sessionManager.getEntries()`: `↑input`, `↓output`, `RcacheRead`, and latest assistant prompt cache hit rate `CH99.5%`; sums usage entries, assistant/tool-result message usage, and compaction/branch-summary usage, omitting zero-valued display parts and hiding until any part is non-zero. The host caches totals by session manager + session ID + leaf ID so repeated renders do not rescan entries until the append-only session moves its leaf. `muted`.
  - `statuses`: dedicated full-width row after flow, populated from `footerData.getExtensionStatuses()` (written by `ctx.ui.setStatus()`); keys sorted alphabetically, status text sanitized like Pi (CR/LF/TAB collapse to spaces and repeated spaces collapse), ANSI styling preserved, non-empty entries joined with spaces, hidden when empty. Refreshed during every render sync because `setStatus()` triggers `requestRender()`, so no additional lifecycle event is needed.
- Default widgets lead their respective bands in order `cwd`, `git`, `model`, `context`, `usage` (flow), then `statuses` (dedicated), independent of when they were registered. Provider widgets follow within their band: keyed widgets sorted by `key`, then unkeyed widgets sorted by `id`; providers sharing a key namespace render grouped and ordered by key name.
- No additional default widgets are currently planned. Defaults are internal host registrations, not a public plugin point; extension-specific state (subagents, tasks, diagnostics, etc.) belongs in widgets registered by the owning extension, or in `ctx.ui.setStatus()` text collected by the `statuses` row.

## Width notifications

- `width-changed` is emitted **only for `dedicated` widgets** and carries the footer width. Dedicated widgets are full-width bands, so the footer width is the only geometry they have; they are the sole widget kind coupled to window size.
- Flow widgets never receive `width-changed`. A flow widget's box width is derived from its intrinsic content (max visible line width, clamped to the footer width) plus host packing; it is not a share of the terminal width. Overflow is handled by the host moving the widget to the next flow line, not by the widget reflowing. There is no valid width-change trigger for a flow widget, and flow providers must treat their content as non-responsive to window size.
- Trigger: a render at a new footer width. Notifications are batched after the render (out-of-band, deduped per widget) so a provider reacting to a width change does not re-enter the render pass that triggered it. A newly (re-)registered dedicated widget is notified once a width is known.
- The payload is `{ id, width }`. Kind is omitted because only dedicated widgets can receive it.

## Interactivity model

- **Footer focus is host-managed and modal for keyboard input.** The host intercepts terminal input through `ctx.ui.onTerminalInput` and never moves TUI keyboard focus away from the editor. While footer focus is active, all key input is consumed by the footer; nothing reaches the editor. Leaving footer focus simply stops consuming keys. Key-release events (Kitty keyboard protocol) are ignored by the host; key-repeat events act as presses.
- **Entry keys while the composer is focused** (only if at least one focusable rendered widget exists):
  - `Alt+Down` always.
  - Plain `Down` as a conservative public-state heuristic: the composer is empty and no autocomplete menu is open. A fuller "cursor at last character with no future history" heuristic is deferred because future-history state is not publicly exposed by the editor; owning the composer (via `ctx.ui.setEditorComponent`) or an upstream public editor API would make it exact, but taking over the composer is another exclusive resource, so it is not done.
  - `Ctrl+Down` is not bound to enter the footer (it conflicts with fullscreen next-prompt navigation).
  - Entry selects the first focusable rendered widget in layout order.
- **Key routing:** the focused widget has first refusal. The host emits `input` with `{ id, data, token }`; the widget either handles the key or declines by emitting `unhandled-input` with the same `id` and `token`, synchronously within the `input` event. A missing, late, or mismatched reply is ignored and the key is treated as handled. Provider client helpers default to declining every key, so providers whitelist the keys they handle.
- **Host fallback after decline:**
  - `Left`/`Right`: previous/next focusable widget in the same row (flow rows; dedicated bands are rows of one).
  - `Up`/`Down`: nearest focusable widget in the adjacent row. Within a target row, choose the box with greatest horizontal overlap, then nearest center, then left-most (deterministic). Declined `Up` in the topmost focusable row has no row above and exits footer focus back to the composer (the key is consumed and not forwarded to the editor). Declined `Down` in the bottom row stays a consumed no-op.
  - `Escape`: exit footer focus.
  - `Tab` and any other declined key: consumed no-op (Tab is not a host traversal key).
- When the focused widget unregisters, becomes non-focusable, or its content becomes empty, footer focus exits.
- `focus-changed` informs providers when a widget gains or loses focus so they can re-push focus-styled content. `focusable` widgets in layout order are navigation candidates; non-focusable widgets (including all defaults) are skipped.
- Providers execute their own actions on handled keys (e.g. opening a transcript, toggling a control, printing a demo label). The host has no notion of widget semantics.
- **Mouse** (planned, not wired): hit-testing against layout boxes, coordinate retargeting to widget-local coordinates, and `mouse`/`unhandled-mouse` delivery. Mouse dispatch is only available in the fullscreen renderer, so keyboard navigation is primary and mouse is optional.

## Non-goals and boundaries

- No adversarial isolation between providers; cooperation is assumed (helper widgets use generated UUIDs, while manual-protocol ids are conventionally extension-scoped).
- No priority or arbitrary-position API beyond key/id sorting; widgets without coordinated keys have no cross-extension order guarantee.
- No declared widget dimensions or reserved space.
- No host-enforced focus/selection chrome; providers render it.
- Not a general TUI framework: providers render lines and own their interactions; the host only composes and routes.
- Mouse support is fullscreen-only (platform limit), not a guaranteed input path.
