/**
 * Event-bus channels for the modular footer host.
 *
 * Incoming channels are listened to by the host:
 *   - register-widget / unregister-widget / update-widget
 *   - unhandled-input (synchronous decline while the footer has keyboard focus)
 *   - unhandled-mouse (reserved)
 *
 * Outgoing channels are emitted by the host:
 *   - width-changed (dedicated widgets only)
 *   - focus-changed
 *   - input
 *   - mouse (reserved)
 */

export const MODULAR_FOOTER_REGISTER_WIDGET = "modular-footer:register-widget";
export const MODULAR_FOOTER_UNREGISTER_WIDGET = "modular-footer:unregister-widget";
export const MODULAR_FOOTER_UPDATE_WIDGET = "modular-footer:update-widget";

export const MODULAR_FOOTER_WIDTH_CHANGED = "modular-footer:width-changed";
export const MODULAR_FOOTER_FOCUS_CHANGED = "modular-footer:focus-changed";
export const MODULAR_FOOTER_INPUT = "modular-footer:input";
export const MODULAR_FOOTER_MOUSE = "modular-footer:mouse";

export const MODULAR_FOOTER_UNHANDLED_INPUT = "modular-footer:unhandled-input";
export const MODULAR_FOOTER_UNHANDLED_MOUSE = "modular-footer:unhandled-mouse";
