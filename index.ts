/**
 * pi-modular-footer — modular footer host extension.
 *
 * Owns ctx.ui.setFooter() and hosts widgets contributed by other extensions
 * over the shared event bus. See src/api.ts and README.md for the contract.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { FooterHost } from "./src/host.ts";

export default function (pi: ExtensionAPI): void {
  const host = new FooterHost(pi);
  host.listen();

  pi.on("session_start", async (_event, ctx) => {
    host.start(ctx);
  });

  pi.on("session_shutdown", async () => {
    host.shutdown();
  });
}
