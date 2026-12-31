import { randomUUID } from "node:crypto";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  MODULAR_FOOTER_FOCUS_CHANGED,
  MODULAR_FOOTER_INPUT,
  MODULAR_FOOTER_REGISTER_WIDGET,
  MODULAR_FOOTER_UNHANDLED_INPUT,
  MODULAR_FOOTER_UNREGISTER_WIDGET,
  MODULAR_FOOTER_UPDATE_WIDGET,
  MODULAR_FOOTER_WIDTH_CHANGED,
} from "./events.ts";
import { emphasizeLines, type Emphasis } from "./emphasis.ts";
import { installModularFooter } from "./install.ts";
import type { FooterWidgetContent, FooterWidgetKind } from "./types.ts";
import { asRecord, tryEmit as tryEmitEvent } from "./util.ts";

export type FooterWidgetFocusState = { focused: boolean };

export type FooterWidgetContentSource =
  | FooterWidgetContent
  | ((ctx: ExtensionContext, state: FooterWidgetFocusState) => FooterWidgetContent);

export type FooterWidgetFocusVisual = (
  lines: FooterWidgetContent,
  state: { focused: boolean; ctx: ExtensionContext },
) => FooterWidgetContent;

export type FooterWidgetOptions = {
  kind: FooterWidgetKind;
  /** Optional human-readable name used in diagnostics (ids are generated automatically). */
  label?: string;
  /** Optional semantic key for replacing/claiming well-known widgets and layout ordering; namespace provider keys ("<extension>.<widget>"). */
  key?: string;
  /** Required to override an existing widget with the same key. Id collisions are always rejected. */
  override?: boolean;
  focusable?: boolean;
  /**
   * Content source. A function is evaluated at session_start, on focus changes
   * (when no explicit update override is active), and from `refresh()`.
   */
  content?: FooterWidgetContentSource;
  /**
   * Focus emphasis used when `focusVisual` is not provided: "bold" (default)
   * or "inverse". Applied width-stably to all lines on focus.
   * To opt out of automatic focus theming, provide an identity `focusVisual`.
   */
  focusEmphasis?: Exclude<Emphasis, "none">;
  /**
   * Custom focus visual applied to resolved content before pushing. When set,
   * `focusEmphasis` is ignored. Defaults to bold on focus. Pass an identity
   * function to opt out of default focus theming and render focus styling
   * inside `content` yourself.
   */
  focusVisual?: FooterWidgetFocusVisual;
  /**
   * Return true to handle the key. Return false/undefined (or omit the handler)
   * to reject it and let the host handle footer navigation/fallback.
   */
  onInput?: (data: string, ctx: ExtensionContext) => boolean | undefined;
  onFocus?: (focused: boolean, ctx: ExtensionContext) => void;
  onWidth?: (width: number, ctx: ExtensionContext) => void;
};

export type FooterWidgetHandle = {
  readonly id: string;
  /** Push explicit base content, overriding the configured content source until `refresh()`. */
  update(content: FooterWidgetContent): void;
  /** Re-evaluate the configured content source with the current focus state and push it. */
  refresh(): void;
  /** Change whether footer focus may land on this widget. */
  setFocusable(focusable: boolean): void;
  /** Whether this widget currently holds footer keyboard focus. */
  isFocused(): boolean;
  /** The active session context, or undefined outside an active session / after dispose. */
  getContext(): ExtensionContext | undefined;
  dispose(): void;
};

function defaultFocusVisual(
  focusEmphasis: Exclude<Emphasis, "none">,
  lines: FooterWidgetContent,
  state: { focused: boolean },
): FooterWidgetContent {
  return state.focused ? emphasizeLines(lines, focusEmphasis) : lines;
}

/**
 * Minimal provider-side helper for one footer widget.
 *
 * Ensures the footer host is installed, registers on session_start, unregisters
 * on session_shutdown, and forwards only events addressed to this widget id.
 * Input is rejected by default (emits unhandled-input synchronously) so the host
 * can handle navigation; whitelist keys by returning true from onInput.
 *
 * Focus appearance defaults to bold on the focused widget's lines
 * (width-stable; keeps the provider's original colors). Providers can choose
 * `focusEmphasis: "bold" | "inverse"`, override with `focusVisual` (which
 * ignores `focusEmphasis`), or opt out with an identity `focusVisual` and
 * style via the `focused` state passed to a `content` callback.
 *
 * Content source semantics:
 *   - `content` callback is re-evaluated on focus changes and `refresh()`.
 *   - `update(lines)` installs an explicit content override; focus changes still
 *     re-apply `focusVisual` to those lines. `refresh()` clears the override and
 *     returns to the configured content source.
 */
export function createFooterWidget(pi: ExtensionAPI, options: FooterWidgetOptions): FooterWidgetHandle {
  installModularFooter(pi);
  const id = randomUUID();

  let disposed = false;
  let registered = false;
  let focused = false;
  let sessionCtx: ExtensionContext | undefined;
  let explicitContent: FooterWidgetContent | undefined;
  let focusable = options.focusable === true;
  let busUnsubscribers: Array<() => void> = [];
  let offSessionStart: (() => void) | undefined;
  let offSessionShutdown: (() => void) | undefined;

  const unsubscribe = () => {
    for (const unsubscribeFn of busUnsubscribers) unsubscribeFn();
    busUnsubscribers = [];
  };

  const resolveBaseContent = (ctx: ExtensionContext): FooterWidgetContent => {
    if (explicitContent !== undefined) return explicitContent;
    if (typeof options.content === "function") return options.content(ctx, { focused });
    return options.content ?? [];
  };

  const renderContent = (ctx: ExtensionContext): FooterWidgetContent => {
    const base = resolveBaseContent(ctx);
    if (options.focusVisual) return options.focusVisual(base, { focused, ctx });
    return defaultFocusVisual(options.focusEmphasis ?? "bold", base, { focused });
  };

  const tryEmit = (channel: string, payload: unknown): boolean =>
    tryEmitEvent(pi.events, channel, payload);

  const pushUpdate = () => {
    if (!registered || !sessionCtx) return;
    tryEmit(MODULAR_FOOTER_UPDATE_WIDGET, {
      id,
      content: renderContent(sessionCtx),
    });
  };

  const subscribe = () => {
    unsubscribe();
    busUnsubscribers = [
      pi.events.on(MODULAR_FOOTER_FOCUS_CHANGED, (data) => {
        if (!registered) return;
        const payload = asRecord(data);
        if (!payload || payload.id !== id || typeof payload.focused !== "boolean") return;
        if (focused === payload.focused) return;
        focused = payload.focused;
        pushUpdate();
        if (sessionCtx) options.onFocus?.(focused, sessionCtx);
      }),
      pi.events.on(MODULAR_FOOTER_INPUT, (data) => {
        if (!registered || !sessionCtx) return;
        const payload = asRecord(data);
        if (
          !payload ||
          payload.id !== id ||
          typeof payload.data !== "string" ||
          typeof payload.token !== "number"
        ) {
          return;
        }
        const handled = options.onInput ? options.onInput(payload.data, sessionCtx) === true : false;
        if (!handled) {
          tryEmit(MODULAR_FOOTER_UNHANDLED_INPUT, {
            id,
            data: payload.data,
            token: payload.token,
          });
        }
      }),
      pi.events.on(MODULAR_FOOTER_WIDTH_CHANGED, (data) => {
        if (!registered || !sessionCtx) return;
        const payload = asRecord(data);
        if (!payload || payload.id !== id || typeof payload.width !== "number") return;
        options.onWidth?.(payload.width, sessionCtx);
      }),
    ];
  };

  const teardown = (notifyFocusLoss: boolean) => {
    const wasRegistered = registered;
    const wasFocused = focused;
    const ctx = sessionCtx;
    registered = false;
    focused = false;
    unsubscribe();
    sessionCtx = undefined;
    if (wasRegistered) {
      try {
        pi.events.emit(MODULAR_FOOTER_UNREGISTER_WIDGET, { id });
      } catch {
        // The extension API may already be inactive during teardown.
      }
    }
    if (notifyFocusLoss && wasFocused && ctx) {
      options.onFocus?.(false, ctx);
    }
  };

  offSessionStart = pi.on("session_start", async (_event, ctx) => {
    if (disposed || registered) return;
    focused = false;
    sessionCtx = ctx;
    let content: FooterWidgetContent;
    try {
      content = renderContent(ctx);
    } catch (error) {
      sessionCtx = undefined;
      throw error;
    }
    subscribe();
    registered = true;
    try {
      pi.events.emit(MODULAR_FOOTER_REGISTER_WIDGET, {
        id,
        kind: options.kind,
        label: options.label,
        key: options.key,
        override: options.override,
        focusable,
        content,
      });
    } catch (error) {
      registered = false;
      unsubscribe();
      sessionCtx = undefined;
      throw error;
    }
  });

  offSessionShutdown = pi.on("session_shutdown", async () => {
    if (disposed) return;
    teardown(true);
  });

  return {
    id,
    update(content) {
      if (disposed) return;
      explicitContent = content;
      if (registered) pushUpdate();
    },
    refresh() {
      if (disposed) return;
      explicitContent = undefined;
      if (registered) pushUpdate();
    },
    setFocusable(next) {
      if (disposed) return;
      focusable = next === true;
      if (!registered || !sessionCtx) return;
      tryEmit(MODULAR_FOOTER_UPDATE_WIDGET, {
        id,
        focusable,
      });
    },
    isFocused() {
      return registered && focused;
    },
    getContext() {
      return disposed ? undefined : sessionCtx;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      offSessionStart?.();
      offSessionShutdown?.();
      offSessionStart = undefined;
      offSessionShutdown = undefined;
      teardown(true);
      explicitContent = undefined;
    },
  };
}
