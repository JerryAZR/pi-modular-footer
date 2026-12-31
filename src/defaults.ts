import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { colorToOkhsl, okhslColor, type Color } from "@earendil-works/pi-tui";
import type { ExtensionContext, SessionEntry, Theme, ThemeColor } from "@earendil-works/pi-coding-agent";
import type { FooterWidgetKind } from "./types.ts";

export type DefaultWidgetKey = "cwd" | "git" | "context" | "model" | "usage" | "statuses";

export type DefaultWidgetSources = {
  ctx: ExtensionContext;
  theme: Theme;
  branch: string | null | undefined;
  gitStatus: GitStatus | undefined;
  extensionStatuses: ReadonlyMap<string, string> | undefined;
  usageTotals: UsageTotals | undefined;
};

export type DefaultWidgetDefinition = {
  key: DefaultWidgetKey;
  id: string;
  label: string;
  kind: FooterWidgetKind;
  render(sources: DefaultWidgetSources): string[];
};

// Built-in ids are opaque UUIDs like provider ids, so built-in slots are
// identified solely by their semantic key and no id namespace needs reserving.
export const DEFAULT_WIDGETS: readonly DefaultWidgetDefinition[] = [
  {
    key: "cwd",
    id: randomUUID(),
    label: "cwd",
    kind: "flow",
    render: ({ theme, ctx }) => formatCwdWidget(theme, ctx.cwd),
  },
  {
    key: "git",
    id: randomUUID(),
    label: "git state",
    kind: "flow",
    render: ({ theme, branch, gitStatus }) => formatGitWidget(theme, branch, gitStatus),
  },
  {
    key: "model",
    id: randomUUID(),
    label: "model and thinking",
    kind: "flow",
    render: ({ theme, ctx }) =>
      formatModelWidget(
        theme,
        ctx.model?.id,
        ctx.thinkingLevel,
        ctx.model?.reasoning === true,
      ),
  },
  {
    key: "context",
    id: randomUUID(),
    label: "context",
    kind: "flow",
    render: ({ theme, ctx }) =>
      formatContextWidget(
        theme,
        typeof ctx.getContextUsage === "function" ? ctx.getContextUsage() : undefined,
        ctx.model?.contextWindow,
      ),
  },
  {
    key: "usage",
    id: randomUUID(),
    label: "session usage",
    kind: "flow",
    render: ({ theme, usageTotals }) => formatUsageWidget(theme, usageTotals),
  },
  {
    key: "statuses",
    id: randomUUID(),
    label: "extension statuses",
    kind: "dedicated",
    render: ({ extensionStatuses }) => formatStatusesWidget(extensionStatuses),
  },
];

const CONTEXT_BAR_WIDTH = 10;
const GIT_BRANCH_ICON = "⎇";

export type ThinkingColorToken =
  | "thinkingOff"
  | "thinkingMinimal"
  | "thinkingLow"
  | "thinkingMedium"
  | "thinkingHigh"
  | "thinkingXhigh"
  | "thinkingMax";

export function thinkingColorFor(level: string | undefined): ThinkingColorToken {
  switch (level) {
    case "minimal":
      return "thinkingMinimal";
    case "low":
      return "thinkingLow";
    case "medium":
      return "thinkingMedium";
    case "high":
      return "thinkingHigh";
    case "xhigh":
      return "thinkingXhigh";
    case "max":
      return "thinkingMax";
    case "off":
    default:
      return "thinkingOff";
  }
}

export type GitStatus = {
  dirty: boolean;
  conflicted: boolean;
  ahead: number;
  behind: number;
};

export type GitStatusReader = (
  cwd: string,
  callback: (status: GitStatus | undefined) => void,
) => void;

export function parseGitStatus(output: string): GitStatus {
  let dirty = false;
  let conflicted = false;
  let ahead = 0;
  let behind = 0;

  for (const line of output.split(/\r?\n/)) {
    if (line.startsWith("# branch.ab ")) {
      const match = /\+(\d+)\s+-(\d+)/.exec(line);
      if (match) {
        ahead = Number(match[1]);
        behind = Number(match[2]);
      }
      continue;
    }
    if (line.startsWith("u ")) {
      conflicted = true;
      dirty = true;
      continue;
    }
    if (line.startsWith("? ") || line.startsWith("1 ") || line.startsWith("2 ")) {
      dirty = true;
    }
  }

  return { dirty, conflicted, ahead, behind };
}

export const readGitStatus: GitStatusReader = (cwd, callback) => {
  execFile(
    "git",
    ["--no-optional-locks", "status", "--porcelain=v2", "--branch"],
    {
      cwd,
      encoding: "utf8",
      timeout: 5000,
      maxBuffer: 1024 * 1024,
      windowsHide: true,
    },
    (error, stdout) => {
      callback(error ? undefined : parseGitStatus(stdout));
    },
  );
};

export function formatCwdForFooter(cwd: string, home: string | undefined): string {
  if (!home) return cwd;
  const resolvedCwd = resolve(cwd);
  const resolvedHome = resolve(home);
  const relativeToHome = relative(resolvedHome, resolvedCwd);
  const isInsideHome =
    relativeToHome === "" ||
    (relativeToHome !== ".." &&
      !relativeToHome.startsWith(`..${sep}`) &&
      !isAbsolute(relativeToHome));
  if (!isInsideHome) return cwd;
  return relativeToHome === "" ? "~" : `~${sep}${relativeToHome}`;
}

export function formatCwdWidget(theme: Theme, cwd: string | undefined): string[] {
  if (!cwd) return [];
  const home = process.env.HOME || process.env.USERPROFILE;
  return [theme.fg("muted", formatCwdForFooter(cwd, home))];
}

export type ContextUsageLike = {
  tokens?: number | null;
  contextWindow?: number;
  percent?: number | null;
};

export function formatTokenCount(count: number): string {
  if (!Number.isFinite(count) || count < 0) return "?";
  if (count < 1000) return String(Math.round(count));
  const units = [
    { size: 1_000_000_000, suffix: "B" },
    { size: 1_000_000, suffix: "M" },
    { size: 1_000, suffix: "K" },
  ] as const;
  for (const unit of units) {
    if (count < unit.size) continue;
    const amount = count / unit.size;
    const rounded = amount >= 100 ? Math.round(amount) : Math.round(amount * 10) / 10;
    const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
    return `${text}${unit.suffix}`;
  }
  return String(Math.round(count));
}

type ThresholdColor = "success" | "warning" | "error";

function boostedBarColor(theme: Theme, token: ThresholdColor): Color {
  const base = theme.colors[token];
  const { h, s, l } = colorToOkhsl(base);
  if (theme.appearance === "light") {
    return okhslColor(h, Math.min(1, s + 0.2), Math.max(0.25, l - 0.14));
  }
  return okhslColor(h, Math.min(1, s + 0.22), Math.min(0.9, l + 0.1));
}

export function formatContextWidget(
  theme: Theme,
  usage: ContextUsageLike | undefined,
  fallbackContextWindow: number | undefined,
): string[] {
  const contextWindow = usage?.contextWindow ?? fallbackContextWindow ?? 0;
  if (!Number.isFinite(contextWindow) || contextWindow <= 0) return [];

  const label = theme.fg("dim", "context:");
  const capacity = formatTokenCount(contextWindow);
  const percent = usage?.percent;
  if (percent === null || percent === undefined || !Number.isFinite(percent)) {
    return [
      `${label} ${theme.fg("dim", "━".repeat(CONTEXT_BAR_WIDTH))} ${theme.fg("muted", `?/${capacity}`)}`,
    ];
  }

  const clamped = Math.max(0, Math.min(100, percent));
  const filled = Math.max(
    0,
    Math.min(CONTEXT_BAR_WIDTH, Math.round((clamped / 100) * CONTEXT_BAR_WIDTH)),
  );
  const color: ThresholdColor = percent > 75 ? "error" : percent >= 50 ? "warning" : "success";
  const fillColor = boostedBarColor(theme, color);
  const filledPart =
    filled > 0
      ? theme.style("━".repeat(filled), { fg: fillColor, bold: true })
      : "";
  const bar =
    filledPart + theme.fg("dim", "━".repeat(CONTEXT_BAR_WIDTH - filled));
  const used = formatTokenCount(usage?.tokens ?? Number.NaN);
  const value = `${Math.round(percent)}%`;
  return [
    `${label} ${bar} ${theme.style(value, { fg: fillColor })} ${theme.fg("muted", `${used}/${capacity}`)}`,
  ];
}

export function formatModelWidget(
  theme: Theme,
  modelId: string | undefined,
  thinkingLevel: string | undefined,
  reasoning: boolean,
): string[] {
  if (!modelId) return [];
  const color = thinkingColorFor(reasoning ? thinkingLevel : undefined);
  const modelPart = theme.fg(color, modelId);
  if (!reasoning) return [modelPart];

  const level = thinkingLevel ?? "off";
  const levelLabel = level === "off" ? "thinking off" : level;
  return [
    `${modelPart}${theme.fg("dim", " • ")}${theme.fg(thinkingColorFor(level), levelLabel)}`,
  ];
}

export function formatGitWidget(
  theme: Theme,
  branch: string | null | undefined,
  status: GitStatus | undefined,
): string[] {
  if (!branch) return [];
  const detached = branch === "detached";
  const conflicted = status?.conflicted === true;
  const dirty = status?.dirty === true;

  let color: ThemeColor;
  if (conflicted) color = "error";
  else if (detached || dirty) color = "warning";
  else if (status) color = "success";
  else color = "muted";

  const marker = conflicted ? "!" : dirty ? "*" : "";
  let text = `${GIT_BRANCH_ICON} ${branch}${marker}`;
  if (status) {
    if (status.ahead > 0) text += ` ↑${status.ahead}`;
    if (status.behind > 0) text += ` ↓${status.behind}`;
  }
  return [theme.fg(color, text)];
}

export function sanitizeStatusText(text: string): string {
  return text.replace(/[\r\n\t]/g, " ").replace(/ +/g, " ").trim();
}

export function formatStatusesWidget(
  statuses: ReadonlyMap<string, string> | undefined,
): string[] {
  if (!statuses || statuses.size === 0) return [];
  const parts = [...statuses.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([, text]) => sanitizeStatusText(text))
    .filter((text) => text.length > 0);
  return parts.length > 0 ? [parts.join(" ")] : [];
}

export type UsageTotals = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cacheHitRate?: number;
};

type UsageLike = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
};

export function computeUsageTotals(entries: readonly SessionEntry[]): UsageTotals {
  let input = 0;
  let output = 0;
  let cacheRead = 0;
  let cacheWrite = 0;
  let latestCacheHitRate: number | undefined;

  const add = (usage: UsageLike) => {
    input += usage.input;
    output += usage.output;
    cacheRead += usage.cacheRead;
    cacheWrite += usage.cacheWrite;
  };

  for (const entry of entries) {
    if (entry.type === "usage") {
      add(entry.usage);
    } else if (entry.type === "message" && entry.message.role === "assistant") {
      const usage = entry.message.usage;
      add(usage);
      const promptTokens = usage.input + usage.cacheRead + usage.cacheWrite;
      latestCacheHitRate =
        promptTokens > 0 ? (usage.cacheRead / promptTokens) * 100 : undefined;
    } else if (
      entry.type === "message" &&
      entry.message.role === "toolResult" &&
      entry.message.usage
    ) {
      add(entry.message.usage);
    } else if (entry.type === "branch_summary" || entry.type === "compaction") {
      if (entry.usage) add(entry.usage);
    }
  }

  return { input, output, cacheRead, cacheWrite, cacheHitRate: latestCacheHitRate };
}

export function formatUsageWidget(
  theme: Theme,
  totals: UsageTotals | undefined,
): string[] {
  if (!totals) return [];
  const parts: string[] = [];
  if (totals.input > 0) parts.push(`↑${formatTokenCount(totals.input)}`);
  if (totals.output > 0) parts.push(`↓${formatTokenCount(totals.output)}`);
  if (totals.cacheRead > 0) parts.push(`R${formatTokenCount(totals.cacheRead)}`);
  if (
    (totals.cacheRead > 0 || totals.cacheWrite > 0) &&
    totals.cacheHitRate !== undefined
  ) {
    parts.push(`CH${totals.cacheHitRate.toFixed(1)}%`);
  }
  return parts.length > 0 ? [theme.fg("muted", parts.join(" "))] : [];
}
