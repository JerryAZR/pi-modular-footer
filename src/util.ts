/** Shared internal helpers for normalizing pushed content and untrusted payloads. */

export function singleLine(text: string): string {
  return text.replace(/[\r\n]+/g, " ");
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export type EventEmitterLike = {
  emit(channel: string, payload: unknown): void;
};

/** Emit without letting an inactive/stale extension event API break the caller. */
export function tryEmit(events: EventEmitterLike, channel: string, payload: unknown): boolean {
  try {
    events.emit(channel, payload);
    return true;
  } catch {
    return false;
  }
}
