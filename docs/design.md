# Design

This document records the architecture and the decisions behind it. For the event-level contract see [protocol.md](protocol.md); for current implementation status see [status.md](status.md).

## Ownership model

- Exactly one extension — the host — owns `ctx.ui.setFooter(...)`. Every other extension is a **provider**: it registers widgets and pushes content over the shared `pi.events` bus.
- The model is **cooperative**. Providers are trusted not to target each other's widgets. There is no capability enforcement or ownership token today; ids are extension-scoped by convention (`<extension>.<name>`).
  - Duplicate ids are resolved "latest wins": a second registration for an existing id replaces the record, and subsequent updates for that id address the same shared record.
  - A sender/owner identity can be carried in payloads if cross-extension isolation is ever needed. That is a protocol extension, not a structural change to the model.
- The bus is the only integration seam: providers never touch the host's layout, cache, or footer component directly, and the host never imports provider code.

## Layers

| Module | Responsibility |
| --- | --- |
| `index.ts` | Extension entry: creates the host, registers bus listeners at load, starts the footer on `session_start`, tears down on `session_shutdown`. |
| `src/host.ts` | Stateful owner: widget registry, content cache, lifecycle, width-notification scheduling, render callback, last-render boxes. |
| `src/layout.ts` | Pure layout: flow packing, dedicated bands, ANSI-aware measurement/truncation/padding, widget boxes. No TUI or event-bus dependencies. |
| `src/events.ts` | Channel name constants. |
| `src/types.ts` | Payload and widget type contract. |
| `src/api.ts` | Public entry point re-exporting constants and types (`pi-modular-footer/api`). |

The split keeps layout testable without TUI or bus fakes, and keeps the provider contract (events + types) separate from host internals so interactivity can grow inside the host without changing how providers register.

## Content model: providers push pre-rendered lines

- Widget content is an array of terminal lines. Providers style their own content (typically with `ctx.ui.theme`); the host never parses or re-styles it.
- The host measures lines with `visibleWidth` and truncates with `truncateToWidth`, so ANSI styling is preserved without affecting layout geometry. Every emitted footer line is padded to the full footer width.
- Newlines inside a pushed line are normalized to spaces; content is line-array only.
- **Providers own interaction state and appearance**, including selection highlights, focus styling, and toggles. The host does not impose focus chrome. When focus changes, the host emits `focus-changed` and the provider re-pushes content if its appearance depends on focus. Adding focus/selection styling is therefore just another content update.
- Consequence: the host remains generic — any extension can render arbitrary text UI — at the cost of not being able to restyle widget content itself. If host-enforced chrome is ever wanted, it would be a new rendering contract, not a tweak to layout.

## Layout model

- Two widget kinds, fixed by the public contract:
  - `flow`: packed left-to-right into host-maintained rows. A flow widget's intrinsic width is the max visible width of its lines, clamped to the footer width. Multi-line flow widgets are placed as blocks; shorter widgets in the same row are padded to the row's height.
  - `dedicated`: rendered after the flow area, one full-width band per widget, any number of lines.
- **Overflow is the host's job.** A flow widget that does not fit in the remaining row space moves as a whole to the next flow line. Lines are never wrapped inside a flow item; oversized lines are truncated to the footer width.
- A dim ` │ ` separator is inserted between widgets on the same flow row. The separator is supplied by the host and is already styled.
- Widgets do not declare widths or heights; both are derived from pushed content. There is no reserved space, even for focusable widgets.
- Layout produces `FooterWidgetBox` entries (`id`, `kind`, `x`, `y`, `width`, `height`) in **footer-local coordinates**, matching the coordinate space of TUI mouse events. The host retains the latest boxes (`getWidgetBoxes()`) as the basis for hit-testing.
- **Ordering is not a contract.** Widgets are stored and rendered in registration order, but pi may load extensions in any order, providers may register at any time during startup, and no priority or load-order guarantee is provided. Providers must not depend on relative placement. If deterministic cross-provider ordering is ever required, it would be introduced explicitly (e.g. a priority field plus a tiebreak), not inferred from load order.

## Width notifications

- `width-changed` is emitted **only for `dedicated` widgets** and carries the footer width. Dedicated widgets are full-width bands, so the footer width is the only geometry they have; they are the sole widget kind coupled to window size. The subagents list falls in this category.
- Flow widgets never receive `width-changed`. A flow widget's box width is derived from its intrinsic content (max visible line width, clamped to the footer width) plus host packing; it is not a share of the terminal width. Overflow is handled by the host moving the widget to the next flow line, not by the widget reflowing. There is therefore no valid width-change trigger for a flow widget, and flow providers must treat their content as non-responsive to window size.
- Trigger: a render at a new footer width. Notifications are batched after the render (out-of-band, deduped per widget) so a provider reacting to a width change does not re-enter the render pass that triggered it. A newly (re-)registered dedicated widget is notified once a width is known.
- The payload is `{ id, width }`. Kind is omitted because only dedicated widgets can receive it.

## Interactivity model (planned; protocol types reserved)

- **Footer focus is host-managed and modal for keyboard input.** While focus is somewhere in the footer, all key input is consumed by the footer; nothing is forwarded to the editor. Leaving the footer restores normal editor input. The keybinding/policy used to enter and leave the footer is host configuration, not an architectural concern.
- **Host routes raw input to the focused widget** over the bus (`input` with a correlation `token`). Providers parse the key data themselves (e.g. with pi-tui key matching) and implement their own inner navigation. For a subagents list, the provider owns the selected index and handles up/down; the host does not know about list items.
- **Host-vs-widget split for keys:** the focused widget has first refusal. If it does not handle a key, it emits `unhandled-input` (same `id` and `token`) and the host runs footer-level fallback (e.g. moving focus between widgets). The reply must be emitted synchronously within the `input` event so the fallback happens in the same keypress. Input consumed by the footer never leaks to the editor either way.
- `focus-changed` informs providers when their widget gains/loses focus so they can re-push focus-styled content. Focus traversal itself operates on `focusable` widgets in layout order; non-focusable widgets are skipped.
- Providers execute their own actions on selection/activation (e.g. opening a transcript view). The host has no notion of widget semantics.
- **Mouse** events are hit-tested by the host against the latest layout boxes and forwarded to the owning widget with coordinates local to the widget's box. `unhandled-mouse` mirrors `unhandled-input`. Mouse dispatch is only available in the fullscreen renderer, so keyboard navigation is the primary path and mouse is an optional enhancement.

## Non-goals and boundaries

- No adversarial isolation between providers; cooperation and extension-scoped ids are assumed.
- No ordering or priority guarantee; no guarantee that widget layout is stable across extension load order.
- No declared widget dimensions or reserved space.
- No host-enforced focus/selection chrome; providers render it.
- Not a general TUI framework: providers render lines and own their interactions; the host only composes and routes.
- Mouse support is fullscreen-only (platform limit), not a guaranteed input path.
