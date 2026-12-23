import { Editor, matchesKey } from "@earendil-works/pi-tui";
import type { Component } from "@earendil-works/pi-tui";

export type FocusedComposer = {
  getText(): string;
  isShowingAutocomplete?: () => boolean;
};

/**
 * Identify the focused composer using public editor state.
 * Default/custom editors that extend pi-tui's Editor match directly; other
 * EditorComponent implementations match structurally when their text matches
 * the extension API's current editor text.
 */
export function resolveFocusedComposer(
  focused: Component | null | undefined,
  editorText: string,
): FocusedComposer | undefined {
  if (!focused) return undefined;
  if (focused instanceof Editor) return focused as unknown as FocusedComposer;
  const candidate = focused as unknown as {
    handleInput?: unknown;
    getText?: unknown;
    setText?: unknown;
    getExpandedText?: () => string;
    isShowingAutocomplete?: () => boolean;
  };
  if (
    typeof candidate.handleInput !== "function" ||
    typeof candidate.getText !== "function" ||
    typeof candidate.setText !== "function"
  ) {
    return undefined;
  }
  const text =
    typeof candidate.getExpandedText === "function"
      ? candidate.getExpandedText()
      : (candidate.getText as () => string)();
  if (text !== editorText) return undefined;
  return candidate as FocusedComposer;
}

/**
 * Footer focus entry keys while the composer is focused:
 *   - Alt+Down always
 *   - plain Down only as a conservative public-state heuristic: the composer
 *     is empty and no autocomplete menu is open (so Down has nowhere to go).
 */
export function isComposerFocusEntryKey(data: string, composer: FocusedComposer): boolean {
  if (matchesKey(data, "alt+down")) return true;
  if (!matchesKey(data, "down")) return false;
  if (composer.isShowingAutocomplete?.()) return false;
  return composer.getText() === "";
}
