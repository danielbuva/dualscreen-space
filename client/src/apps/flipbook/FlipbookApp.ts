import { SCREEN_H, SCREEN_W } from "@dualscreen/shared";
import { duration, ease, prefersReducedMotion, Tween } from "../../motion/tokens";
import { screenBuffer } from "../../screens/Screen";
import { system } from "../../os/System";
import { ScreenChange, type App, type AppContext, type Button, type SoundName, type TextModifiers, type TouchEvent } from "../../os/types";
import { drawBold, panel } from "../../os/ui/draw";
import { inRect, spatialNext, type Dir } from "../../os/ui/nav";
import { measure } from "../../screens/font";
import type { ConsoleModel } from "../../store/profile";
import { COMMUNITY } from "./api/community";
import type { FlipbookSource } from "./api/types";
import { RexiMemoSource } from "./api/reximemo";
import { flipbookControls } from "./controls";
import type { Control, Host, Page } from "./host";
import { ImageShelf } from "./images";
import type { PageLoader } from "./pageLoaders";
import { TitlePage } from "./pages/title";
import { barStrip, barTab, button as drawButton, color, focus as drawFocus, wrapLines } from "./theme";

const TRANSITION_MS = duration.medium;
const OPENING = "Opening…";
const OPEN_FAILED = "Couldn't open that. Check your connection.";

interface Transition {
  /** +1 pushes deeper (content moves left), -1 returns. */
  dir: 1 | -1;
  progress: Tween;
  top: CanvasRenderingContext2D;
  bottom: CanvasRenderingContext2D;
}

/** Overridable for tests and local fixtures; production always uses RexiMemo. */
export interface FlipbookOptions {
  /** The community provider. */
  source: FlipbookSource;
}

export class FlipbookApp implements App, Host {
  readonly id = "flipbook";
  readonly images = new ImageShelf(() => this.invalidate(true, true));
  readonly source: FlipbookSource;
  #ctx!: AppContext;
  #stack: Page[] = [];
  #focus = "";
  #pendingFocus?: string;
  #pressed?: Control;
  #dragging?: Control;
  #dirtyTop = true;
  #dirtyBottom = true;
  #time = 0;
  #transition?: Transition;
  #lifetime = new AbortController();
  #mirror?: ReturnType<typeof flipbookControls>;
  #mirrorQueued = false;
  #scratch?: CanvasRenderingContext2D;
  #active = false;
  #activation?: string;
  #opening?: { load: PageLoader<unknown>; target?: string; control?: string; timer: ReturnType<typeof setTimeout> };

  constructor(_model: ConsoleModel | undefined, options: FlipbookOptions) {
    this.source = options.source;
  }

  get time() {
    return this.#time;
  }

  get signal() {
    return this.#lifetime.signal;
  }

  get #page() {
    return this.#stack[this.#stack.length - 1];
  }

  /** The page on display (tests and the dev fixture). */
  get page() {
    return this.#page;
  }

  start(ctx: AppContext) {
    this.#ctx = ctx;
    this.#active = true;
    this.#mirror = flipbookControls(() => this.#syncMirror(), (value) => this.#mirrorText(value));
    this.#open(new TitlePage());
  }

  stop() {
    this.#active = false;
    this.#cancelLazy();
    this.#lifetime.abort();
    for (const page of this.#stack.reverse()) page.leave();
    this.#stack = [];
    this.images.clear();
    this.#mirror?.remove();
    this.#transition = undefined;
  }

  // ---- navigation -----------------------------------------------------------

  #open(page: Page) {
    page.enter(this);
    this.#stack.push(page);
    this.#pendingFocus = page.defaultFocus;
    this.#pressed = this.#dragging = undefined;
    this.invalidate(true, true);
  }

  push(page: Page) {
    if (!this.#active) return;
    this.#cancelLazy();
    this.#beginTransition(1);
    this.#page?.suspend?.();
    this.images.cancelPending();
    this.#open(page);
  }

  pushLazy<T>(load: PageLoader<T>, make: (module: T) => Page, target?: string) {
    const page = this.#page;
    if (!this.#active || !page || system.leavingApp?.id === this.id) return;
    if (load.loaded !== undefined) return this.push(make(load.loaded));
    if (this.#opening?.load === load && this.#opening.target === target) return;
    this.#cancelLazy();
    const current = () => {
      if (this.#opening !== opening) return false;
      if (system.leavingApp?.id !== this.id) return true;
      this.#cancelLazy();
      return false;
    };
    const opening = { load, target, control: this.#activation, timer: setTimeout(() => {
      if (current()) this.notice(OPENING);
    }, 150) };
    this.#opening = opening;
    void load().then((module) => {
      if (current()) this.push(make(module));
    }, () => {
      if (!current()) return;
      this.#cancelLazy();
      this.sound("error");
      this.notice(OPEN_FAILED);
    });
  }

  #cancelLazy() {
    clearTimeout(this.#opening?.timer);
    this.#opening = undefined;
    if (this.#notice?.text === OPENING || this.#notice?.text === OPEN_FAILED) this.#clearNotice();
  }

  replace(page: Page) {
    if (!this.#active) return;
    this.#cancelLazy();
    this.#beginTransition(1);
    this.#stack.pop()?.leave();
    this.images.cancelPending();
    this.#open(page);
  }

  pop() {
    if (!this.#active) return;
    this.#cancelLazy();
    if (this.#stack.length <= 1) return this.exit();
    this.#beginTransition(-1);
    const leaving = this.#stack.pop()!;
    const returning = this.#page!;
    leaving.leave();
    this.images.cancelPending();
    this.#pressed = this.#dragging = undefined;
    this.#focus = "";
    this.#pendingFocus = returning.lastFocus ?? returning.defaultFocus;
    returning.resume?.();
    this.invalidate(true, true);
  }

  exit() {
    this.#cancelLazy();
    this.#ctx.sound("close");
    this.#ctx.transition("menu");
  }

  /** Snapshot what is on screen so the new page can slide in over it without delaying input. */
  #beginTransition(dir: 1 | -1) {
    if (prefersReducedMotion() || !this.#page) {
      this.#transition = undefined;
      return;
    }
    const top = this.#transition?.top ?? screenBuffer();
    const bottom = this.#transition?.bottom ?? screenBuffer();
    const source = this.#noticePainted ? this.#cleanTop!.canvas : this.#ctx.screens.top.canvas;
    top.drawImage(source, 0, 0);
    bottom.drawImage(this.#ctx.screens.bottom.canvas, 0, 0);
    const progress = new Tween(TRANSITION_MS, ease.out);
    progress.retarget(1, this.#time);
    this.#transition = { dir, progress, top, bottom };
  }

  // ---- host services ----------------------------------------------------------

  sound(name: SoundName) {
    this.#ctx.sound(name);
  }

  invalidate(top = true, bottom = true) {
    if (top) this.#dirtyTop = true;
    if (bottom) this.#dirtyBottom = true;
  }

  focus(id: string) {
    this.#pendingFocus = id;
    this.invalidate(false, true);
  }

  openExternal(url: string) {
    const parsed = URL.parse(url);
    if (!parsed || parsed.protocol !== "https:" || ![new URL(COMMUNITY.site).origin, new URL(this.source.home).origin].includes(parsed.origin)) return;
    window.open(parsed.href, "_blank", "noopener,noreferrer");
  }

  announce(message: string) {
    this.#mirror?.announce(message);
  }

  #notice?: { text: string; until: number };
  #noticePainted = false;
  #cleanTop?: CanvasRenderingContext2D;

  notice(message: string) {
    this.#notice = { text: message, until: message === OPENING ? Infinity : this.#time + NOTICE_MS };
    if (message === OPENING || message === OPEN_FAILED) this.#syncMirror();
    else this.announce(message);
    this.invalidate(true, false);
  }

  #clearNotice() {
    const text = this.#notice?.text;
    if (!text) return;
    this.#notice = undefined;
    if (text === OPENING || text === OPEN_FAILED) {
      this.#mirror?.clearStatus(text);
      this.#syncMirror();
    }
    this.invalidate(true, false);
  }

  /** The pinned notice card, drawn over whatever the top screen shows. */
  #drawNotice(c: CanvasRenderingContext2D) {
    const notice = this.#notice;
    if (!notice) return;
    const w = Math.min(232, Math.max(176, measure(notice.text) + 28)), x = Math.round(128 - w / 2), y = 154;
    panel(c, x + 2, y + 3, w, 30, 2, color.shade);
    panel(c, x, y, w, 30, 2, color.card, color.edge);
    c.fillStyle = color.heart;
    c.fillRect(126, y - 4, 6, 6);
    const lines = notice.text === OPEN_FAILED ? wrapLines(notice.text, w - 28) : [notice.text];
    lines.forEach((line, i) => drawBold(c, line, x + 14, y + 9 + i * 9, color.ink));
  }

  // ---- accessible mirror --------------------------------------------------------

  #syncMirror() {
    if (!this.#mirror?.open || this.#mirrorQueued) return;
    this.#mirrorQueued = true;
    queueMicrotask(() => {
      this.#mirrorQueued = false;
      const page = this.#page;
      if (!page || !this.#mirror?.open) return;
      const text = page.wantsText?.() ? page.textField?.() : undefined;
      const notice = this.#notice?.text;
      const status = notice === OPENING || notice === OPEN_FAILED ? notice : page.status?.() ?? "";
      this.#mirror.render(page.title, status, page.controls().map((control) => ({
        id: control.id, label: control.label, current: control.current, disabled: control.disabled, group: control.group,
        run: () => { if (this.#page === page) this.#activate(control); },
      })), text);
    });
  }

  #mirrorText(value: string) {
    this.#page?.submitText?.(value);
    this.invalidate(true, true);
  }

  // ---- frame ----------------------------------------------------------------------

  frame(dt: number) {
    this.#time += dt * 1000;
    const page = this.#page;
    if (!page) return false;
    if (system.leavingApp?.id === this.id) {
      this.#cancelLazy();
      this.#clearNotice();
    }
    const animating = page.tick?.(dt);
    if (animating?.top) this.#dirtyTop = true;
    if (animating?.bottom) this.#dirtyBottom = true;
    if (this.#notice && this.#time >= this.#notice.until) this.#clearNotice();
    const transition = this.#transition;
    if (transition) {
      this.#dirtyTop = this.#dirtyBottom = true;
      if (transition.progress.done(this.#time)) this.#transition = undefined;
    }
    const controls = this.#dirtyBottom ? page.controls() : undefined;
    if (controls) this.#settleFocus(controls);
    let changed = ScreenChange.None;
    if (this.#dirtyTop) {
      const c = this.#ctx.screens.top.ctx;
      page.drawTop(c);
      if (transition) this.#composeTop(c, transition);
      this.#noticePainted = !!this.#notice;
      if (this.#notice) {
        (this.#cleanTop ??= screenBuffer()).drawImage(c.canvas, 0, 0);
        this.#drawNotice(c);
      }
      changed |= ScreenChange.Top;
    }
    if (controls) {
      const c = this.#ctx.screens.bottom.ctx;
      page.drawBottom(c);
      if (controls.some(({ kind }) => kind === "bar")) barStrip(c);
      for (const control of controls) this.#drawControl(c, control);
      const focused = controls.find(({ id }) => id === this.#focus);
      if (focused && !focused.disabled && !SELF_FOCUSED.has(focused.kind ?? "button")) drawFocus(c, focused.rect);
      if (transition) this.#composeBottom(c, transition);
      changed |= ScreenChange.Bottom;
      this.#syncMirror();
    }
    this.#dirtyTop = this.#dirtyBottom = false;
    return changed;
  }

  #drawControl(c: CanvasRenderingContext2D, control: Control) {
    const pressed = this.#pressed?.id === control.id;
    const focused = this.#focus === control.id;
    if (control.draw) return control.draw(c, { pressed, focused });
    const look = { pressed, focused, disabled: control.disabled };
    if (control.kind === "bar") return barTab(c, control.rect, control.short ?? control.label, look, control.icon);
    drawButton(c, control.rect, control.short ?? control.label, {
      pressed, focused, primary: control.kind === "primary", current: control.current, disabled: control.disabled,
    }, control.icon);
  }

  #settleFocus(controls: readonly Control[]) {
    const wanted = this.#pendingFocus;
    let next = this.#focus;
    // A wanted control that is still disabled (Play while the file loads) stays wanted.
    if (wanted && controls.some(({ id, disabled }) => id === wanted && !disabled)) {
      next = wanted;
      this.#pendingFocus = undefined;
    } else if (!controls.some(({ id, disabled }) => id === this.#focus && !disabled)) {
      next = controls.find(({ disabled }) => !disabled)?.id ?? "";
    }
    if (next !== this.#focus) {
      this.#focus = next;
      this.#page?.focusChanged?.(next);
      this.#dirtyTop = true;
    }
  }

  /** The top screen lifts away like a page of a top-bound pad. */
  #composeTop(c: CanvasRenderingContext2D, t: Transition) {
    const k = t.progress.value(this.#time);
    if (t.dir > 0) {
      // New page underneath; the old page flips up and away.
      const h = Math.round(SCREEN_H * (1 - k));
      if (h > 0) {
        c.drawImage(t.top.canvas, 0, SCREEN_H - h, SCREEN_W, h, 0, 0, SCREEN_W, h);
        c.fillStyle = color.accentDark;
        c.fillRect(0, h, SCREEN_W, 1);
        c.fillStyle = color.shade;
        c.fillRect(0, h + 1, SCREEN_W, 2);
      }
    } else {
      // Returning: the previous page drops back down over the one we leave.
      const h = Math.round(SCREEN_H * k);
      const scratch = h > 0 ? this.#scratch ??= screenBuffer() : undefined;
      scratch?.drawImage(c.canvas, 0, 0);
      c.drawImage(t.top.canvas, 0, 0);
      if (scratch) c.drawImage(scratch.canvas, 0, SCREEN_H - h, SCREEN_W, h, 0, 0, SCREEN_W, h);
      if (h < SCREEN_H) {
        c.fillStyle = color.accentDark;
        c.fillRect(0, h, SCREEN_W, 1);
      }
    }
  }

  /** The bottom screen slides sideways, showing where the new page sits. */
  #composeBottom(c: CanvasRenderingContext2D, t: Transition) {
    const k = t.progress.value(this.#time);
    const scratch = this.#scratch ??= screenBuffer();
    scratch.drawImage(c.canvas, 0, 0);
    const offset = Math.round(SCREEN_W * (1 - k)) * t.dir;
    c.fillStyle = color.paper;
    c.fillRect(0, 0, SCREEN_W, SCREEN_H);
    c.drawImage(t.bottom.canvas, offset - SCREEN_W * t.dir, 0);
    c.drawImage(scratch.canvas, offset, 0);
  }

  // ---- input -------------------------------------------------------------------------

  #activate(control: Control) {
    if (control.disabled || !this.#active) return;
    if (this.#opening && this.#opening.control !== control.id) this.#cancelLazy();
    const page = this.#page;
    if (page) page.lastFocus = control.id;
    this.#setFocus(control.id);
    this.#activation = control.id;
    try {
      control.run();
    } finally {
      this.#activation = undefined;
    }
    this.invalidate(true, true);
  }

  touch(e: TouchEvent) {
    if (e.phase === "cancel") return this.cancelTouch();
    const page = this.#page;
    if (!page) return;
    const controls = page.controls();
    const hit = controls.find(({ rect }) => inRect(rect, e.x, e.y));
    if (e.phase === "down") {
      if (!hit) return page.touch?.(e);
      if (hit.disabled) return;
      hit.warm?.();
      // A page still loading must not open between this press and its release.
      if (this.#opening && this.#opening.control !== hit.id) this.#cancelLazy();
      this.#pressed = hit;
      this.#setFocus(hit.id);
      if (hit.drag) {
        this.#dragging = hit;
        hit.drag(e.x, e.y, "down");
      }
      this.sound("tap");
      this.invalidate(false, true);
      return;
    }
    if (this.#dragging) {
      this.#dragging.drag?.(e.x, e.y, e.phase === "up" ? "up" : "move");
      if (e.phase === "up") this.#dragging = this.#pressed = undefined;
      this.invalidate(true, true);
      return;
    }
    if (e.phase === "move") {
      if (this.#pressed && hit?.id !== this.#pressed.id) this.cancelTouch();
      else if (!this.#pressed) page.touch?.(e);
      return;
    }
    const pressed = this.#pressed;
    if (!pressed) return page.touch?.(e);
    this.cancelTouch();
    if (hit?.id === pressed.id) this.#activate(hit);
  }

  cancelTouch() {
    if (!this.#pressed) return this.#page?.touch?.({ phase: "cancel", x: -1, y: -1 });
    const dragging = this.#dragging;
    this.#pressed = this.#dragging = undefined;
    dragging?.drag?.(-1, -1, "cancel");
    this.invalidate(!!dragging, true);
  }

  button(b: Button, down: boolean) {
    const page = this.#page;
    if (!page || this.#pressed) return;
    const opening = this.#opening;
    if (page.button?.(b, down)) {
      if (opening && this.#opening === opening) this.#cancelLazy();
      this.invalidate(true, true);
      return;
    }
    if (!down) return;
    if (b === "B") {
      this.sound("back");
      return this.pop();
    }
    const controls = page.controls();
    if (b === "A") {
      const control = controls.find(({ id }) => id === this.#focus);
      if (control) {
        this.sound(control.kind === "tab" ? "cursor" : "select");
        this.#activate(control);
      }
      return;
    }
    if (b !== "UP" && b !== "DOWN" && b !== "LEFT" && b !== "RIGHT") return;
    const enabled = controls.filter(({ disabled }) => !disabled);
    const index = enabled.findIndex(({ id }) => id === this.#focus);
    const next = enabled[spatialNext(enabled.map(({ rect }) => rect), Math.max(0, index), b as Dir)];
    if (!next || next.id === this.#focus) return;
    next.warm?.();
    this.#setFocus(next.id);
    this.sound("cursor");
    this.invalidate(true, true);
  }

  #setFocus(id: string) {
    if (this.#focus === id) return;
    this.#focus = id;
    this.#page?.focusChanged?.(id);
    this.invalidate(true, true);
  }

  wantsText() {
    return !!this.#page?.wantsText?.();
  }

  text(ch: string, modifiers?: TextModifiers) {
    this.#page?.text?.(ch, modifiers);
    this.invalidate(true, true);
  }

  /** The control with focus (tests and the accessible mirror). */
  get focusedControl() {
    return this.#focus;
  }
}

/**
 * Open Flipbook for the menu route, on RexiMemo through DualScreen Space's
 * relay. In development only, `?flipbook=fixture` (or `fixture-auth`) plugs in
 * the in-memory test provider; production builds drop that branch entirely.
 */
/** Control kinds that draw their own focus. */
const NOTICE_MS = 1500;
const SELF_FOCUSED = new Set<string>(["bar", "edge", "cell", "tab"]);

export async function openFlipbook(model?: ConsoleModel) {
  if (import.meta.env.DEV) {
    const mode = new URLSearchParams(location.search).get("flipbook");
    if (mode === "fixture" || mode === "fixture-auth") {
      return new FlipbookApp(model, { source: (await import("./devFixture")).fixtureSource(mode) });
    }
  }
  return new FlipbookApp(model, { source: new RexiMemoSource() });
}
