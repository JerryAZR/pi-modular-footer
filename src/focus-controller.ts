import { isKeyRelease, matchesKey } from "@earendil-works/pi-tui";
import { isComposerFocusEntryKey, type FocusedComposer } from "./composer.ts";
import {
  MODULAR_FOOTER_FOCUS_CHANGED,
  MODULAR_FOOTER_INPUT,
} from "./events.ts";
import { findDirectionalTarget, type FocusDirection } from "./focus.ts";
import { asRecord } from "./util.ts";
import type {
  FooterFocusChangedEvent,
  FooterInputEvent,
  FooterWidgetBox,
} from "./types.ts";

export type FocusControllerOptions = {
  /** Emit a host event; returns false if the event API is inactive. */
  emit(channel: string, payload: unknown): boolean;
  /** Whether a widget id is focusable and currently renderable. */
  isFocusable(id: string): boolean;
  /** The focused composer, or undefined when TUI focus is elsewhere. */
  getComposer(): FocusedComposer | undefined;
};

/**
 * Internal keyboard focus/input state for the footer host.
 *
 * Tracks the focused widget, routes keys widget-first with synchronous
 * unhandled-input fallback, and handles host navigation/Escape fallback.
 */
export class FooterFocusController {
  private readonly emit: FocusControllerOptions["emit"];
  private readonly isFocusable: FocusControllerOptions["isFocusable"];
  private readonly getComposer: FocusControllerOptions["getComposer"];
  private footerFocused = false;
  private focusedWidgetId?: string;
  private inputTokenCounter = 0;
  private inFlightInput?: { id: string; token: number; declined: boolean };
  private lastBoxes: FooterWidgetBox[] = [];

  constructor(options: FocusControllerOptions) {
    this.emit = options.emit;
    this.isFocusable = options.isFocusable;
    this.getComposer = options.getComposer;
  }

  get focused(): boolean {
    return this.footerFocused;
  }

  get focusedWidget(): string | undefined {
    return this.focusedWidgetId;
  }

  setBoxes(boxes: FooterWidgetBox[]): void {
    this.lastBoxes = boxes;
  }

  clearBoxes(): void {
    this.lastBoxes = [];
  }

  getBoxes(): readonly FooterWidgetBox[] {
    return this.lastBoxes;
  }

  clearPendingInput(): void {
    this.inFlightInput = undefined;
  }

  ensureValid(): void {
    if (!this.footerFocused) return;
    const id = this.focusedWidgetId;
    if (!id || !this.isFocusable(id)) this.leaveFocus();
  }

  leaveFocus(): void {
    const previous = this.focusedWidgetId;
    this.footerFocused = false;
    this.focusedWidgetId = undefined;
    if (previous) this.emitFocusChanged(previous, false);
  }

  handleTerminalInput(data: string): { consume?: boolean } | undefined {
    // Footer focus is modal only over the composer. If TUI focus moved to an
    // overlay/dialog (e.g. opened from a widget action), yield focus and let the
    // key reach the new focus owner.
    if (this.footerFocused && !this.getComposer()) {
      this.leaveFocus();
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
        this.leaveFocus();
        return undefined;
      }
      if (!this.focusedWidgetId || !focusables.some((box) => box.id === this.focusedWidgetId)) {
        this.setFocusedWidget(focusables[0]!.id);
      }
      this.routeInput(data);
      return { consume: true };
    }

    if (focusables.length === 0) return undefined;
    const composer = this.getComposer();
    if (!composer) return undefined;
    if (!isComposerFocusEntryKey(data, composer)) return undefined;
    this.enterFooterFocus(focusables[0]!.id);
    return { consume: true };
  }

  handleUnhandledInput(data: unknown): void {
    const payload = asRecord(data);
    if (!payload || typeof payload.id !== "string" || typeof payload.token !== "number") return;
    const pending = this.inFlightInput;
    if (!pending || pending.id !== payload.id || pending.token !== payload.token) return;
    pending.declined = true;
  }

  private getFocusableBoxes(): FooterWidgetBox[] {
    return this.lastBoxes.filter((box) => this.isFocusable(box.id));
  }

  private emitFocusChanged(id: string, focused: boolean): void {
    const payload: FooterFocusChangedEvent = { id, focused };
    this.emit(MODULAR_FOOTER_FOCUS_CHANGED, payload);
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

  private routeInput(data: string): void {
    const id = this.focusedWidgetId;
    if (!id) return;
    const token = ++this.inputTokenCounter;
    const pending = { id, token, declined: false };
    this.inFlightInput = pending;
    try {
      const payload: FooterInputEvent = { id, data, token };
      this.emit(MODULAR_FOOTER_INPUT, payload);
    } finally {
      if (this.inFlightInput === pending) this.inFlightInput = undefined;
    }
    if (!pending.declined) return;

    if (matchesKey(data, "escape")) {
      this.leaveFocus();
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
      if (!this.moveFocus("up")) this.leaveFocus();
      return;
    }
    if (matchesKey(data, "down")) {
      this.moveFocus("down");
      return;
    }
  }

  private moveFocus(direction: FocusDirection): boolean {
    const id = this.focusedWidgetId;
    if (!id) return false;
    const target = findDirectionalTarget(this.getFocusableBoxes(), id, direction);
    if (!target || target === id) return false;
    this.setFocusedWidget(target);
    return true;
  }
}
