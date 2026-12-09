import { isValidElement, type ComponentProps, type ReactElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { NetEvent } from "../../client/src/apps/picturechat/net";
import { attachKeyboard } from "../../client/src/input/keyboard";
import type { System } from "../../client/src/os/System";
import { MenuSurface } from "../../client/src/ui/MenuSurface";
import { People } from "../../client/src/ui/People";
import PeoplePanel from "../../client/src/ui/PeoplePanel";

const me = { id: "alice001", nickname: "Alice", color: 1 };
const other = { id: "bob00001", nickname: "Bob", color: 2 };
const listeners = new Set<(event: NetEvent) => void>();
const net = {
  me, members: [me, other], room: 0, report: vi.fn(), isMuted: () => false,
  on(listener: (event: NetEvent) => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
};
vi.mock("../../client/src/apps/picturechat/session", () => ({ currentNet: () => net }));
vi.mock("../../client/src/os/System", () => ({ system: { subscribe: () => () => {} } }));

// Keep separate hook state for the launcher and the lazy panel, without a DOM.
let launcherStates: unknown[];
let panelStates: unknown[];
let states: unknown[];
let effects: (() => void | (() => void))[];
let cleanups: (() => void)[];
let index: number;
vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useReducer: () => [0, () => {}],
  useRef: (current: unknown) => ({ current }),
  useEffect: (effect: () => void | (() => void)) => { effects.push(effect); },
  useLayoutEffect: () => {},
  useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot(),
  useState: (initial: unknown) => {
    const componentStates = states;
    const i = index++;
    if (!(i in componentStates)) componentStates[i] = typeof initial === "function" ? initial() : initial;
    return [componentStates[i], (next: unknown) => {
      componentStates[i] = typeof next === "function" ? next(componentStates[i]) : next;
    }];
  },
}));

type Element = ReactElement<{ children?: unknown; onClick?: () => void; onKeyDown?: (e: Event) => void; disabled?: boolean }>;
type Launcher = ReactElement<{ onEnter(): void; children(open: boolean, back: () => void): unknown }>;
type PanelElement = ReactElement<ComponentProps<typeof PeoplePanel>, typeof PeoplePanel>;

function render(component: () => ReactElement | null, componentStates: unknown[]) {
  states = componentStates;
  index = 0;
  effects = [];
  return component() as Element;
}

function renderLauncher() {
  return render(People, launcherStates) as Launcher;
}

function panelElement(launcher: Launcher) {
  const panel = launcher.props.children(true, () => {});
  return isValidElement(panel) && panel.type === PeoplePanel ? panel as PanelElement : undefined;
}

function renderPanel(launcher = renderLauncher()) {
  const panel = panelElement(launcher)!;
  return render(() => panel.type(panel.props), panelStates);
}

function mountEffects() {
  for (const effect of effects) {
    const cleanup = effect();
    if (cleanup) cleanups.push(cleanup);
  }
}

function button(label: string, node: unknown = renderPanel()): Element | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = button(label, child ?? null);
      if (found) return found;
    }
  } else if (node && typeof node === "object" && "props" in node) {
    const element = node as Element;
    if (element.type === "button" && element.props.children === label) return element;
    return button(label, element.props.children ?? null);
  }
}

beforeEach(async () => {
  launcherStates = [];
  panelStates = [];
  cleanups = [];
  vi.stubGlobal("confirm", () => true);
  net.report.mockReset();
  const closed = renderLauncher();
  mountEffects();
  closed.props.onEnter();
  await vi.waitFor(() => expect(panelElement(renderLauncher())).toBeDefined());
  renderPanel();
  mountEffects();
});
afterEach(() => {
  cleanups.reverse().forEach((cleanup) => cleanup());
  vi.unstubAllGlobals();
});

it("confirms People reports only on acknowledgement and allows retry after failure", () => {
  const deliver = (event: NetEvent) => listeners.forEach((listener) => listener(event));
  net.report.mockReturnValueOnce(false).mockReturnValue(true);
  button("Report")!.props.onClick!();
  expect(button("Report")?.props.disabled).toBe(false);
  expect(button("Reported")).toBeUndefined();

  button("Report")!.props.onClick!();
  expect(button("Reporting…")?.props.disabled).toBe(true);
  deliver({ t: "error", code: "rate_limited", message: "slow down", id: "drawing001" });
  expect(button("Reporting…")?.props.disabled).toBe(true);
  deliver({ t: "error", code: "rate_limited", message: "too many reports" });
  expect(button("Report")?.props.disabled).toBe(false);

  button("Report")!.props.onClick!();
  deliver({ t: "status", status: "offline" });
  expect(button("Report")?.props.disabled).toBe(false);
  button("Report")!.props.onClick!();
  deliver({ t: "reported", member: other.id });
  expect(button("Reported")?.props.disabled).toBe(true);
});

it.each(["Mute", "Report"])("keeps Enter on the People %s button out of console keyboard routing", (label) => {
  const tree = renderLauncher();
  expect(button(label, renderPanel(tree))).toBeDefined();
  const window = new EventTarget();
  // The People actions sit inside the open destination's workspace.
  class Button { closest(selector: string) { return selector === ".menu-branch-body" ? this : null; } }
  vi.stubGlobal("HTMLElement", Button);
  vi.stubGlobal("addEventListener", window.addEventListener.bind(window));
  vi.stubGlobal("removeEventListener", window.removeEventListener.bind(window));
  const text = vi.fn();
  const detach = attachKeyboard({ wantsText: true, text } as unknown as System);
  try {
    const enter = Object.assign(new Event("keydown", { bubbles: true, cancelable: true }), { key: "Enter", code: "Enter" });
    const stop = vi.spyOn(enter, "stopPropagation");
    const target = new Button();
    const menu = render(() => MenuSurface({ trigger: { current: null }, label: "Menu", children: () => null }), []);
    const frame = (menu.props.children as Element[])[1];
    const aside = (frame.props.children as Element[])[1];
    Object.defineProperty(enter, "target", { value: target });
    Object.defineProperty(enter, "currentTarget", { value: { contains: () => true } });
    aside.props.onKeyDown!(enter);
    if (!stop.mock.calls.length) window.dispatchEvent(enter);
    expect(text).not.toHaveBeenCalled();
    expect(enter.defaultPrevented).toBe(false);
  } finally {
    detach();
  }
});
