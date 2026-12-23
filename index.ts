/**
 * pi-modular-footer — modular footer host extension.
 *
 * Owns ctx.ui.setFooter() and hosts widgets contributed by other extensions
 * over the shared event bus. See src/api.ts and docs/ for the contract.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { installModularFooter } from "./src/install.ts";

export default function (pi: ExtensionAPI): void {
  installModularFooter(pi);
}
