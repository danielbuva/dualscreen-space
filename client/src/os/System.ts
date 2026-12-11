import { Screen, screenBuffer } from "../screens/Screen";
import { duration, ease, prefersReducedMotion, stagger, Tween } from "../motion/tokens";
import { isDSiModel, ScreenChange, type App, type AppContext, type Button, type CartridgeAwareApp, type FrameChanges, type InsertedCartridge, type Screens, type SoundName, type StrokeSound, type StrokeTool, type TextModifiers, type TouchEvent } from "./types";
import { sfx, startStroke } from "./sound";
import { useStore, type ConsoleModel } from "../store/profile";
import { virtualNow } from "./time";
import { closeNet } from "../apps/picturechat/session";

export type PowerState = "off" | "booting" | "on" | "sleep";

type AppFactory = (model: ConsoleModel) => App;

/** App-rendered intensities, dimmest first. Stored steps 0–3 keep their original output. */
const BACKLIGHT = [0.25, 0.42, 0.6, 0.8, 1];

export function backlightIntensity(storedStep: number) {
  return BACKLIGHT[storedStep + 1] ?? 1;
}
const CONSOLE_BUTTONS = Symbol("console buttons");

const LCDS = ["top", "bottom"] as const;
// A brisk cover followed by a slightly longer reveal, on both displays.
const APP_COVER_MS = duration.quick;
const APP_REVEAL_MS = duration.short + stagger;
const SHUTDOWN_MS = duration.long + duration.instant;

interface Fade {
  target: string;
  cover: Tween;
  phase: "cover" | "reveal" | "reverse";
}

/**
 * The virtual console: owns both screens, power/sleep state, backlight,
 * the virtual clock and routes input to the active app. One instance per page.
 */
export class System {
  readonly screens: Screens = { top: new Screen("top"), bottom: new Screen("bottom") };
  power: PowerState = "off";
  lidOpen = true;
  #registry = new Map<string, AppFactory>();
  private app: App | null = null;
  #appId: string | null = null;
  #model: ConsoleModel | undefined;
  #listeners = new Set<() => void>();
  #soundListeners = new Set<(n: SoundName) => void>();

  /** Observe UI sounds (accessibility captions, tests). Returns an unsubscribe. */
  onSound(fn: (n: SoundName) => void) {
    this.#soundListeners.add(fn);
    return () => this.#soundListeners.delete(fn);
  }
  #stroke: { tool: StrokeTool; voice: StrokeSound } | null = null;

  /** The drawing sound currently following the stylus, if any (captions, tests). */
  get strokeSound(): StrokeTool | null {
    return this.#stroke?.tool ?? null;
  }
  #held = new Set<Button>();
  #buttonOwners = new Map<Button, Set<symbol>>();
  #touching = false;
  #frameTime = 0;
  #deferredDt = 0;
  #flushedTouch = false;
  #motionTime = 0;
  #handoffTime = 0;
  #lastCursor = -Infinity;
  #fade: Fade | null = null;
  #veil = new Tween(duration.short, ease.inOut);
  #snaps?: Record<keyof Screens, CanvasRenderingContext2D>;
  #covered = false;
  #shuttingDown = false;

  // ---- DS card slot -------------------------------------------------------
  #card: InsertedCartridge | null = null;

  /** The card currently in the DS slot, if any. Independent of power state. */
  get cartridge(): InsertedCartridge | null {
    return this.#card;
  }

  /**
   * Physically insert a card. Like the hardware, the slot accepts a card at any
   * time; the system menu notices it when it next draws.
   */
  insertCartridge(card: InsertedCartridge) {
    if (this.#card?.cartridgeId === card.cartridgeId) return;
    if (this.#card) throw new Error("slot occupied");
    this.#card = card;
    this.#emit();
  }

  /** The user renamed the card that is in the slot. */
  relabelCartridge(cartridgeId: string, label: string) {
    if (this.#card?.cartridgeId !== cartridgeId) return;
    this.#card = { ...this.#card, label };
    this.#emit();
  }

  /**
   * Physically remove the card. If a game from it is running, the app gets a
   * chance to flush its save, then the console shows the hardware-style error.
   */
  async ejectCartridge() {
    if (!this.#card) return;
    const app = this.app as Partial<CartridgeAwareApp> | null;
    this.#card = null;
    if (app && typeof app.cartridgeRemoved === "function") {
      await app.cartridgeRemoved();
      if (this.app === app && this.power !== "off" && this.#registry.has("card-error")) this.launch("card-error");
    }
    this.#emit();
  }

  hasApp(id: string) {
    return this.#registry.has(id);
  }

  register(id: string, factory: AppFactory) {
    this.#registry.set(id, factory);
  }

  get activeAppId() {
    return this.#appId;
  }

  /** The running app instance (tests and dev tools). */
  get activeApp(): App | null {
    return this.app;
  }

  subscribe(fn: () => void) {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  }

  #emit() {
    for (const l of this.#listeners) l();
  }

  #sound(n: SoundName) {
    if (n === "cursor") {
      if (this.#motionTime - this.#lastCursor < duration.instant) return;
      this.#lastCursor = this.#motionTime;
    }
    sfx(n);
    for (const listener of this.#soundListeners) listener(n);
  }

  /** One stroke voice at a time, owned by the active app while the console is awake. */
  #startStroke(owner: App, tool: StrokeTool, timeStamp?: number): StrokeSound {
    this.#endStroke();
    if (this.app !== owner || !this.awake || this.#shuttingDown) return { move() {}, end() {} };
    const voice = startStroke(tool, timeStamp);
    const live = { tool, voice };
    this.#stroke = live;
    this.#emit();
    return {
      move: (distance, time) => voice.move(distance, time),
      end: () => {
        voice.end();
        if (this.#stroke === live) {
          this.#stroke = null;
          this.#emit();
        }
      },
    };
  }

  #endStroke() {
    if (!this.#stroke) return;
    this.#stroke.voice.end();
    this.#stroke = null;
    this.#emit();
  }

  #ctx(owner: App): AppContext {
    const route = (action: () => void) => queueMicrotask(() => {
      if (this.app === owner && !this.#shuttingDown) action();
    });
    return {
      screens: this.screens,
      launch: (id) => route(() => id === "menu" ? this.transition(id, true) : this.launch(id)),
      sound: (n) => this.#sound(n),
      stroke: (tool, timeStamp) => this.#startStroke(owner, tool, timeStamp),
      transition: (id) => route(() => this.transition(id, true)),
    };
  }

  // ---- backlight ----------------------------------------------------------

  get #minimumBrightnessStep() {
    return isDSiModel(this.displayedModel) ? -1 : 0;
  }

  get brightnessLevels() {
    return this.displayedModel === "phat" ? 2 : 4 - this.#minimumBrightnessStep;
  }

  /** Zero-based position in the displayed console's brightness control. */
  get brightness(): number {
    const { settings } = useStore.getState();
    if (this.displayedModel === "phat") return Number(settings.originalDisplayLight !== false);
    return Math.max(0, settings.brightness - this.#minimumBrightnessStep);
  }

  set brightness(level: number) {
    this.setBrightness(level);
  }

  setBrightness(level: number) {
    const b = Math.max(0, Math.min(this.brightnessLevels - 1, Math.round(level)));
    this.app?.brightnessChanged?.(b);
    if (b === this.brightness) return;
    useStore.getState().setSettings(this.displayedModel === "phat"
      ? { originalDisplayLight: b === 1 }
      : { brightness: b + this.#minimumBrightnessStep });
    this.#emit();
  }

  /** The DSi rocker adjusts brightness while SELECT is held. Cancel PictureChat's
   * SELECT gesture so the same chord cannot subsequently clear a drawing. */
  adjustBrightnessWithSelect(direction: number) {
    if (!this.awake || !isDSiModel(this.displayedModel) || !this.#held.has("SELECT")) return false;
    if (this.#appId === "picturechat") this.app?.button("SELECT", false, true);
    this.setBrightness(this.brightness + direction);
    return true;
  }

  /** Activate the original DS or DS Lite menu light control. */
  cycleBrightness() {
    this.setBrightness((this.brightness + 1) % this.brightnessLevels);
  }

  get backlight(): number {
    if (!this.awake) return 0;
    // Ambient light keeps the original DS's transflective LCD readable with its lamp off.
    if (this.displayedModel === "phat") return this.brightness ? 1 : backlightIntensity(0);
    return backlightIntensity(Math.max(this.#minimumBrightnessStep, useStore.getState().settings.brightness));
  }

  // ---- virtual clock ------------------------------------------------------

  /** Current console time (real time + the user-set offset). */
  now(): Date {
    return virtualNow(useStore.getState().settings.clockOffsetMs);
  }

  setClock(target: Date) {
    useStore.getState().setSettings({ clockOffsetMs: target.getTime() - Date.now() });
    this.#emit();
  }

  // ---- apps ---------------------------------------------------------------

  launch(id: string) {
    const factory = this.#registry.get(id);
    if (!factory) throw new Error(`unknown app ${id}`);
    if (this.#shuttingDown) return;
    this.#fade = null;
    this.#restoreScreens();
    this.#startApp(id, factory);
  }

  get displayedModel() {
    return this.#model ?? useStore.getState().hardware.model;
  }

  /** Commit firmware style in the same render that makes this model visible. */
  setDisplayedModel(model: ConsoleModel) {
    const previous = this.#model;
    this.#model = model;
    if (model === previous || this.#shuttingDown || !this.app) return;
    if (previous !== undefined && isDSiModel(previous) === isDSiModel(model)) return;
    const menu = this.#appId === "menu" ? this.#registry.get("menu") : undefined;
    const app = this.app;
    if (menu) {
      const selection = app.menuSelection?.();
      this.#startApp("menu", menu, (next) => next.restoreMenuSelection?.(selection));
    } else if (app.setModel) {
      app.setModel(model);
    } else {
      return;
    }
    // A hardware swap still uses the current frame of an in-progress handoff.
    this.#drawFrame(0);
  }

  #startApp(id: string, factory: AppFactory, configure?: (app: App) => void) {
    this.#cancelTouch();
    this.app?.stop();
    this.app = factory(this.displayedModel);
    configure?.(this.app);
    this.#appId = id;
    this.#deferredDt = 0;
    this.#flushedTouch = false;
    this.app.start(this.#ctx(this.app));
    this.#emit();
  }

  /** Cover both LCDs, switch routes at full white, then reveal the first frame. */
  transition(id: string, appCue = false) {
    const factory = this.#registry.get(id);
    if (!factory) throw new Error(`unknown app ${id}`);
    if (this.#shuttingDown) return;
    if (id === this.#appId) {
      if (this.#fade?.phase === "cover") {
        this.#fade.phase = "reverse";
        this.#fade.cover.retarget(0, this.#handoffTime, APP_COVER_MS);
        this.app?.transitionCancelled?.();
      }
      return;
    }
    if (!this.app) return this.launch(id);
    if (this.#fade?.phase === "cover" && this.#fade.target === id) return;
    this.#cancelTouch();
    if (id === "menu" && !appCue) this.#sound("close");
    if (prefersReducedMotion()) return this.launch(id);
    const cover = this.#fade?.cover ?? new Tween(APP_COVER_MS, ease.inOut);
    cover.retarget(1, this.#handoffTime, APP_COVER_MS);
    this.#fade = { target: id, cover, phase: "cover" };
  }

  get transitioning() {
    return !!this.#fade || this.#shuttingDown;
  }

  /** The app on display while the screens fade out or the console turns off (its lazy route, for an app loaded by one). */
  get leavingApp() {
    return this.#fade?.phase === "cover" || this.#shuttingDown ? this.app : null;
  }

  #restoreScreens() {
    if (!this.#covered || !this.#snaps) return;
    for (const k of LCDS) this.screens[k].ctx.drawImage(this.#snaps[k].canvas, 0, 0);
    this.#covered = false;
  }

  #coverScreens(alpha: number, black: number) {
    const snaps = this.#snaps ??= { top: screenBuffer(), bottom: screenBuffer() };
    for (const k of LCDS) {
      const s = this.screens[k];
      snaps[k].drawImage(s.canvas, 0, 0);
      const c = s.ctx;
      c.save();
      if (alpha > 0) {
        c.globalAlpha = alpha;
        s.clear("#fff");
      }
      if (black > 0) {
        c.globalAlpha = black;
        s.clear("#000");
      }
      c.restore();
    }
    this.#covered = true;
    this.#presentScreens(true);
  }

  // ---- power --------------------------------------------------------------

  powerOn(bootApp = "boot") {
    if (this.#shuttingDown) {
      this.#shuttingDown = false;
      this.#veil = new Tween(duration.short, ease.out, this.#veil.value(this.#motionTime));
      this.#veil.retarget(0, this.#motionTime);
      this.#emit();
      return;
    }
    if (this.power !== "off") return;
    this.#lastCursor = -Infinity;
    this.power = "booting";
    this.launch(bootApp);
    this.power = this.lidOpen ? "on" : "sleep";
    this.#emit();
  }

  /** Begin the blackout, keeping the running app available if power is toggled back. */
  powerOff() {
    if (this.power === "off" || this.#shuttingDown) return;
    this.#sound("powerOff");
    if (!this.app || !this.awake || prefersReducedMotion()) return this.powerOffNow();
    this.#shuttingDown = true;
    this.#cancelTouch();
    this.#releaseButtons();
    this.#veil = new Tween(SHUTDOWN_MS, ease.inOut, this.#veil.value(this.#motionTime));
    this.#veil.retarget(1, this.#motionTime);
    this.#emit();
  }

  /** Immediate power cut. */
  powerOffNow() {
    this.#cancelTouch();
    this.app?.stop();
    closeNet();
    this.app = null;
    this.#appId = null;
    this.#fade = null;
    this.#veil = new Tween(duration.short, ease.inOut);
    this.#covered = false;
    this.#shuttingDown = false;
    this.power = "off";
    this.#buttonOwners.clear();
    this.#held.clear();
    this.screens.top.clear("#000");
    this.screens.bottom.clear("#000");
    this.screens.top.present();
    this.screens.bottom.present();
    this.#emit();
  }

  get shuttingDownNow() {
    return this.#shuttingDown;
  }

  togglePower() {
    if (this.power === "off" || this.#shuttingDown) this.powerOn();
    else this.powerOff();
  }

  /**
   * Closing the lid sleeps: apps keep running (network stays connected) but
   * input is ignored and the backlight is off. Opening resumes exactly where
   * it left off, with a short wake chime.
   */
  setLid(open: boolean) {
    if (this.lidOpen === open) return;
    this.lidOpen = open;
    if (this.power === "on" && !open) this.power = "sleep";
    else if (this.power === "sleep" && open) {
      this.power = "on";
      if (!this.#shuttingDown) {
        this.#veil = new Tween(duration.short, ease.out, 1);
        this.#veil.retarget(0, this.#motionTime);
        this.#drawFrame(0);
        this.#sound("wake");
      }
    }
    if (!open) {
      this.#cancelTouch();
      this.#releaseButtons();
      if (!this.#shuttingDown) this.#veil = new Tween(duration.short, ease.inOut);
    }
    this.#emit();
  }

  #releaseButtons() {
    this.#buttonOwners.clear();
    for (const b of this.#held) this.#setButtonHeld(b, false, true);
  }

  get awake() {
    return this.power === "on" && this.lidOpen;
  }

  get sleeping() {
    return this.power === "sleep";
  }

  frame(dt: number, now: number) {
    this.#frameTime = now;
    if (!this.app) return;
    const alreadyPresented = this.#flushedTouch;
    this.#flushedTouch = false;
    this.#deferredDt += dt;
    if (alreadyPresented && !this.#fade && !this.#covered) return;
    dt = this.#deferredDt;
    this.#deferredDt = 0;
    this.#drawFrame(dt);
  }

  #drawFrame(dt: number) {
    if (!this.app) return;
    this.#motionTime += dt * 1000;
    if (!this.#shuttingDown) this.#handoffTime += dt * 1000;
    const black = this.#veil.value(this.#motionTime);
    if (this.#shuttingDown && this.#veil.done(this.#motionTime)) {
      this.powerOffNow();
      return;
    }

    const wasCovered = this.#covered;
    this.#restoreScreens();
    const fade = this.#fade;
    let alpha = 0;
    if (fade) {
      // Pause the white handoff under a shutdown so a reversal resumes it.
      alpha = prefersReducedMotion() ? 0 : fade.cover.value(this.#handoffTime);
      if (fade.phase !== "reveal") this.app.transitionProgress?.(alpha);
      if (fade.cover.done(this.#handoffTime) && !this.#shuttingDown) {
        if (fade.phase === "cover") {
          this.#startApp(fade.target, this.#registry.get(fade.target)!);
          fade.phase = "reveal";
          fade.cover.retarget(0, this.#handoffTime, APP_REVEAL_MS);
          if (!alpha) this.#fade = null;
          dt = 0;
        } else {
          this.#fade = null;
        }
      }
    }
    const changed = this.app.frame(dt, this.#frameTime);
    if (alpha > 0 || black > 0) {
      this.#coverScreens(alpha, black);
    } else {
      this.#presentScreens(wasCovered || changed);
    }
  }

  get #inputBlocked() {
    return !this.awake || !this.app || this.#fade?.phase === "cover" || this.#shuttingDown;
  }

  touch(e: TouchEvent) {
    if (e.phase === "cancel") return this.#cancelTouch();
    if (this.#inputBlocked || !this.app) {
      if (e.phase === "up") this.#touching = false;
      return;
    }
    if (e.phase === "down") this.#touching = true;
    else if (!this.#touching) return;
    if (e.phase === "up") this.#touching = false;
    this.app.touch(e);
  }

  /** Present touch feedback once after dispatching a browser pointer batch. */
  flushTouch() {
    if (this.#inputBlocked || !this.app) return;
    // Stay on the view's frame clock and catch up any tick skipped after a present.
    const dt = this.#deferredDt;
    this.#deferredDt = 0;
    if (this.#fade || this.#covered) {
      this.#drawFrame(dt);
      return;
    }
    const changed = this.app.frame(dt, this.#frameTime);
    if (!changed) return;
    this.#flushedTouch = true;
    this.#presentScreens(changed);
  }

  #presentScreens(changed: FrameChanges) {
    if (!changed) return;
    const screens = changed === true ? ScreenChange.Both : changed;
    if (screens & ScreenChange.Top) this.screens.top.present();
    if (screens & ScreenChange.Bottom) this.screens.bottom.present();
  }

  #cancelTouch() {
    // Sleep, power and app changes silence any stroke, even one an app forgot.
    this.#endStroke();
    if (!this.#touching || !this.app) return;
    this.#touching = false;
    if (this.app.cancelTouch) this.app.cancelTouch();
    else this.app.touch({ phase: "up", x: -1, y: -1 });
  }

  button(b: Button, down: boolean, source = CONSOLE_BUTTONS, cancelled?: boolean) {
    const owners = this.#buttonOwners.get(b);
    if (down) {
      if (owners) {
        owners.add(source);
        return;
      }
      this.#buttonOwners.set(b, new Set([source]));
    } else {
      if (!owners?.delete(source) || owners.size > 0) return;
      this.#buttonOwners.delete(b);
    }
    this.#setButtonHeld(b, down, cancelled);
  }

  #setButtonHeld(b: Button, down: boolean, cancelled?: boolean) {
    if (down) this.#held.add(b);
    else this.#held.delete(b);
    this.#emit();
    if (!this.app) return;
    if (down && b === "B" && this.awake && !this.#shuttingDown &&
      this.#appId === "menu" && this.#fade?.phase === "cover") {
      this.#sound("close");
      this.transition("menu");
      return;
    }
    // Releases always reach the app (so nothing stays "held"); presses only when awake.
    if (down && this.#inputBlocked) return;
    this.app.button(b, down, cancelled);
  }

  get heldButtons(): ReadonlySet<Button> {
    return this.#held;
  }

  /** Whether the active app currently wants printable keys as text input. */
  get wantsText() {
    return !!this.app?.wantsText?.();
  }

  text(ch: string, modifiers?: TextModifiers) {
    if (this.#inputBlocked || !this.app) return;
    this.app.text?.(ch, modifiers);
  }
}

export const system = new System();
