import {
  createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState,
  type ComponentProps, type KeyboardEvent, type ReactNode, type RefObject,
} from "react";
import { arrows, spatialTarget } from "./menuGeometry";
import { MenuTransition } from "./menuTransition";

type Route = "layout" | "theme" | "controls" | "graphics" | "accessories" | "games" | "people" | "scrapbook";
type Navigation = { open: boolean; route?: Route };
type Navigate = (next: Navigation, key?: HTMLButtonElement, focusEntry?: boolean) => void;

const MenuNavigation = createContext<{ nav: Navigation; navigate: Navigate } | null>(null);
const dialogLaunchers = new WeakMap<Element, HTMLButtonElement>();

export function menuDialogLauncher(dialog: HTMLDialogElement) {
  const deck = dialog.closest(".side-menu");
  const launcher = deck ? dialogLaunchers.get(deck) : undefined;
  return launcher?.closest("[hidden], [inert]") ? undefined : launcher;
}

export function MenuBranch({ route, button, children, className = "", onEnter }: {
  route: Route;
  button: ComponentProps<"button"> & { "data-testid"?: string };
  children: (active: boolean, back: () => void) => ReactNode;
  className?: string;
  onEnter?(): void;
}) {
  const menu = useContext(MenuNavigation)!;
  const panelId = useId();
  const active = menu.nav.open && menu.nav.route === route;
  const current = menu.nav.route === route;
  return <div className={`menu-branch ${className}`} hidden={!!menu.nav.route && !current}>
    <button type="button" {...button} className={`menu-key ${button.className ?? ""}`}
      aria-expanded={active} aria-controls={panelId} aria-description={active ? "Back to Console menu" : undefined} onClick={(event) => {
        menu.navigate({ open: true, route: active ? undefined : route }, event.currentTarget);
        if (!active) onEnter?.();
      }} />
    <div className="menu-branch-body" id={panelId} hidden={!current}>
      {children(current, () => menu.navigate({ open: true }))}
    </div>
  </div>;
}

function moveFocus(event: KeyboardEvent<HTMLElement>) {
  const { key, target, currentTarget } = event;
  const arrow = arrows.find((direction) => direction === key);
  if (!arrow || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
      !(target instanceof HTMLElement) || !currentTarget.contains(target) || target.closest("dialog") ||
      !target.matches("button, a[href], summary") ||
      target.matches('[role="radio"], .controls-body button[aria-pressed="true"]')) return;
  const selector = 'button, a[href], summary';
  const candidates = [...currentTarget.querySelectorAll<HTMLElement>(selector)].filter(element =>
    element !== target && element.tabIndex >= 0 && !element.matches(':disabled, [aria-disabled="true"]') &&
    !element.closest("[hidden], [inert], dialog") && element.getClientRects().length);
  const index = spatialTarget(target.getBoundingClientRect(), candidates.map(element => element.getBoundingClientRect()), arrow);
  event.preventDefault();
  event.stopPropagation();
  candidates[index]?.focus();
}

function scene(nav: Navigation) {
  return nav.open ? nav.route ?? "root" : undefined;
}

export function MenuSurface({ trigger, label, children }: {
  trigger: RefObject<HTMLButtonElement | null>;
  label: ReactNode;
  children(close: () => void, visited: boolean): ReactNode;
}) {
  const [nav, setNav] = useState<Navigation>({ open: false });
  const [visited, setVisited] = useState(false);
  const surface = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const plate = useRef<HTMLDivElement>(null);
  const plastic = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLElement>(null);
  const transition = useRef<MenuTransition>(null);
  const pending = useRef<{
    snapshot: ReturnType<MenuTransition["capture"]>;
    key?: HTMLButtonElement;
    focusEntry?: boolean;
  }>(null);
  const rootScroll = useRef(0);
  const branchKey = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const motion = new MenuTransition(frame.current!, plate.current!, plastic.current!, content.current!, trigger.current!);
    transition.current = motion;
    const preference = matchMedia("(prefers-reduced-motion: reduce)");
    const stopTravel = () => { if (preference.matches) motion.stop(); };
    preference.addEventListener("change", stopTravel);
    return () => {
      preference.removeEventListener("change", stopTravel);
      motion.stop();
    };
  }, [trigger]);

  const navigate: Navigate = (next, key, focusEntry) => {
    const opener = trigger.current!;
    const activeKey = key ?? branchKey.current ?? undefined;
    pending.current = {
      snapshot: transition.current!.capture(scene(nav), scene(next), activeKey),
      key: activeKey,
      focusEntry,
    };
    if (!nav.route && next.route) rootScroll.current = content.current!.scrollTop;
    if (next.route && key) branchKey.current = key;
    if (!nav.open) setVisited(true);
    if (!next.open && (focusEntry || content.current?.contains(document.activeElement))) opener.focus({ preventScroll: true });
    setNav(next);
  };

  useLayoutEffect(() => {
    const first = pending.current;
    if (!first) return;
    pending.current = null;
    const deck = content.current!;
    if (nav.open) {
      deck.scrollTop = nav.route ? 0 : rootScroll.current;
      if (first.key?.getClientRects().length) first.key.focus({ preventScroll: true });
      // An item can claim the entry (Power on while the console is off); otherwise the first button.
      else if (first.focusEntry) (deck.querySelector<HTMLButtonElement>("[data-menu-entry]:not([hidden] *)")
        ?? deck.querySelector<HTMLButtonElement>("button:not([hidden] *):not(:disabled)"))?.focus();
    }
    transition.current!.play(first.snapshot, scene(nav), first.key);
    if (!nav.route) branchKey.current = null;
  }, [nav]);

  useLayoutEffect(() => {
    if (!nav.open) return;
    const observer = new ResizeObserver(() => {
      if (nav.route && !branchKey.current?.isConnected) {
        navigate({ open: true }, undefined, true);
        return;
      }
      transition.current!.resize(branchKey.current ?? undefined);
    });
    observer.observe(frame.current!);
    return () => observer.disconnect();
  }, [nav]);

  useEffect(() => {
    if (!nav.open) return;
    let start: PointerEvent | undefined;
    function outside(event: Event) {
      return event.target instanceof Element && !event.composedPath().includes(surface.current!) &&
        !event.target.closest("dialog[open]");
    }
    function pointerDown(event: PointerEvent) {
      start = outside(event) && event.isPrimary && event.button === 0 ? event : undefined;
    }
    function pointerUp(event: PointerEvent) {
      if (start?.pointerId !== event.pointerId) return;
      const tap = Math.hypot(start.clientX - event.clientX, start.clientY - event.clientY) < 8;
      start = undefined;
      if (tap && outside(event)) navigate({ open: false, route: nav.route });
    }
    function revealFlatPad({ target }: FocusEvent) {
      if (!(target instanceof HTMLElement) || !target.matches(".flat-controls .pad:focus-visible")) return;
      const area = content.current!.getBoundingClientRect();
      const pad = target.getBoundingClientRect();
      if (pad.left < area.right && pad.right > area.left && pad.top < area.bottom && pad.bottom > area.top)
        navigate({ open: false, route: nav.route });
    }
    function escapeFromPage(event: globalThis.KeyboardEvent) {
      // Safari leaves focus on the page after a click, so Escape would otherwise miss the menu.
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("dialog[open]") ||
          (document.activeElement && document.activeElement !== document.body)) return;
      event.preventDefault();
      if (nav.route) navigate({ open: true }, undefined, true);
      else navigate({ open: false }, undefined, true);
    }
    const controller = new AbortController();
    const { signal } = controller;
    document.addEventListener("keydown", escapeFromPage, { signal });
    document.addEventListener("focusin", revealFlatPad, { signal });
    document.addEventListener("pointerdown", pointerDown, { capture: true, signal });
    document.addEventListener("pointerup", pointerUp, { capture: true, signal });
    document.addEventListener("pointercancel", () => { start = undefined; }, { signal });
    return () => controller.abort();
  }, [nav]);

  function back(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "Escape" || event.defaultPrevented || !(event.target instanceof Element) || !event.currentTarget.contains(event.target) ||
        event.target.closest('dialog, .games-label-input, .controls-body button[aria-pressed="true"]')) return;
    event.preventDefault();
    event.stopPropagation();
    const disclosure = event.target.closest<HTMLDetailsElement>("details[open]");
    if (disclosure) {
      disclosure.open = false;
      disclosure.querySelector("summary")?.focus();
    } else if (nav.route) {
      const close = content.current?.querySelector<HTMLButtonElement>(".menu-branch-body:not([hidden]) [data-controller-back]");
      if (close) close.click();
      else navigate({ open: true });
    } else {
      navigate({ open: false }, undefined, true);
    }
  }

  return <div ref={surface} className="menu-surface" data-open={nav.open}>
    <button className="menu-toggle" ref={trigger} type="button" aria-expanded={nav.open} aria-controls="side-menu"
      data-testid="side-menu-toggle" onKeyDown={event => { if (nav.open) back(event); }}
      onClick={event => {
        const reversing = !nav.open && nav.route && Number(getComputedStyle(plate.current!).opacity) > 0;
        navigate({ open: !nav.open, route: nav.open || reversing ? nav.route : undefined }, undefined, event.detail === 0);
      }}>
      {label}
    </button>
    <div ref={frame} className="menu-motion" data-state={nav.open ? "open" : "closed"}
      data-route={nav.route} inert={!nav.open}>
      <div ref={plate} className="menu-plate" aria-hidden="true"><div ref={plastic} className="menu-plastic" /></div>
      <aside id="side-menu" className="side-menu" aria-label="Console menu" aria-hidden={!nav.open} ref={content}
        onKeyDownCapture={event => { back(event); moveFocus(event); }}
        onKeyDown={event => {
          // Keys typed inside a destination's workspace stay there; from the top-level deck, console
          // bindings still reach a running game.
          if (event.key !== "Tab" && event.target instanceof HTMLElement && event.currentTarget.contains(event.target) &&
              event.target.closest(".menu-branch-body")) event.stopPropagation();
        }}
        onClickCapture={event => {
          if (!(event.target instanceof Element)) return;
          const launcher = event.target.closest<HTMLButtonElement>('button[aria-haspopup="dialog"]');
          if (!launcher || !event.currentTarget.contains(launcher)) return;
          dialogLaunchers.set(event.currentTarget, launcher);
          launcher.focus({ preventScroll: true });
        }}>
        <div className="menu-grid">
          <MenuNavigation.Provider value={{ nav, navigate }}>
            {children(() => navigate({ open: false, route: nav.route }, undefined, true), visited)}
          </MenuNavigation.Provider>
        </div>
      </aside>
    </div>
  </div>;
}
