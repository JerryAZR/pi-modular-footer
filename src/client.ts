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

export type FooterWidgetContentSource =
  | FooterWidgetContent
  | ((ctx: ExtensionContext) => FooterWidgetContent);

export type FooterWidgetOptions = {
  id: string;
  kind: FooterWidgetKind;
  label?: string;
  /** Optional semantic key for replacing/claiming well-known widgets. */
  key?: string;
  /** Required to override an existing widget with the same id or key. */
  override?: boolean;
  focusable?: boolean;
  /** Initial content; a function is resolved at session_start with ctx. */
  content?: FooterWidgetContentSource;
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
  /** Push new content. Before session_start, the latest content is held for registration. */
  update(content: FooterWidgetContent): void;
  dispose(): void;
};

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
 */
export function createFooterWidget(pi: ExtensionAPI, options: FooterWidgetOptions): FooterWidgetHandle {
  installModularFooter(pi);

  let registered = false;
  let pendingContent: FooterWidgetContent | undefined;
  let unsubscribers: Array<() => void> = [];

  const unsubscribe = () => {
    for (const unsubscribeFn of unsubscribers) unsubscribeFn();
    unsubscribers = [];
  };

  const subscribe = () => {
    unsubscribe();
    unsubscribers = [
      pi.events.on(MODULAR_FOOTER_FOCUS_CHANGED, (data) => {
        if (!registered) return;
        const payload = asRecord(data);
        if (!payload || payload.id !== options.id || typeof payload.focused !== "boolean") return;
        options.onFocus?.(payload.focused);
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
    subscribe();
    registered = true;
    const content =
      pendingContent ??
      (typeof options.content === "function" ? options.content(ctx) : options.content ?? []);
    pi.events.emit(MODULAR_FOOTER_REGISTER_WIDGET, {
      id: options.id,
      kind: options.kind,
      label: options.label,
      key: options.key,
      override: options.override,
      focusable: options.focusable,
      content,
    });
  });

  pi.on("session_shutdown", async () => {
    if (registered) {
      pi.events.emit(MODULAR_FOOTER_UNREGISTER_WIDGET, { id: options.id });
    }
    registered = false;
    pendingContent = undefined;
    unsubscribe();
  });

  return {
    id: options.id,
    update(content) {
      if (registered) {
        pi.events.emit(MODULAR_FOOTER_UPDATE_WIDGET, { id: options.id, content });
      } else {
        pendingContent = content;
      }
    },
    dispose() {
      if (registered) {
        pi.events.emit(MODULAR_FOOTER_UNREGISTER_WIDGET, { id: options.id });
      }
      registered = false;
      pendingContent = undefined;
      unsubscribe();
    },
  };
}
