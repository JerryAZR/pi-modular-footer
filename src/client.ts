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
import { installModularFooter } from "./install.ts";
import type { FooterWidgetContent, FooterWidgetKind } from "./types.ts";

export type FooterWidgetFocusState = { focused: boolean };

export type FooterWidgetContentSource =
  | FooterWidgetContent
  | ((ctx: ExtensionContext, state: FooterWidgetFocusState) => FooterWidgetContent);

export type FooterWidgetFocusVisual = (
  lines: FooterWidgetContent,
  state: { focused: boolean; ctx: ExtensionContext },
) => FooterWidgetContent;

export type FooterWidgetOptions = {
  id: string;
  kind: FooterWidgetKind;
  label?: string;
  /** Optional semantic key for replacing/claiming well-known widgets. */
  key?: string;
  /** Required to override an existing widget with the same id or key. */
  override?: boolean;
  focusable?: boolean;
  /** Initial content; a function is resolved at session_start (and on focus changes) with ctx + focus state. */
  content?: FooterWidgetContentSource;
  /**
   * Focus visual applied to resolved content before pushing. Defaults to reverse
   * video ("selected" look) on focus, which is zero-width. Pass an identity
   * function to render focus styling inside `content` yourself.
   */
  focusVisual?: FooterWidgetFocusVisual;
  /**
   * Return true to handle the key. Return false/undefined (or omit the handler)
   * to reject it and let the host handle footer navigation/fallback.
   */
  onInput?: (data: string) => boolean | undefined;
  onFocus?: (focused: boolean) => void;
  onWidth?: (width: number) => void;
};

export type FooterWidgetHandle = {
  readonly id: string;
  /** Push new base content. Before session_start, the latest content is held for registration. */
  update(content: FooterWidgetContent): void;
  dispose(): void;
};

const INVERSE_ON = "\x1b[7m";
const INVERSE_OFF = "\x1b[27m";
// Re-apply reverse video after any SGR reset so provider styling inside a line
// does not cancel the default focus visual.
const INVERSE_RESET_RE = /\x1b\[(?:0|27)?m/g;

function inverseLines(lines: FooterWidgetContent): string[] {
  return lines.map(
    (line) => `${INVERSE_ON}${line.replace(INVERSE_RESET_RE, (match) => `${match}${INVERSE_ON}`)}${INVERSE_OFF}`,
  );
}

function defaultFocusVisual(
  lines: FooterWidgetContent,
  state: { focused: boolean },
): FooterWidgetContent {
  return state.focused ? inverseLines(lines) : lines;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * Minimal provider-side helper for one footer widget.
 *
 * Ensures the footer host is installed, registers on session_start, unregisters
 * on session_shutdown, and forwards only events addressed to this widget id.
 * Input is rejected by default (emits unhandled-input synchronously) so the host
 * can handle navigation; whitelist keys by returning true from onInput.
 *
 * Focus appearance defaults to reverse video on the focused widget's lines
 * (width-stable; approximates terminal selection using the terminal's own
 * foreground/background swap). Providers can override it with `focusVisual` or
 * via the `focused` state passed to a `content` callback.
 */
export function createFooterWidget(pi: ExtensionAPI, options: FooterWidgetOptions): FooterWidgetHandle {
  installModularFooter(pi);

  let registered = false;
  let focused = false;
  let sessionCtx: ExtensionContext | undefined;
  let pendingContent: FooterWidgetContent | undefined;
  let baseContent: FooterWidgetContent = [];
  let unsubscribers: Array<() => void> = [];

  const unsubscribe = () => {
    for (const unsubscribeFn of unsubscribers) unsubscribeFn();
    unsubscribers = [];
  };

  const resolveBaseContent = (ctx: ExtensionContext): FooterWidgetContent => {
    if (pendingContent !== undefined) return pendingContent;
    if (typeof options.content === "function") return options.content(ctx, { focused });
    return options.content ?? [];
  };

  const renderContent = (ctx: ExtensionContext): FooterWidgetContent => {
    baseContent = resolveBaseContent(ctx);
    const visual = options.focusVisual ?? defaultFocusVisual;
    return visual(baseContent, { focused, ctx });
  };

  const pushUpdate = () => {
    if (!registered || !sessionCtx) return;
    pi.events.emit(MODULAR_FOOTER_UPDATE_WIDGET, {
      id: options.id,
      content: renderContent(sessionCtx),
    });
  };

  const subscribe = () => {
    unsubscribe();
    unsubscribers = [
      pi.events.on(MODULAR_FOOTER_FOCUS_CHANGED, (data) => {
        if (!registered) return;
        const payload = asRecord(data);
        if (!payload || payload.id !== options.id || typeof payload.focused !== "boolean") return;
        focused = payload.focused;
        pushUpdate();
        options.onFocus?.(focused);
      }),
      pi.events.on(MODULAR_FOOTER_INPUT, (data) => {
        if (!registered) return;
        const payload = asRecord(data);
        if (
          !payload ||
          payload.id !== options.id ||
          typeof payload.data !== "string" ||
          typeof payload.token !== "number"
        ) {
          return;
        }
        const handled = options.onInput ? options.onInput(payload.data) === true : false;
        if (!handled) {
          pi.events.emit(MODULAR_FOOTER_UNHANDLED_INPUT, {
            id: options.id,
            data: payload.data,
            token: payload.token,
          });
        }
      }),
      pi.events.on(MODULAR_FOOTER_WIDTH_CHANGED, (data) => {
        if (!registered) return;
        const payload = asRecord(data);
        if (!payload || payload.id !== options.id || typeof payload.width !== "number") return;
        options.onWidth?.(payload.width);
      }),
    ];
  };

  pi.on("session_start", async (_event, ctx) => {
    sessionCtx = ctx;
    focused = false;
    subscribe();
    registered = true;
    baseContent = resolveBaseContent(ctx);
    pi.events.emit(MODULAR_FOOTER_REGISTER_WIDGET, {
      id: options.id,
      kind: options.kind,
      label: options.label,
      key: options.key,
      override: options.override,
      focusable: options.focusable,
      content: renderContent(ctx),
    });
  });

  pi.on("session_shutdown", async () => {
    if (registered) {
      pi.events.emit(MODULAR_FOOTER_UNREGISTER_WIDGET, { id: options.id });
    }
    registered = false;
    focused = false;
    sessionCtx = undefined;
    pendingContent = undefined;
    baseContent = [];
    unsubscribe();
  });

  return {
    id: options.id,
    update(content) {
      pendingContent = content;
      if (registered) pushUpdate();
    },
    dispose() {
      if (registered) {
        pi.events.emit(MODULAR_FOOTER_UNREGISTER_WIDGET, { id: options.id });
      }
      registered = false;
      focused = false;
      sessionCtx = undefined;
      pendingContent = undefined;
      baseContent = [];
      unsubscribe();
    },
  };
}
