import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { FooterHost } from "./host.ts";

type ClaimStatus = "pending" | "active" | "stopped";

const CLAIM_PROBE = "modular-footer:claim-probe";
const CLAIM_ACK = "modular-footer:claim-ack";

type ClaimMessage = { token: object };

function asClaimMessage(value: unknown): ClaimMessage | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const token = (value as { token?: unknown }).token;
  return token && typeof token === "object" ? { token } : undefined;
}

/**
 * Ensure a single footer host owns this runtime's shared event bus.
 *
 * Providers call this (or createFooterWidget, which calls it) in their extension
 * factory; the standalone extension entry also calls it. Pi creates a distinct
 * `pi.events` wrapper object per extension even though all wrappers share one
 * underlying bus, so ownership is negotiated with a synchronous probe/ack
 * handshake over the bus rather than by wrapper identity.
 *
 * A stopped claim (previous extension generation after session_shutdown) retires
 * itself when probed and does not ack, allowing the next generation to claim
 * the bus. Normal session switches do not re-run factories, so the same host
 * resumes on the next session_start.
 */
export function installModularFooter(pi: ExtensionAPI): void {
  const token = {};
  let claimed = false;
  const stopAck = pi.events.on(CLAIM_ACK, (data) => {
    const message = asClaimMessage(data);
    if (message?.token === token) claimed = true;
  });
  try {
    pi.events.emit(CLAIM_PROBE, { token });
  } finally {
    stopAck();
  }
  if (claimed) return;

  const host = new FooterHost(pi, { defaults: true });
  let status: ClaimStatus = "pending";
  let retired = false;
  let stopProbe = () => {};
  let offSessionStart = () => {};
  let offSessionShutdown = () => {};

  const retire = () => {
    if (retired) return;
    retired = true;
    stopProbe();
    offSessionStart();
    offSessionShutdown();
    host.retire();
  };

  stopProbe = pi.events.on(CLAIM_PROBE, (data) => {
    const message = asClaimMessage(data);
    if (!message) return;
    if (status === "stopped") {
      retire();
      return;
    }
    try {
      pi.events.emit(CLAIM_ACK, { token: message.token });
    } catch {
      // A stale extension generation may have an inactive event API; if we
      // cannot ack, the probing installer will create a fresh host.
    }
  });

  host.listen();

  offSessionStart = pi.on("session_start", async (_event, ctx) => {
    if (retired) return;
    status = "active";
    host.start(ctx);
  });
  offSessionShutdown = pi.on("session_shutdown", async () => {
    if (retired) return;
    host.shutdown();
    status = "stopped";
  });
}
