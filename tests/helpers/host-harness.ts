import { FooterHost } from "../../src/host.ts";
import {
  MODULAR_FOOTER_REGISTER_WIDGET,
} from "../../src/events.ts";

export class FakeEvents {
  private listeners = new Map<string, Set<(data: unknown) => void>>();

  on(channel: string, handler: (data: unknown) => void): () => void {
    let set = this.listeners.get(channel);
    if (!set) {
      set = new Set();
      this.listeners.set(channel, set);
    }
    set.add(handler);
    return () => set!.delete(handler);
  }

  emit(channel: string, data: unknown): void {
    for (const handler of [...(this.listeners.get(channel) ?? [])]) handler(data);
  }

  listenerCount(channel: string): number {
    return this.listeners.get(channel)?.size ?? 0;
  }
}

/** Distinct per-extension wrapper over one shared event bus, matching real pi. */
export function wrapEvents(events: FakeEvents) {
  return {
    emit(channel: string, data: unknown) {
      events.emit(channel, data);
    },
    on(channel: string, handler: (data: unknown) => void) {
      return events.on(channel, handler);
    },
  };
}

export type FakeComposer = {
  handleInput(data: string): void;
  getText(): string;
  setText(text: string): void;
  getExpandedText(): string;
  getLines(): string[];
  getCursor(): { line: number; col: number };
  isShowingAutocomplete(): boolean;
  setAutocomplete(open: boolean): void;
};

export function makeComposer(options: { text?: string; autocomplete?: boolean } = {}): FakeComposer {
  let text = options.text ?? "";
  let autocomplete = options.autocomplete ?? false;
  return {
    handleInput() {},
    getText: () => text,
    setText(next) {
      text = next;
    },
    getExpandedText: () => text,
    getLines: () => text.split("\n"),
    getCursor() {
      const lines = text.split("\n");
      const line = lines.length - 1;
      return { line, col: (lines[line] ?? "").length };
    },
    isShowingAutocomplete: () => autocomplete,
    setAutocomplete(open) {
      autocomplete = open;
    },
  };
}

export const KEYS = {
  down: "\x1b[B",
  up: "\x1b[A",
  left: "\x1b[D",
  right: "\x1b[C",
  downRelease: "\x1b[1;1:3B",
  rightRelease: "\x1b[1;1:3C",
  altDown: "\x1bn",
  escape: "\x1b",
  tab: "\t",
  space: " ",
} as const;

const wait = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

export function setupHarness(options: { composer?: FakeComposer } = {}) {
  const events = new FakeEvents();
  const notifications: Array<[string, string]> = [];
  const composer = options.composer ?? makeComposer();
  let focusedComponent: unknown = composer;
  let footer:
    | { render(width: number): string[]; invalidate?(): void; dispose?(): void }
    | undefined;
  let footerSetCalls = 0;
  let terminalInputHandler:
    | ((data: string) => { consume?: boolean; data?: string } | undefined)
    | undefined;
  const theme = { fg: (_color: string, text: string) => text };
  const tui: any = {
    requestRender() {},
    getFocusedComponent() {
      return focusedComponent;
    },
  };
  const ctx: any = {
    hasUI: true,
    ui: {
      theme,
      notify(message: string, type: string) {
        notifications.push([message, type]);
      },
      setFooter(factory: any) {
        footerSetCalls++;
        footer = factory ? factory(tui, theme, { onBranchChange: () => () => {} }) : undefined;
      },
      onTerminalInput(handler: any) {
        terminalInputHandler = handler;
        return () => {
          if (terminalInputHandler === handler) terminalInputHandler = undefined;
        };
      },
      getEditorText() {
        return composer.getExpandedText();
      },
    },
  };

  const host = new FooterHost({ events } as any);
  host.listen();
  host.start(ctx);

  return {
    events,
    host,
    ctx,
    tui,
    composer,
    notifications,
    wait,
    get footer() {
      return footer;
    },
    get footerSetCalls() {
      return footerSetCalls;
    },
    get terminalInputHandler() {
      return terminalInputHandler;
    },
    send(data: string) {
      return terminalInputHandler?.(data);
    },
    focusedWidget(): string | undefined {
      return (host as any).focusedWidgetId;
    },
    render(width = 80) {
      return footer!.render(width);
    },
    register(payload: unknown) {
      events.emit(MODULAR_FOOTER_REGISTER_WIDGET, payload);
    },
    setFocusedComponent(component: unknown) {
      focusedComponent = component;
    },
  };
}
