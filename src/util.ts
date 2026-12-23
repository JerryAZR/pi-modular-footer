/** Shared internal helpers for normalizing pushed content and untrusted payloads. */

export function singleLine(text: string): string {
  return text.replace(/[\r\n]+/g, " ");
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
