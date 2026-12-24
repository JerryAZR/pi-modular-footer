import type {
  ExtensionAPI,
  ExtensionContext,
  ReadonlyFooterDataProvider,
  Theme,
} from "@earendil-works/pi-coding-agent";
import {
  computeUsageTotals,
  DEFAULT_WIDGETS,
  readGitStatus,
  type DefaultWidgetDefinition,
  type GitStatus,
  type GitStatusReader,
  type UsageTotals,
} from "./defaults.ts";

export type DefaultWidgetControllerOptions = {
  /** Injectable git status reader for tests. */
  readGitStatus?: GitStatusReader;
  /** Insert/update a default widget; return true when its content changed. */
  upsert(definition: DefaultWidgetDefinition, content: string[]): boolean;
  /** Schedule a host redraw. */
  invalidate(): void;
  /** Current footer theme, when a footer is attached. */
  getTheme(): Theme | undefined;
};

/**
 * Internal runtime for the host's built-in default widgets.
 *
 * Defaults are ordinary non-focusable registry entries; this controller only
 * gathers their data sources, caches session usage totals, refreshes git status,
 * and wires lifecycle events. It is not a public extension seam.
 */
export class DefaultWidgetController {
  private readonly pi: ExtensionAPI;
  private readonly readGitStatus: GitStatusReader;
  private readonly upsert: DefaultWidgetControllerOptions["upsert"];
  private readonly invalidate: DefaultWidgetControllerOptions["invalidate"];
  private readonly getTheme: DefaultWidgetControllerOptions["getTheme"];
  private lifecycleUnsubscribers: Array<() => void> = [];
  private branchUnsubscribe?: () => void;
  private gitStatus?: GitStatus;
  private usageCache?: {
    sessionManager: ExtensionContext["sessionManager"];
    sessionId: string;
    leafId: string | null;
    totals: UsageTotals;
  };
  private gitStatusRunning = false;
  private gitStatusPending = false;
  private sessionGeneration = 0;
  private ctx?: ExtensionContext;
  private footerData?: ReadonlyFooterDataProvider;
  private listening = false;

  constructor(pi: ExtensionAPI, options: DefaultWidgetControllerOptions) {
    this.pi = pi;
    this.readGitStatus = options.readGitStatus ?? readGitStatus;
    this.upsert = options.upsert;
    this.invalidate = options.invalidate;
    this.getTheme = options.getTheme;
  }

  listen(): void {
    if (this.listening) return;
    this.listening = true;

    const collect = (off: (() => void) | void) => {
      if (typeof off === "function") this.lifecycleUnsubscribers.push(off);
    };
    const refreshState = (_event: unknown, ctx?: ExtensionContext) => {
      if (ctx) this.ctx = ctx;
      this.sync(true);
    };
    const refreshActivity = (_event: unknown, ctx?: ExtensionContext) => {
      if (ctx) this.ctx = ctx;
      this.sync(true);
      this.refreshGitStatus();
    };

    collect(this.pi.on("model_select", refreshState));
    collect(this.pi.on("thinking_level_select", refreshState));
    collect(this.pi.on("message_end", refreshState));
    collect(this.pi.on("session_compact", refreshState));
    collect(this.pi.on("session_tree", refreshState));
    collect(this.pi.on("tool_result", refreshActivity));
    collect(this.pi.on("turn_end", refreshActivity));
    collect(this.pi.on("agent_end", refreshActivity));
    collect(this.pi.on("user_bash", refreshActivity));
  }

  start(ctx: ExtensionContext): void {
    this.detachBranchWatcher();
    this.sessionGeneration++;
    this.gitStatus = undefined;
    this.usageCache = undefined;
    this.gitStatusRunning = false;
    this.gitStatusPending = false;
    this.footerData = undefined;
    this.ctx = ctx;
    this.sync(false);
  }

  attachFooter(footerData: ReadonlyFooterDataProvider): void {
    this.detachBranchWatcher();
    this.footerData = footerData;
    if (footerData && typeof footerData.onBranchChange === "function") {
      const off = footerData.onBranchChange(() => {
        this.gitStatus = undefined;
        this.sync(false);
        this.refreshGitStatus();
        this.invalidate();
      });
      if (typeof off === "function") this.branchUnsubscribe = off;
    }
    this.sync(false);
    this.refreshGitStatus();
  }

  detachFooter(): void {
    this.detachBranchWatcher();
    this.sessionGeneration++;
    this.footerData = undefined;
    this.gitStatus = undefined;
    this.usageCache = undefined;
    this.gitStatusRunning = false;
    this.gitStatusPending = false;
  }

  shutdown(): void {
    this.detachFooter();
    this.ctx = undefined;
  }

  retire(): void {
    this.detachFooter();
    this.ctx = undefined;
    for (const unsubscribe of this.lifecycleUnsubscribers) unsubscribe();
    this.lifecycleUnsubscribers = [];
    this.listening = false;
  }

  sync(invalidate: boolean): void {
    if (!this.ctx) return;
    const theme = this.getTheme();
    if (!theme) return;
    const sources = {
      ctx: this.ctx,
      theme,
      branch: this.footerData?.getGitBranch?.(),
      gitStatus: this.gitStatus,
      extensionStatuses: this.footerData?.getExtensionStatuses?.(),
      usageTotals: this.readUsageTotals(),
    };
    let changed = false;
    for (const definition of DEFAULT_WIDGETS) {
      if (this.upsert(definition, definition.render(sources))) changed = true;
    }
    if (changed && invalidate) this.invalidate();
  }

  private readUsageTotals(): UsageTotals | undefined {
    const sessionManager = this.ctx?.sessionManager;
    if (!sessionManager) return undefined;
    const sessionId = sessionManager.getSessionId();
    const leafId = sessionManager.getLeafId();
    const cached = this.usageCache;
    if (
      cached &&
      cached.sessionManager === sessionManager &&
      cached.sessionId === sessionId &&
      cached.leafId === leafId
    ) {
      return cached.totals;
    }
    const totals = computeUsageTotals(sessionManager.getEntries());
    this.usageCache = { sessionManager, sessionId, leafId, totals };
    return totals;
  }

  private refreshGitStatus(): void {
    const cwd = this.ctx?.cwd;
    const branch = this.footerData?.getGitBranch?.();
    if (!cwd || !branch) {
      if (this.gitStatus !== undefined) {
        this.gitStatus = undefined;
        this.sync(true);
      }
      return;
    }
    if (this.gitStatusRunning) {
      this.gitStatusPending = true;
      return;
    }
    const generation = this.sessionGeneration;
    const expectedCwd = cwd;
    const expectedBranch = branch;
    this.gitStatusRunning = true;
    this.readGitStatus(cwd, (status) => {
      if (generation !== this.sessionGeneration) return;
      this.gitStatusRunning = false;
      if (
        this.ctx?.cwd === expectedCwd &&
        this.footerData?.getGitBranch?.() === expectedBranch
      ) {
        this.gitStatus = status;
        this.sync(true);
      }
      if (this.gitStatusPending) {
        this.gitStatusPending = false;
        this.refreshGitStatus();
      }
    });
  }

  private detachBranchWatcher(): void {
    this.branchUnsubscribe?.();
    this.branchUnsubscribe = undefined;
  }
}
