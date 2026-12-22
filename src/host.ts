import type {
  ExtensionAPI,
  ExtensionContext,
  ReadonlyFooterDataProvider,
  Theme,
} from "@earendil-works/pi-coding-agent";
import type { TUI } from "@earendil-works/pi-tui";
import {
  MODULAR_FOOTER_REGISTER_WIDGET,
  MODULAR_FOOTER_UNREGISTER_WIDGET,
  MODULAR_FOOTER_UPDATE_WIDGET,
  MODULAR_FOOTER_WIDTH_CHANGED,
} from "./events.ts";
import { DEFAULT_SEPARATOR, layoutFooter, type LayoutWidget } from "./layout.ts";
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
  content: string[];
  focusable: boolean;
};

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function normalizeContent(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  if (!value.every((line) => typeof line === "string")) return undefined;
  return value.map((line) => line.replace(/[\r\n]+/g, " "));
}

/**
 * Cooperative owner of ctx.ui.setFooter().
 *
 * Extensions push widget registrations and content over the shared event
 * bus. The host caches content, arranges flow and dedicated widgets, and
 * redraws on updates. Interactive routing/fallback is scaffolded by the
 * event constants/types but not wired yet.
 */
export class FooterHost {
  private readonly pi: ExtensionAPI;
  private ctx?: ExtensionContext;
  private tui?: TUI;
  private theme?: Theme;
  private footerData?: ReadonlyFooterDataProvider;
  private widgets = new Map<string, WidgetRecord>();
  private notifiedWidths = new Map<string, number>();
  private warned = new Set<string>();
  private renderQueued = false;
  private widthNotifyQueued = false;
  private pendingWidth: number | undefined;
  private listening = false;
  private lastBoxes: FooterWidgetBox[] = [];

  constructor(pi: ExtensionAPI) {
    this.pi = pi;
  }

  /** Register bus listeners once. Kept alive across session transitions. */
  listen(): void {
    if (this.listening) return;
    this.listening = true;
    this.pi.events.on(MODULAR_FOOTER_REGISTER_WIDGET, (data) => this.register(data));
    this.pi.events.on(MODULAR_FOOTER_UNREGISTER_WIDGET, (data) => this.unregister(data));
    this.pi.events.on(MODULAR_FOOTER_UPDATE_WIDGET, (data) => this.update(data));
  }

  start(ctx: ExtensionContext): void {
    this.listen();
    this.ctx = ctx;
    if (!ctx.hasUI) return;

    ctx.ui.setFooter((tui, theme, footerData) => {
      this.tui = tui;
      this.theme = theme;
      this.footerData = footerData;
      this.notifiedWidths.clear();
      return {
        render: (width: number) => this.render(width),
        invalidate: () => {
          // The layout is recomputed from cached pushed content on every render.
        },
        dispose: () => {
          if (this.tui !== tui) return;
          this.tui = undefined;
          this.theme = undefined;
          this.footerData = undefined;
        },
      };
    });
  }

  shutdown(): void {
    const ctx = this.ctx;
    ctx?.ui.setFooter(undefined);
    this.ctx = undefined;
    this.tui = undefined;
    this.theme = undefined;
    this.footerData = undefined;
    this.widgets.clear();
    this.notifiedWidths.clear();
    this.lastBoxes = [];
    this.warned.clear();
    // Event listeners stay registered: extension load order is not guaranteed,
    // so providers re-register on session_start and the host must be listening.
  }

  /** Rendered boxes from the most recent frame (scaffold for future hit-testing). */
  getWidgetBoxes(): readonly FooterWidgetBox[] {
    return this.lastBoxes;
  }

  private warn(key: string, message: string, type: "warning" | "error" = "warning"): void {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    if (this.ctx?.hasUI) this.ctx.ui.notify(`[modular-footer] ${message}`, type);
    else console.warn(`[modular-footer] ${message}`);
  }

  private register(data: unknown): void {
    const payload = asRecord(data) as unknown as Partial<FooterRegisterWidgetEvent> | undefined;
    if (
      !payload ||
      typeof payload.id !== "string" ||
      !ID_RE.test(payload.id) ||
      (payload.kind !== "flow" && payload.kind !== "dedicated")
    ) {
      this.warn("register:invalid", "invalid widget registration ignored");
      return;
    }
    const content = payload.content === undefined ? [] : normalizeContent(payload.content);
    if (content === undefined) {
      this.warn(`register:content:${payload.id}`, `widget '${payload.id}' has invalid content; registration ignored`);
      return;
    }
    if (this.widgets.has(payload.id)) {
      this.warn(`register:duplicate:${payload.id}`, `duplicate widget '${payload.id}' registered; using latest`);
    }
    this.widgets.set(payload.id, {
      id: payload.id,
      kind: payload.kind,
      label: typeof payload.label === "string" ? payload.label : undefined,
      content,
      focusable: payload.focusable === true,
    });
    this.notifiedWidths.delete(payload.id);
    this.invalidate();
  }

  private update(data: unknown): void {
    const payload = asRecord(data) as unknown as Partial<FooterUpdateWidgetEvent> | undefined;
    if (!payload || typeof payload.id !== "string") return;
    const widget = this.widgets.get(payload.id);
    if (!widget) {
      this.warn(`update:unknown:${payload.id}`, `update for unknown widget '${payload.id}' ignored`);
      return;
    }
    if (payload.content !== undefined) {
      const content = normalizeContent(payload.content);
      if (content === undefined) {
        this.warn(`update:content:${payload.id}`, `widget '${payload.id}' update has invalid content; ignored`);
        return;
      }
      widget.content = content;
    }
    if (typeof payload.focusable === "boolean") widget.focusable = payload.focusable;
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
    if (!this.widgets.delete(id)) return;
    this.notifiedWidths.delete(id);
    this.invalidate();
  }

  private invalidate(): void {
    if (!this.tui || this.renderQueued) return;
    this.renderQueued = true;
    setTimeout(() => {
      this.renderQueued = false;
      this.tui?.requestRender();
    }, 0);
  }

  private scheduleWidthNotifications(width: number): void {
    this.pendingWidth = width;
    if (this.widthNotifyQueued) return;
    this.widthNotifyQueued = true;
    setTimeout(() => {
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
        this.pi.events.emit(MODULAR_FOOTER_WIDTH_CHANGED, payload);
      }
    }, 0);
  }

  private render(width: number): string[] {
    const safeWidth = Math.max(0, Math.floor(width));
    if (safeWidth <= 0) return [];
    const flow: LayoutWidget[] = [];
    const dedicated: LayoutWidget[] = [];
    for (const widget of this.widgets.values()) {
      const target = widget.kind === "flow" ? flow : dedicated;
      target.push({ id: widget.id, kind: widget.kind, content: widget.content });
    }
    const separator = this.theme?.fg("dim", DEFAULT_SEPARATOR) ?? DEFAULT_SEPARATOR;
    const result = layoutFooter({ width: safeWidth, flow, dedicated, separator });
    this.lastBoxes = result.boxes;
    this.scheduleWidthNotifications(safeWidth);
    return result.lines;
  }
}
