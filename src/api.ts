export {
  MODULAR_FOOTER_REGISTER_WIDGET,
  MODULAR_FOOTER_UNREGISTER_WIDGET,
  MODULAR_FOOTER_UPDATE_WIDGET,
  MODULAR_FOOTER_WIDTH_CHANGED,
  MODULAR_FOOTER_FOCUS_CHANGED,
  MODULAR_FOOTER_INPUT,
  MODULAR_FOOTER_MOUSE,
  MODULAR_FOOTER_UNHANDLED_INPUT,
  MODULAR_FOOTER_UNHANDLED_MOUSE,
} from "./events.ts";

export { installModularFooter } from "./install.ts";

export { emphasizeLine, emphasizeLines, type Emphasis } from "./emphasis.ts";

export {
  createFlowListWidget,
  type FlowListMarkers,
  type FlowListSelectionEmphasis,
  type FlowListWidgetHandle,
  type FlowListWidgetOptions,
} from "./templates/flow-list.ts";

export {
  createFooterGridWidget,
  type GridMarkers,
  type GridWidgetHandle,
  type GridWidgetOptions,
} from "./templates/grid.ts";

export {
  createVerticalListWidget,
  type VerticalListWidgetHandle,
  type VerticalListWidgetOptions,
} from "./templates/vertical-list.ts";

export {
  createFooterWidget,
  type FooterWidgetContentSource,
  type FooterWidgetFocusState,
  type FooterWidgetFocusVisual,
  type FooterWidgetOptions,
  type FooterWidgetHandle,
} from "./client.ts";

export type {
  FooterWidgetKind,
  FooterWidgetContent,
  FooterRegisterWidgetEvent,
  FooterUpdateWidgetEvent,
  FooterUnregisterWidgetEvent,
  FooterWidthChangedEvent,
  FooterFocusChangedEvent,
  FooterInputEvent,
  FooterMouseEvent,
  FooterUnhandledInputEvent,
  FooterUnhandledMouseEvent,
  FooterWidgetBox,
} from "./types.ts";
