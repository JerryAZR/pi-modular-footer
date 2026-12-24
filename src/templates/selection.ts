import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { FooterWidgetHandle } from "../client.ts";

export type SelectionKey<T> = (item: T, index: number) => string | number;
export type SelectionChangeHandler<T> = (item: T, index: number, ctx: ExtensionContext) => void;

export type ListWidgetHandle<T> = {
  readonly id: string;
  getItems(): readonly T[];
  setItems(items: readonly T[]): void;
  getSelected(): T | undefined;
  getSelectedIndex(): number;
  /** Programmatically select by index. Returns false if out of range. */
  selectIndex(index: number): boolean;
  /** Programmatically select by key (requires the `key` option). Returns false if not found. */
  selectKey(key: string | number): boolean;
  /** Re-render after mutating items in place. */
  refresh(): void;
  /** The active session context, or undefined outside an active session / after dispose. */
  getContext(): ExtensionContext | undefined;
  dispose(): void;
};

export type ListSelection<T> = {
  getItems(): readonly T[];
  getSelected(): T | undefined;
  getSelectedIndex(): number;
  setItems(nextItems: readonly T[]): { selectionChanged: boolean };
  selectIndex(
    index: number,
    ctx: ExtensionContext | undefined,
    refresh: () => void,
  ): boolean;
  selectKey(
    key: string | number,
    ctx: ExtensionContext | undefined,
    refresh: () => void,
  ): boolean;
  notifySelectionChange(ctx: ExtensionContext | undefined): void;
};

/**
 * Shared selection behavior for list-like templates: keyed preservation across
 * setItems, hidden selection while unfocused (the caller renders it), programmatic
 * selection, and selection-change notifications carrying the active session ctx.
 */
export function createListSelection<T>(options: {
  items?: readonly T[];
  key?: SelectionKey<T>;
  onSelectionChange?: SelectionChangeHandler<T>;
}): ListSelection<T> {
  let items: readonly T[] = options.items ? [...options.items] : [];
  let selectedIndex = items.length > 0 ? 0 : -1;
  const keyOption = options.key;

  const tokenOf = (item: T, index: number): string | number =>
    keyOption ? keyOption(item, index) : index;

  const notify = (ctx: ExtensionContext | undefined): void => {
    if (!ctx || selectedIndex < 0 || selectedIndex >= items.length) return;
    options.onSelectionChange?.(items[selectedIndex] as T, selectedIndex, ctx);
  };

  const selectIndex = (
    index: number,
    ctx: ExtensionContext | undefined,
    refresh: () => void,
  ): boolean => {
    if (index < 0 || index >= items.length) return false;
    if (index === selectedIndex) return true;
    selectedIndex = index;
    refresh();
    notify(ctx);
    return true;
  };

  return {
    getItems() {
      return items;
    },
    getSelected() {
      return selectedIndex >= 0 && selectedIndex < items.length
        ? items[selectedIndex]
        : undefined;
    },
    getSelectedIndex() {
      return selectedIndex;
    },
    setItems(nextItems) {
      const previousIndex = selectedIndex;
      const hadPrevious = previousIndex >= 0 && previousIndex < items.length;
      const previousToken = hadPrevious
        ? tokenOf(items[previousIndex] as T, previousIndex)
        : undefined;

      items = [...nextItems];
      if (items.length === 0) {
        selectedIndex = -1;
      } else if (hadPrevious && keyOption) {
        const found = items.findIndex((item, index) => keyOption(item, index) === previousToken);
        selectedIndex = found >= 0 ? found : Math.min(Math.max(previousIndex, 0), items.length - 1);
      } else {
        selectedIndex = Math.min(Math.max(previousIndex, 0), items.length - 1);
      }

      const nextExists = selectedIndex >= 0 && selectedIndex < items.length;
      const nextToken = nextExists ? tokenOf(items[selectedIndex] as T, selectedIndex) : undefined;
      return { selectionChanged: nextExists && nextToken !== previousToken };
    },
    selectIndex,
    selectKey(key, ctx, refresh) {
      if (!keyOption) return false;
      const index = items.findIndex((item, index) => keyOption(item, index) === key);
      return index >= 0 ? selectIndex(index, ctx, refresh) : false;
    },
    notifySelectionChange: notify,
  };
}

export function createListWidgetHandle<T>(
  widget: FooterWidgetHandle,
  selection: ListSelection<T>,
): ListWidgetHandle<T> {
  let focusable = selection.getItems().length > 0;

  return {
    get id() {
      return widget.id;
    },
    getItems() {
      return selection.getItems();
    },
    setItems(nextItems) {
      const { selectionChanged } = selection.setItems(nextItems);
      const nextFocusable = selection.getItems().length > 0;
      if (nextFocusable !== focusable) {
        focusable = nextFocusable;
        widget.setFocusable(focusable);
      }
      widget.refresh();
      if (selectionChanged) selection.notifySelectionChange(widget.getContext());
    },
    getSelected() {
      return selection.getSelected();
    },
    getSelectedIndex() {
      return selection.getSelectedIndex();
    },
    selectIndex(index) {
      return selection.selectIndex(index, widget.getContext(), () => widget.refresh());
    },
    selectKey(key) {
      return selection.selectKey(key, widget.getContext(), () => widget.refresh());
    },
    refresh() {
      widget.refresh();
    },
    getContext() {
      return widget.getContext();
    },
    dispose() {
      widget.dispose();
    },
  };
}
