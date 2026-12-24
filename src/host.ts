import type {
  ExtensionAPI,
  ExtensionContext,
  ReadonlyFooterDataProvider,
  Theme,
} from "@earendil-works/pi-coding-agent";
import type { Component, TUI } from "@earendil-works/pi-tui";
import { isKeyRelease, matchesKey, visibleWidth } from "@earendil-works/pi-tui";
import {
  MODULAR_FOOTER_FOCUS_CHANGED,
  MODULAR_FOOTER_INPUT,
  MODULAR_FOOTER_REGISTER_WIDGET,
  MODULAR_FOOTER_UNHANDLED_INPUT,
  MODULAR_FOOTER_UNREGISTER_WIDGET,
  MODULAR_FOOTER_UPDATE_WIDGET,
  MODULAR_FOOTER_WIDTH_CHANGED,
} from "./events.ts";
import { isComposerFocusEntryKey, resolveFocusedComposer, type FocusedComposer } from "./composer.ts";
import { findDirectionalTarget, type FocusDirection } from "./focus.ts";
import {
  computeUsageTotals,
  DEFAULT_WIDGETS,
  readGitStatus,
  renderDefaultWidget,
  type DefaultWidgetKey,
  type GitStatus,
  type GitStatusReader,
  type UsageTotals,
} from "./defaults.ts";
import { DEFAULT_SEPARATOR, layoutFooter, type LayoutWidget } from "./layout.ts";
import { asRecord, singleLine } from "./util.ts";
import type {
  FooterFocusChangedEvent,
  FooterInputEvent,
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
  builtin?: DefaultWidgetKey;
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

function describeWidget(id: string, label?: string): string {
  return label ? `${label} (${id})` : id;
}

/**
 * Cooperative owner of ctx.ui.setFooter().
 *
 * Extensions push widget registrations and content over the shared event
 * bus. The host caches content, arranges flow and dedicated widgets, redraws
 * on updates, and while footer focus is active consumes terminal input and
 * routes it to the focused widget (with host-level directional/Escape fallback
 * after a synchronous unhandled-input decline).
 */
export class FooterHost {
  private readonly pi: ExtensionAPI;
  private readonly defaultsEnabled: boolean;
  private readonly gitStatusReader: GitStatusReader;
  private lifecycleUnsubscribers: Array<() => void> = [];
  private branchUnsubscribe?: () => void;
  private gitStatus?: GitStatus;
  private usageCache?: {
    sessionManager: ExtensionContext["sessionManager"];
    sessionId: string;
    leafId: string | null;
    totals: UsageTotals;
  };
  private gitStatusRunning = false;
  private gitStatusPending = false;
  private sessionGeneration = 0;
  private ctx?: ExtensionContext;
  private tui?: TUI;
  private theme?: Theme;
  private footerData?: ReadonlyFooterDataProvider;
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
  private footerFocused = false;
  private focusedWidgetId?: string;
  private inputTokenCounter = 0;
  private inFlightInput?: { id: string; token: number; declined: boolean };
  private lastBoxes: FooterWidgetBox[] = [];

  constructor(pi: ExtensionAPI, options: FooterHostOptions = {}) {
    this.pi = pi;
    this.defaultsEnabled = options.defaults === true;
    this.gitStatusReader = options.readGitStatus ?? readGitStatus;
  }

  /** Register bus listeners once. Kept alive across session transitions until retire(). */
  listen(): void {
    if (this.listening) return;
    this.listening = true;
    this.busUnsubscribers = [
      this.pi.events.on(MODULAR_FOOTER_REGISTER_WIDGET, (data) => this.register(data)),
      this.pi.events.on(MODULAR_FOOTER_UNREGISTER_WIDGET, (data) => this.unregister(data)),
      this.pi.events.on(MODULAR_FOOTER_UPDATE_WIDGET, (data) => this.update(data)),
      this.pi.events.on(MODULAR_FOOTER_UNHANDLED_INPUT, (data) => this.handleUnhandledInput(data)),
    ];
    if (this.defaultsEnabled) this.subscribeDefaultEvents();
  }

  /** Stop listening and clear state. Used when a stopped host is replaced on reload. */
  retire(): void {
    this.leaveFooterFocus();
    this.detachTerminalInput();
    this.detachBranchWatcher();
    this.clearTimers();
    for (const unsubscribe of this.lifecycleUnsubscribers) unsubscribe();
    this.lifecycleUnsubscribers = [];
    this.activeFooterToken = undefined;
    for (const unsubscribe of this.busUnsubscribers) unsubscribe();
    this.busUnsubscribers = [];
    this.listening = false;
    this.sessionGeneration++;
    this.gitStatus = undefined;
    this.usageCache = undefined;
    this.gitStatusRunning = false;
    this.gitStatusPending = false;
    this.ctx = undefined;
    this.tui = undefined;
    this.theme = undefined;
    this.footerData = undefined;
    this.widgets.clear();
    this.notifiedWidths.clear();
    this.lastBoxes = [];
    this.inFlightInput = undefined;
    this.warned.clear();
  }

  start(ctx: ExtensionContext): void {
    this.listen();
    this.detachBranchWatcher();
    this.sessionGeneration++;
    this.gitStatus = undefined;
    this.usageCache = undefined;
    this.gitStatusRunning = false;
    this.gitStatusPending = false;
    this.footerData = undefined;
    this.ctx = ctx;
    if (!ctx.hasUI) {
      this.leaveFooterFocus();
      this.detachTerminalInput();
      this.clearTimers();
      this.activeFooterToken = undefined;
      this.tui = undefined;
      this.theme = undefined;
      this.lastBoxes = [];
      return;
    }

    this.registerDefaultWidgets();
    this.detachTerminalInput();
    ctx.ui.setFooter((tui, theme, footerData) => {
      const token = {};
      this.activeFooterToken = token;
      this.tui = tui;
      this.theme = theme;
      this.footerData = footerData;
      this.notifiedWidths.clear();
      this.detachBranchWatcher();
      if (this.defaultsEnabled) {
        if (footerData && typeof footerData.onBranchChange === "function") {
          const off = footerData.onBranchChange(() => {
            this.gitStatus = undefined;
            this.syncDefaultWidgets(false);
            this.refreshGitStatus();
            this.invalidate();
          });
          if (typeof off === "function") this.branchUnsubscribe = off;
        }
        this.syncDefaultWidgets(false);
        this.refreshGitStatus();
      }
      return {
        render: (width: number) => this.render(width),
        invalidate: () => {
          // The layout is recomputed from cached pushed content on every render.
        },
        dispose: () => {
          if (this.activeFooterToken !== token) return;
          this.activeFooterToken = undefined;
          this.leaveFooterFocus();
          this.clearTimers();
          this.detachBranchWatcher();
          this.sessionGeneration++;
          this.gitStatus = undefined;
          this.usageCache = undefined;
          this.gitStatusRunning = false;
          this.gitStatusPending = false;
          this.tui = undefined;
          this.theme = undefined;
          this.footerData = undefined;
          this.lastBoxes = [];
          this.notifiedWidths.clear();
          this.detachTerminalInput();
        },
      };
    });

    if (typeof ctx.ui.onTerminalInput === "function") {
      this.terminalInputUnsubscribe = ctx.ui.onTerminalInput((data) => this.handleTerminalInput(data));
    }
  }

  shutdown(): void {
    this.leaveFooterFocus();
    this.detachTerminalInput();
    this.detachBranchWatcher();
    this.clearTimers();
    this.inFlightInput = undefined;
    const ctx = this.ctx;
    this.activeFooterToken = undefined;
    try {
      ctx?.ui.setFooter(undefined);
    } catch {
      // A stale UI context must not abort host cleanup.
    }
    this.sessionGeneration++;
    this.gitStatus = undefined;
    this.usageCache = undefined;
    this.gitStatusRunning = false;
    this.gitStatusPending = false;
    this.ctx = undefined;
    this.tui = undefined;
    this.theme = undefined;
    this.footerData = undefined;
    this.widgets.clear();
    this.notifiedWidths.clear();
    this.lastBoxes = [];
    this.warned.clear();
    // Event listeners stay registered across session transitions: extension load
    // order is not guaranteed, so providers re-register on session_start and the
    // host must keep listening. retire() unsubscribes when this host is replaced.
  }

  private detachTerminalInput(): void {
    this.terminalInputUnsubscribe?.();
    this.terminalInputUnsubscribe = undefined;
  }

  private detachBranchWatcher(): void {
    this.branchUnsubscribe?.();
    this.branchUnsubscribe = undefined;
  }

  private subscribeDefaultEvents(): void {
    const subscribe = (this.pi as unknown as {
      on?: (event: string, handler: (...args: any[]) => void) => (() => void) | void;
    }).on;
    if (typeof subscribe !== "function") return;

    const on = (event: string, handler: (...args: any[]) => void) => {
      const off = subscribe.call(this.pi, event, handler);
      if (typeof off === "function") this.lifecycleUnsubscribers.push(off);
    };

    const refreshState = (_event: unknown, ctx?: ExtensionContext) => {
      if (ctx) this.ctx = ctx;
      this.syncDefaultWidgets(true);
    };
    on("model_select", refreshState);
    on("thinking_level_select", refreshState);
    for (const event of ["message_end", "session_compact", "session_tree", "context_edit"]) {
      on(event, refreshState);
    }
    const refreshActivity = (_event: unknown, ctx?: ExtensionContext) => {
      if (ctx) this.ctx = ctx;
      this.syncDefaultWidgets(true);
      this.refreshGitStatus();
    };
    for (const event of ["tool_result", "turn_end", "agent_end", "user_bash"]) {
      on(event, refreshActivity);
    }
  }

  private upsertDefaultWidget(
    definition: (typeof DEFAULT_WIDGETS)[number],
    content: string[],
  ): "changed" | "unchanged" | "skipped" {
    const existing = this.widgets.get(definition.id);
    if (existing) {
      if (existing.builtin !== definition.key) return "skipped";
      if (sameLines(existing.content, content)) return "unchanged";
      existing.content = content;
      return "changed";
    }
    const keyOccupied = [...this.widgets.values()].some(
      (widget) => widget.id === definition.id || widget.key === definition.key,
    );
    if (keyOccupied) return "skipped";
    this.widgets.set(definition.id, {
      id: definition.id,
      kind: definition.kind,
      label: definition.label,
      key: definition.key,
      content,
      focusable: false,
      builtin: definition.key,
    });
    return "changed";
  }

  private readUsageTotals(): UsageTotals | undefined {
    const sessionManager = this.ctx?.sessionManager;
    if (!sessionManager) return undefined;
    const sessionId = sessionManager.getSessionId();
    const leafId = sessionManager.getLeafId();
    const cached = this.usageCache;
    if (
      cached &&
      cached.sessionManager === sessionManager &&
      cached.sessionId === sessionId &&
      cached.leafId === leafId
    ) {
      return cached.totals;
    }
    const totals = computeUsageTotals(sessionManager.getEntries());
    this.usageCache = { sessionManager, sessionId, leafId, totals };
    return totals;
  }

  private registerDefaultWidgets(): void {
    if (!this.defaultsEnabled || !this.ctx) return;
    const theme = this.ctx.ui?.theme ?? this.theme;
    const branch = this.footerData?.getGitBranch?.();
    const extensionStatuses = this.footerData?.getExtensionStatuses?.();
    const usageTotals = this.readUsageTotals();
    let changed = false;
    for (const definition of DEFAULT_WIDGETS) {
      const content = theme
        ? renderDefaultWidget(
            definition.key,
            theme,
            this.ctx,
            branch,
            this.gitStatus,
            extensionStatuses,
            usageTotals,
          )
        : [];
      if (this.upsertDefaultWidget(definition, content) === "changed") changed = true;
    }
    if (changed) this.invalidate();
  }

  private syncDefaultWidgets(invalidate: boolean): void {
    if (!this.defaultsEnabled || !this.ctx) return;
    const theme = this.ctx.ui?.theme ?? this.theme;
    if (!theme) return;
    const branch = this.footerData?.getGitBranch?.();
    const extensionStatuses = this.footerData?.getExtensionStatuses?.();
    const usageTotals = this.readUsageTotals();
    let changed = false;
    for (const definition of DEFAULT_WIDGETS) {
      const content = renderDefaultWidget(
        definition.key,
        theme,
        this.ctx,
        branch,
        this.gitStatus,
        extensionStatuses,
        usageTotals,
      );
      if (this.upsertDefaultWidget(definition, content) === "changed") changed = true;
    }
    if (changed && invalidate) this.invalidate();
  }

  private refreshGitStatus(): void {
    if (!this.defaultsEnabled) return;
    const cwd = this.ctx?.cwd;
    const branch = this.footerData?.getGitBranch?.();
    if (!cwd || !branch) {
      if (this.gitStatus !== undefined) {
        this.gitStatus = undefined;
        this.syncDefaultWidgets(true);
      }
      return;
    }
    if (this.gitStatusRunning) {
      this.gitStatusPending = true;
      return;
    }
    const generation = this.sessionGeneration;
    const expectedCwd = cwd;
    const expectedBranch = branch;
    this.gitStatusRunning = true;
    this.gitStatusReader(cwd, (status) => {
      if (generation !== this.sessionGeneration) return;
      this.gitStatusRunning = false;
      if (
        this.ctx?.cwd === expectedCwd &&
        this.footerData?.getGitBranch?.() === expectedBranch
      ) {
        this.gitStatus = status;
        this.syncDefaultWidgets(true);
      }
      if (this.gitStatusPending) {
        this.gitStatusPending = false;
        this.refreshGitStatus();
      }
    });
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

  /** Rendered boxes from the most recent frame, in footer-local coordinates. */
  getWidgetBoxes(): readonly FooterWidgetBox[] {
    return this.lastBoxes;
  }

  private warn(key: string, message: string, type: "warning" | "error" = "warning"): void {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    if (this.ctx?.hasUI) this.ctx.ui.notify(`[modular-footer] ${message}`, type);
    else console.warn(`[modular-footer] ${message}`);
  }

  private createRecord(payload: Partial<FooterRegisterWidgetEvent>, content: string[]): WidgetRecord {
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
    const label = typeof payload.label === "string" ? payload.label : undefined;
    if (payload.key !== undefined && (typeof payload.key !== "string" || payload.key.length === 0)) {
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
    const conflicts = [...this.widgets.values()].filter(
      (widget) => widget.id === payload.id || (key !== undefined && widget.key === key),
    );
    if (conflicts.length > 0 && !override) {
      const existing = conflicts[0]!;
      this.warn(
        `register:conflict:${payload.id}`,
        `widget '${describeWidget(payload.id, label)}' conflicts with existing widget '${describeWidget(existing.id, existing.label)}'; pass override: true to replace`,
      );
      return;
    }

    const replacesFocused =
      this.focusedWidgetId !== undefined &&
      conflicts.some((widget) => widget.id === this.focusedWidgetId);
    if (replacesFocused) this.leaveFooterFocus();

    const record = this.createRecord(payload, content);
    if (conflicts.length > 0) {
      // Replace at the first conflicting slot so key overrides keep layout position.
      const rebuilt = new Map<string, WidgetRecord>();
      let inserted = false;
      for (const [existingId, existing] of this.widgets) {
        const isConflict =
          existing.id === payload.id || (key !== undefined && existing.key === key);
        if (isConflict) {
          if (!inserted) {
            rebuilt.set(record.id, record);
            inserted = true;
          }
        } else {
          rebuilt.set(existingId, existing);
        }
      }
      this.widgets = rebuilt;
      for (const conflict of conflicts) this.notifiedWidths.delete(conflict.id);
    } else {
      this.widgets.set(record.id, record);
    }
    this.notifiedWidths.delete(record.id);
    this.ensureFocusValid();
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
        this.warn(
          `update:content:${payload.id}`,
          `widget '${describeWidget(widget.id, widget.label)}' update has invalid content; ignored`,
        );
        return;
      }
      widget.content = content;
    }
    if (typeof payload.focusable === "boolean") widget.focusable = payload.focusable;
    this.ensureFocusValid();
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
    if (this.focusedWidgetId === id) this.leaveFooterFocus();
    this.widgets.delete(id);
    this.notifiedWidths.delete(id);
    this.invalidate();
  }

  private ensureFocusValid(): void {
    if (!this.footerFocused) return;
    const widget = this.focusedWidgetId ? this.widgets.get(this.focusedWidgetId) : undefined;
    if (!widget || !widget.focusable || !isRenderable(widget)) {
      this.leaveFooterFocus();
    }
  }

  private tryEmit(channel: string, payload: unknown): boolean {
    try {
      this.pi.events.emit(channel, payload);
      return true;
    } catch {
      // A stale host generation may have an inactive extension event API.
      // Emitting must not break input routing or cleanup.
      return false;
    }
  }

  private emitFocusChanged(id: string, focused: boolean): void {
    const payload: FooterFocusChangedEvent = { id, focused };
    this.tryEmit(MODULAR_FOOTER_FOCUS_CHANGED, payload);
  }

  private setFocusedWidget(id: string): void {
    if (this.focusedWidgetId === id) return;
    const previous = this.focusedWidgetId;
    this.focusedWidgetId = id;
    if (previous) this.emitFocusChanged(previous, false);
    this.emitFocusChanged(id, true);
  }

  private enterFooterFocus(id: string): void {
    this.footerFocused = true;
    this.setFocusedWidget(id);
  }

  private leaveFooterFocus(): void {
    const previous = this.focusedWidgetId;
    this.footerFocused = false;
    this.focusedWidgetId = undefined;
    if (previous) this.emitFocusChanged(previous, false);
  }

  private getFocusableBoxes(): FooterWidgetBox[] {
    const focusable: FooterWidgetBox[] = [];
    for (const box of this.lastBoxes) {
      const widget = this.widgets.get(box.id);
      if (!widget || !widget.focusable || !isRenderable(widget)) continue;
      focusable.push(box);
    }
    return focusable;
  }

  private getFocusedComposer(): FocusedComposer | undefined {
    const tui = this.tui as (TUI & { getFocusedComponent?: () => Component | null }) | undefined;
    const focused = tui?.getFocusedComponent?.() ?? null;
    if (!focused) return undefined;
    const editorText =
      typeof this.ctx?.ui.getEditorText === "function" ? this.ctx.ui.getEditorText() : "";
    return resolveFocusedComposer(focused, editorText);
  }

  private handleTerminalInput(data: string): { consume?: boolean } | undefined {
    // Footer focus is modal only over the composer. If TUI focus moved to an
    // overlay/dialog (e.g. opened from a widget action), yield focus and let the
    // key reach the new focus owner.
    if (this.footerFocused && !this.getFocusedComposer()) {
      this.leaveFooterFocus();
      return undefined;
    }
    // Raw terminal input listeners run before pi-tui filters key-release events.
    // Ignore releases so a press is never actioned twice (Kitty keyboard protocol).
    if (isKeyRelease(data)) {
      return this.footerFocused ? { consume: true } : undefined;
    }
    const focusables = this.getFocusableBoxes();
    if (this.footerFocused) {
      if (focusables.length === 0) {
        this.leaveFooterFocus();
        return undefined;
      }
      if (!this.focusedWidgetId || !focusables.some((box) => box.id === this.focusedWidgetId)) {
        this.setFocusedWidget(focusables[0]!.id);
      }
      this.routeInput(data);
      return { consume: true };
    }

    if (focusables.length === 0) return undefined;
    const composer = this.getFocusedComposer();
    if (!composer) return undefined;
    if (!isComposerFocusEntryKey(data, composer)) return undefined;
    this.enterFooterFocus(focusables[0]!.id);
    return { consume: true };
  }

  private handleUnhandledInput(data: unknown): void {
    const payload = asRecord(data);
    if (!payload || typeof payload.id !== "string" || typeof payload.token !== "number") return;
    const pending = this.inFlightInput;
    if (!pending || pending.id !== payload.id || pending.token !== payload.token) return;
    pending.declined = true;
  }

  private routeInput(data: string): void {
    const id = this.focusedWidgetId;
    if (!id) return;
    const token = ++this.inputTokenCounter;
    const pending = { id, token, declined: false };
    this.inFlightInput = pending;
    try {
      const payload: FooterInputEvent = { id, data, token };
      this.tryEmit(MODULAR_FOOTER_INPUT, payload);
    } finally {
      if (this.inFlightInput === pending) this.inFlightInput = undefined;
    }
    if (!pending.declined) return;

    if (matchesKey(data, "escape")) {
      this.leaveFooterFocus();
      return;
    }
    if (matchesKey(data, "left")) {
      this.moveFocus("left");
      return;
    }
    if (matchesKey(data, "right")) {
      this.moveFocus("right");
      return;
    }
    if (matchesKey(data, "up")) {
      this.moveFocus("up");
      return;
    }
    if (matchesKey(data, "down")) {
      this.moveFocus("down");
      return;
    }
  }

  private moveFocus(direction: FocusDirection): void {
    const id = this.focusedWidgetId;
    if (!id) return;
    const target = findDirectionalTarget(this.getFocusableBoxes(), id, direction);
    if (!target || target === id) return;
    this.setFocusedWidget(target);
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
        this.tryEmit(MODULAR_FOOTER_WIDTH_CHANGED, payload);
      }
    }, 0);
  }

  private render(width: number): string[] {
    const safeWidth = Number.isFinite(width) ? Math.max(0, Math.floor(width)) : 0;
    if (safeWidth <= 0) {
      this.lastBoxes = [];
      if (this.footerFocused) this.leaveFooterFocus();
      return [];
    }
    this.syncDefaultWidgets(false);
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
