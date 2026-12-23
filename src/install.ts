import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { FooterHost } from "./host.ts";

type ClaimStatus = "pending" | "active" | "stopped";
type Claim = { status: ClaimStatus; host: FooterHost };

const CLAIMS_KEY = Symbol.for("pi-modular-footer.host-claims");

function getClaims(): WeakMap<object, Claim> {
  const globals = globalThis as Record<PropertyKey, unknown>;
  let claims = globals[CLAIMS_KEY] as WeakMap<object, Claim> | undefined;
  if (!claims) {
    claims = new WeakMap<object, Claim>();
    globals[CLAIMS_KEY] = claims;
  }
  return claims;
}

/**
 * Ensure a single footer host owns this runtime's shared event bus.
 *
 * Providers call this (or createFooterWidget, which calls it) in their extension
 * factory; the standalone extension entry also calls it. Multiple module copies
 * and multiple providers sharing the same pi.events bus claim exactly one host.
 * A stopped claim (previous extension generation after session_shutdown) is
 * retired and replaced on the next install, which handles /reload.
 */
export function installModularFooter(pi: ExtensionAPI): void {
  const bus = pi.events as unknown as object;
  const claims = getClaims();
  const existing = claims.get(bus);
  if (existing && existing.status !== "stopped") return;

  existing?.host.retire();

  const host = new FooterHost(pi);
  const claim: Claim = { status: "pending", host };
  claims.set(bus, claim);
  host.listen();

  pi.on("session_start", async (_event, ctx) => {
    claim.status = "active";
    host.start(ctx);
  });
  pi.on("session_shutdown", async () => {
    host.shutdown();
    claim.status = "stopped";
  });
}
