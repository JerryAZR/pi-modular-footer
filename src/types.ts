import type { TuiMouseEvent } from "@earendil-works/pi-tui";

/** Flow widgets pack into host-maintained lines; dedicated widgets get their own full-width band. */
export type FooterWidgetKind = "flow" | "dedicated";

/** Rendered terminal lines. Lines may contain ANSI styling; the host measures/truncates by visible width. */
export type FooterWidgetContent = readonly string[];

export type FooterRegisterWidgetEvent = {
  /** Stable extension-scoped widget id. */
  id: string;
  kind: FooterWidgetKind;
  /** Optional human-readable label used in host diagnostics alongside the id. */
  label?: string;
  /** Optional semantic key for dedup/ownership of well-known widgets (e.g. "model", "cwd"). */
  key?: string;
  /** Required to replace an existing widget with the same id or key. */
  override?: boolean;
  /** Initial rendered content. Providers can push updated content later. */
  content?: FooterWidgetContent;
  /** Whether footer keyboard focus may move onto this widget. */
  focusable?: boolean;
};

export type FooterUpdateWidgetEvent = {
  id: string;
  content?: FooterWidgetContent;
  focusable?: boolean;
};

export type FooterUnregisterWidgetEvent = { id: string } | string;

/** Emitted only for `dedicated` widgets; flow widgets are laid out by the host from intrinsic content and never resize. */
export type FooterWidthChangedEvent = {
  id: string;
  /** Footer width in terminal columns. */
  width: number;
};

export type FooterFocusChangedEvent = {
  id: string;
  focused: boolean;
};

export type FooterInputEvent = {
  id: string;
  data: string;
  /** Correlates input with a later unhandled-input event. */
  token: number;
};

export type FooterMouseEvent = {
  id: string;
  /** Coordinates are local to the widget's rendered box. */
  event: TuiMouseEvent;
  token: number;
};

export type FooterUnhandledInputEvent = {
  id: string;
  data: string;
  token: number;
};

export type FooterUnhandledMouseEvent = {
  id: string;
  event: TuiMouseEvent;
  token: number;
};

export type FooterWidgetBox = {
  id: string;
  kind: FooterWidgetKind;
  x: number;
  y: number;
  width: number;
  height: number;
};
