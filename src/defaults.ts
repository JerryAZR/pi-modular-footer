import { execFile } from "node:child_process";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { ExtensionContext, Theme, ThemeColor } from "@earendil-works/pi-coding-agent";

export type DefaultWidgetKey = "cwd" | "git" | "title" | "model";

export type DefaultWidgetDefinition = {
  key: DefaultWidgetKey;
  id: string;
  label: string;
  kind: "flow";
};

export const DEFAULT_WIDGETS: readonly DefaultWidgetDefinition[] = [
  { key: "cwd", id: "modular-footer.cwd", label: "cwd", kind: "flow" },
  { key: "git", id: "modular-footer.git", label: "git state", kind: "flow" },
  { key: "title", id: "modular-footer.title", label: "title", kind: "flow" },
  { key: "model", id: "modular-footer.model", label: "model and thinking", kind: "flow" },
];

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

export function formatTitleWidget(theme: Theme, name: string | undefined): string[] {
  if (!name) return [];
  return [theme.fg("accent", name)];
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
  let text = `${branch}${marker}`;
  if (status) {
    if (status.ahead > 0) text += ` ↑${status.ahead}`;
    if (status.behind > 0) text += ` ↓${status.behind}`;
  }
  return [theme.fg(color, text)];
}

export function renderDefaultWidget(
  key: DefaultWidgetKey,
  theme: Theme,
  ctx: ExtensionContext,
  branch: string | null | undefined,
  gitStatus: GitStatus | undefined,
): string[] {
  switch (key) {
    case "cwd":
      return formatCwdWidget(theme, ctx.cwd);
    case "git":
      return formatGitWidget(theme, branch, gitStatus);
    case "title":
      return formatTitleWidget(theme, ctx.sessionManager?.getSessionName?.());
    case "model":
      return formatModelWidget(
        theme,
        ctx.model?.id,
        ctx.thinkingLevel,
        ctx.model?.reasoning === true,
      );
  }
}
