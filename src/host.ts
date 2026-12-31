import type {
  ExtensionAPI,
  ExtensionContext,
  Theme,
} from "@earendil-works/pi-coding-agent";
import type { Component, TUI } from "@earendil-works/pi-tui";
import { visibleWidth } from "@earendil-works/pi-tui";
import {
  MODULAR_FOOTER_REGISTER_WIDGET,
  MODULAR_FOOTER_UNHANDLED_INPUT,
  MODULAR_FOOTER_UNREGISTER_WIDGET,
  MODULAR_FOOTER_UPDATE_WIDGET,
  MODULAR_FOOTER_WIDTH_CHANGED,
} from "./events.ts";
import { resolveFocusedComposer, type FocusedComposer } from "./composer.ts";
import { DefaultWidgetController } from "./default-controller.ts";
import {
  DEFAULT_WIDGETS,
  type DefaultWidgetDefinition,
  type GitStatusReader,
} from "./defaults.ts";
import { FooterFocusController } from "./focus-controller.ts";
import { DEFAULT_SEPARATOR, layoutFooter, type LayoutWidget } from "./layout.ts";
import { asRecord, singleLine, tryEmit } from "./util.ts";
import type {
  FooterRegisterWidgetEvent,
  FooterUpdateWidgetEvent,
  FooterWidgetBox,
  FooterWidgetKind,
  FooterWidthChangedEvent,
} from "./types.ts";

const ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/;

type WidgetRecord = {
  id: string;
  kind: FooterWidgetKind;
  label?: string;
  key?: string;
  content: string[];
  focusable: boolean;
};

export type FooterHostOptions = {
  /** Register built-in default widgets. Used by installModularFooter; host unit tests can opt out. */
  defaults?: boolean;
  /** Injectable git status reader for tests. */
  readGitStatus?: GitStatusReader;
};

function sameLines(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index++) {
    if (a[index] !== b[index]) return false;
  }
  return true;
}

function normalizeContent(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  if (!value.every((line) => typeof line === "string")) return undefined;
  return value.map((line) => singleLine(line));
}

function isRenderable(widget: WidgetRecord): boolean {
  return widget.content.length > 0 && widget.content.some((line) => visibleWidth(line) > 0);
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * Order one rendered band. Layout order is derived from widget identity at
 * render time, not from registration or Map order: built-in default slots
 * declared for this band's kind lead in DEFAULT_WIDGETS order (matched by key,
 * the takeover identity), then keyed widgets sort by key, then unkeyed widgets
 * by id. Code-unit comparison keeps ordering deterministic and
 * locale-independent.
 */
function orderBand(widgets: WidgetRecord[], kind: FooterWidgetKind): WidgetRecord[] {
  const remaining = [...widgets];
  const ordered: WidgetRecord[] = [];
  for (const definition of DEFAULT_WIDGETS) {
    if (definition.kind !== kind) continue;
    const index = remaining.findIndex((widget) => widget.key === definition.key);
    if (index === -1) continue;
    const [match] = remaining.splice(index, 1);
    ordered.push(match!);
  }
  const keyed = remaining.filter(
    (widget): widget is WidgetRecord & { key: string } => widget.key !== undefined,
  );
  const unkeyed = remaining.filter((widget) => widget.key === undefined);
  keyed.sort((left, right) => compareCodeUnits(left.key, right.key));
  unkeyed.sort((left, right) => compareCodeUnits(left.id, right.id));
  return [...ordered, ...keyed, ...unkeyed];
}

function toLayoutWidget(widget: WidgetRecord): LayoutWidget {
  return { id: widget.id, kind: widget.kind, content: widget.content };
}

function describeWidget(id: string, label?: string): string {
  return label ? `${label} (${id})` : id;
}

/**
 * Cooperative owner of ctx.ui.setFooter().
 *
 * Extensions push widget registrations and content over the shared event
 * bus. The host caches content, arranges flow and dedicated widgets, and
 * redraws on updates. Default-widget data and keyboard focus/input routing
 * are delegated to internal controllers.
 */
export class FooterHost {
  private readonly pi: ExtensionAPI;
  private readonly defaults?: DefaultWidgetController;
  private readonly focus: FooterFocusController;
  private ctx?: ExtensionContext;
  private tui?: TUI;
  private theme?: Theme;
  private widgets = new Map<string, WidgetRecord>();
  private notifiedWidths = new Map<string, number>();
  private warned = new Set<string>();
  private renderQueued = false;
  private renderTimer?: ReturnType<typeof setTimeout>;
  private widthNotifyQueued = false;
  private widthNotifyTimer?: ReturnType<typeof setTimeout>;
  private pendingWidth: number | undefined;
  private activeFooterToken?: object;
  private listening = false;
  private busUnsubscribers: Array<() => void> = [];
  private terminalInputUnsubscribe?: () => void;

  constructor(pi: ExtensionAPI, options: FooterHostOptions = {}) {
    this.pi = pi;
    this.focus = new FooterFocusController({
      emit: (channel, payload) => tryEmit(this.pi.events, channel, payload),
      isFocusable: (id) => {
        const widget = this.widgets.get(id);
        return widget !== undefined && widget.focusable && isRenderable(widget);
      },
      getComposer: () => this.getFocusedComposer(),
    });
    if (options.defaults === true) {
      this.defaults = new DefaultWidgetController(pi, {
        readGitStatus: options.readGitStatus,
        upsert: (definition, content) => this.upsertDefaultWidget(definition, content),
        invalidate: () => this.invalidate(),
        getTheme: () => this.ctx?.ui?.theme ?? this.theme,
      });
    }
  }

  /** Register bus listeners once. Kept alive across session transitions until retire(). */
  listen(): void {
    if (this.listening) return;
    this.listening = true;
    this.busUnsubscribers = [
      this.pi.events.on(MODULAR_FOOTER_REGISTER_WIDGET, (data) => this.register(data)),
      this.pi.events.on(MODULAR_FOOTER_UNREGISTER_WIDGET, (data) => this.unregister(data)),
      this.pi.events.on(MODULAR_FOOTER_UPDATE_WIDGET, (data) => this.update(data)),
      this.pi.events.on(MODULAR_FOOTER_UNHANDLED_INPUT, (data) =>
        this.focus.handleUnhandledInput(data),
      ),
    ];
    this.defaults?.listen();
  }

  /** Stop listening and clear state. Used when a stopped host is replaced on reload. */
  retire(): void {
    this.focus.leaveFocus();
    this.focus.clearPendingInput();
    this.focus.clearBoxes();
    this.detachTerminalInput();
    this.clearTimers();
    this.defaults?.retire();
    this.activeFooterToken = undefined;
    for (const unsubscribe of this.busUnsubscribers) unsubscribe();
    this.busUnsubscribers = [];
    this.listening = false;
    this.ctx = undefined;
    this.tui = undefined;
    this.theme = undefined;
    this.widgets.clear();
    this.notifiedWidths.clear();
    this.warned.clear();
  }

  start(ctx: ExtensionContext): void {
    this.listen();
    this.ctx = ctx;
    this.defaults?.start(ctx);
    if (!ctx.hasUI) {
      this.focus.leaveFocus();
      this.detachTerminalInput();
      this.clearTimers();
      this.activeFooterToken = undefined;
      this.tui = undefined;
      this.theme = undefined;
      this.focus.clearBoxes();
      return;
    }

    this.detachTerminalInput();
    ctx.ui.setFooter((tui, theme, footerData) => {
      const token = {};
      this.activeFooterToken = token;
      this.tui = tui;
      this.theme = theme;
      this.notifiedWidths.clear();
      this.defaults?.attachFooter(footerData);
      return {
        render: (width: number) => this.render(width),
        invalidate: () => {
          // The layout is recomputed from cached pushed content on every render.
        },
        dispose: () => {
          if (this.activeFooterToken !== token) return;
          this.activeFooterToken = undefined;
          this.focus.leaveFocus();
          this.clearTimers();
          this.defaults?.detachFooter();
          this.tui = undefined;
          this.theme = undefined;
          this.focus.clearBoxes();
          this.notifiedWidths.clear();
          this.detachTerminalInput();
        },
      };
    });

    if (typeof ctx.ui.onTerminalInput === "function") {
      this.terminalInputUnsubscribe = ctx.ui.onTerminalInput((data) =>
        this.focus.handleTerminalInput(data),
      );
    }
  }

  shutdown(): void {
    this.focus.leaveFocus();
    this.focus.clearPendingInput();
    this.detachTerminalInput();
    this.clearTimers();
    const ctx = this.ctx;
    this.activeFooterToken = undefined;
    this.defaults?.shutdown();
    try {
      ctx?.ui.setFooter(undefined);
    } catch {
      // A stale UI context must not abort host cleanup.
    }
    this.ctx = undefined;
    this.tui = undefined;
    this.theme = undefined;
    this.widgets.clear();
    this.notifiedWidths.clear();
    this.focus.clearBoxes();
    this.warned.clear();
    // Event listeners stay registered across session transitions: extension load
    // order is not guaranteed, so providers re-register on session_start and the
    // host must keep listening. retire() unsubscribes when this host is replaced.
  }

  private detachTerminalInput(): void {
    this.terminalInputUnsubscribe?.();
    this.terminalInputUnsubscribe = undefined;
  }

  private upsertDefaultWidget(
    definition: DefaultWidgetDefinition,
    content: string[],
  ): boolean {
    const existing = this.widgets.get(definition.id);
    if (existing) {
      if (sameLines(existing.content, content)) return false;
      existing.content = content;
      return true;
    }
    const keyOccupied = [...this.widgets.values()].some(
      (widget) => widget.key === definition.key,
    );
    if (keyOccupied) return false;
    this.widgets.set(definition.id, {
      id: definition.id,
      kind: definition.kind,
      label: definition.label,
      key: definition.key,
      content,
      focusable: false,
    });
    return true;
  }

  private clearTimers(): void {
    if (this.renderTimer !== undefined) {
      clearTimeout(this.renderTimer);
      this.renderTimer = undefined;
    }
    this.renderQueued = false;
    if (this.widthNotifyTimer !== undefined) {
      clearTimeout(this.widthNotifyTimer);
      this.widthNotifyTimer = undefined;
    }
    this.widthNotifyQueued = false;
    this.pendingWidth = undefined;
  }

  /** @internal Rendered boxes from the most recent frame, in footer-local coordinates. */
  getWidgetBoxes(): readonly FooterWidgetBox[] {
    return this.focus.getBoxes();
  }

  /** @internal Focused widget id, exposed for host test harnesses. */
  getFocusedWidgetId(): string | undefined {
    return this.focus.focusedWidget;
  }

  private warn(key: string, message: string, type: "warning" | "error" = "warning"): void {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    if (this.ctx?.hasUI) this.ctx.ui.notify(`[modular-footer] ${message}`, type);
    else console.warn(`[modular-footer] ${message}`);
  }

  private createRecord(
    payload: Partial<FooterRegisterWidgetEvent>,
    content: string[],
  ): WidgetRecord {
    return {
      id: payload.id!,
      kind: payload.kind!,
      label: typeof payload.label === "string" ? payload.label : undefined,
      key: payload.key,
      content,
      focusable: payload.focusable === true,
    };
  }

  private register(data: unknown): void {
    const payload = asRecord(data) as unknown as
      | Partial<FooterRegisterWidgetEvent>
      | undefined;
    if (
      !payload ||
      typeof payload.id !== "string" ||
      !ID_RE.test(payload.id) ||
      (payload.kind !== "flow" && payload.kind !== "dedicated")
    ) {
      this.warn("register:invalid", "invalid widget registration ignored");
      return;
    }
    const label = typeof payload.label === "string" ? payload.label : undefined;
    if (
      payload.key !== undefined &&
      (typeof payload.key !== "string" || payload.key.length === 0)
    ) {
      this.warn(
        `register:key:${payload.id}`,
        `widget '${describeWidget(payload.id, label)}' has invalid key; registration ignored`,
      );
      return;
    }
    const content = payload.content === undefined ? [] : normalizeContent(payload.content);
    if (content === undefined) {
      this.warn(
        `register:content:${payload.id}`,
        `widget '${describeWidget(payload.id, label)}' has invalid content; registration ignored`,
      );
      return;
    }

    const key = payload.key as string | undefined;
    const override = payload.override === true;
    const existingId = this.widgets.get(payload.id);
    if (existingId) {
      this.warn(
        `register:id:${payload.id}`,
        `widget '${describeWidget(payload.id, label)}' has the same id as existing widget '${describeWidget(existingId.id, existingId.label)}'; widget ids are unique routing handles and cannot be overridden`,
      );
      return;
    }
    const conflict =
      key === undefined
        ? undefined
        : [...this.widgets.values()].find((widget) => widget.key === key);
    if (conflict && !override) {
      this.warn(
        `register:conflict:${payload.id}`,
        `widget '${describeWidget(payload.id, label)}' conflicts with existing widget '${describeWidget(conflict.id, conflict.label)}'; pass override: true to replace`,
      );
      return;
    }

    const focusedId = this.focus.focusedWidget;
    if (focusedId !== undefined && conflict?.id === focusedId) this.focus.leaveFocus();

    const record = this.createRecord(payload, content);
    if (conflict) {
      this.widgets.delete(conflict.id);
      this.notifiedWidths.delete(conflict.id);
    }
    this.widgets.set(record.id, record);
    this.notifiedWidths.delete(record.id);
    this.focus.ensureValid();
    this.invalidate();
  }

  private update(data: unknown): void {
    const payload = asRecord(data) as unknown as
      | Partial<FooterUpdateWidgetEvent>
      | undefined;
    if (!payload || typeof payload.id !== "string") return;
    const widget = this.widgets.get(payload.id);
    if (!widget) {
      this.warn(
        `update:unknown:${payload.id}`,
        `update for unknown widget '${payload.id}' ignored`,
      );
      return;
    }
    if (payload.content !== undefined) {
      const content = normalizeContent(payload.content);
      if (content === undefined) {
        this.warn(
          `update:content:${payload.id}`,
          `widget '${describeWidget(widget.id, widget.label)}' update has invalid content; ignored`,
        );
        return;
      }
      widget.content = content;
    }
    if (typeof payload.focusable === "boolean") widget.focusable = payload.focusable;
    this.focus.ensureValid();
    this.invalidate();
  }

  private unregister(data: unknown): void {
    let id: string | undefined;
    if (typeof data === "string") id = data;
    else {
      const payload = asRecord(data);
      if (typeof payload?.id === "string") id = payload.id;
    }
    if (!id) return;
    if (!this.widgets.has(id)) return;
    if (this.focus.focusedWidget === id) this.focus.leaveFocus();
    this.widgets.delete(id);
    this.notifiedWidths.delete(id);
    this.invalidate();
  }

  private getFocusedComposer(): FocusedComposer | undefined {
    const tui = this.tui as (TUI & { getFocusedComponent?: () => Component | null }) | undefined;
    const focused = tui?.getFocusedComponent?.() ?? null;
    if (!focused) return undefined;
    const editorText =
      typeof this.ctx?.ui.getEditorText === "function" ? this.ctx.ui.getEditorText() : "";
    return resolveFocusedComposer(focused, editorText);
  }

  private invalidate(): void {
    if (!this.tui || this.renderQueued) return;
    this.renderQueued = true;
    this.renderTimer = setTimeout(() => {
      this.renderTimer = undefined;
      this.renderQueued = false;
      this.tui?.requestRender();
    }, 0);
  }

  private scheduleWidthNotifications(width: number): void {
    const needsNotification = [...this.widgets.values()].some(
      (widget) =>
        widget.kind === "dedicated" && this.notifiedWidths.get(widget.id) !== width,
    );
    if (!needsNotification) return;
    this.pendingWidth = width;
    if (this.widthNotifyQueued) return;
    this.widthNotifyQueued = true;
    this.widthNotifyTimer = setTimeout(() => {
      this.widthNotifyTimer = undefined;
      this.widthNotifyQueued = false;
      const nextWidth = this.pendingWidth;
      this.pendingWidth = undefined;
      if (nextWidth === undefined || !this.ctx || !this.tui) return;
      for (const widget of this.widgets.values()) {
        // Flow widget geometry is derived from intrinsic content and host packing;
        // only dedicated full-width bands are coupled to the footer width.
        if (widget.kind !== "dedicated") continue;
        if (this.notifiedWidths.get(widget.id) === nextWidth) continue;
        this.notifiedWidths.set(widget.id, nextWidth);
        const payload: FooterWidthChangedEvent = {
          id: widget.id,
          width: nextWidth,
        };
        tryEmit(this.pi.events, MODULAR_FOOTER_WIDTH_CHANGED, payload);
      }
    }, 0);
  }

  private render(width: number): string[] {
    const safeWidth = Number.isFinite(width) ? Math.max(0, Math.floor(width)) : 0;
    if (safeWidth <= 0) {
      this.focus.clearBoxes();
      if (this.focus.focused) this.focus.leaveFocus();
      return [];
    }
    this.defaults?.sync(false);
    const flowRecords: WidgetRecord[] = [];
    const dedicatedRecords: WidgetRecord[] = [];
    for (const widget of this.widgets.values()) {
      (widget.kind === "flow" ? flowRecords : dedicatedRecords).push(widget);
    }
    // Order each band independently: layout renders all flow rows before
    // dedicated bands, so a single global order would not reflect placement.
    const flow: LayoutWidget[] = orderBand(flowRecords, "flow").map(toLayoutWidget);
    const dedicated: LayoutWidget[] = orderBand(dedicatedRecords, "dedicated").map(
      toLayoutWidget,
    );
    const separator = this.theme?.fg("dim", DEFAULT_SEPARATOR) ?? DEFAULT_SEPARATOR;
    const result = layoutFooter({ width: safeWidth, flow, dedicated, separator });
    this.focus.setBoxes(result.boxes);
    this.scheduleWidthNotifications(safeWidth);
    return result.lines;
  }
}
