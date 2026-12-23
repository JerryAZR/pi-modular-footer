import type { FooterWidgetContent } from "./types.ts";

export type Emphasis = "none" | "bold" | "inverse";

const SGR_RE = /\x1b\[([0-9;]*)m/g;

type EmphasisSpec = {
  on: string;
  off: string;
  resets: readonly number[];
};

const EMPHASIS: Record<Exclude<Emphasis, "none">, EmphasisSpec> = {
  bold: { on: "\x1b[1m", off: "\x1b[22m", resets: [0, 22] },
  inverse: { on: "\x1b[7m", off: "\x1b[27m", resets: [0, 27] },
};

function resetsEmphasis(params: string, resetCodes: readonly number[]): boolean {
  if (params === "") return true;
  return params.split(";").some((part) => {
    const code = Number(part);
    return resetCodes.includes(code);
  });
}

function applySpec(line: string, spec: EmphasisSpec): string {
  return `${spec.on}${line.replace(SGR_RE, (match: string, params: string) =>
    resetsEmphasis(params, spec.resets) ? `${match}${spec.on}` : match,
  )}${spec.off}`;
}

/**
 * Apply width-stable ANSI emphasis to one rendered line.
 * Bold uses SGR 1/22; inverse uses SGR 7/27. Both are re-applied after embedded
 * SGR resets that would clear the attribute. "none" returns the line unchanged.
 */
export function emphasizeLine(line: string, emphasis: Emphasis): string {
  if (emphasis === "none") return line;
  return applySpec(line, EMPHASIS[emphasis]);
}

/** Apply width-stable ANSI emphasis to rendered lines. */
export function emphasizeLines(
  lines: FooterWidgetContent,
  emphasis: Emphasis,
): FooterWidgetContent {
  if (emphasis === "none") return lines;
  return lines.map((line) => emphasizeLine(line, emphasis));
}
