import type { Button, SoundName, TextModifiers, TouchEvent } from "../../os/types";
import type { Rect } from "../../os/ui/nav";
import type { FlipbookSource } from "./api/types";
import type { ImageShelf } from "./images";
import type { PageLoader } from "./pageLoaders";

type C = CanvasRenderingContext2D;

/** One touch/d-pad target. Every control is also mirrored as an accessible button. */
export interface Control {
  id: string;
  /** Accessible name; also the drawn label unless `short` is set. */
  label: string;
  rect: Rect;
  run(): void;
  warm?(): void;
  short?: string;
  /** `bar`: a tab of the bottom strip. `edge`: a page tab on a screen edge. Both, and cells, show focus themselves. */
  kind?: "button" | "primary" | "tab" | "cell" | "row" | "link" | "bar" | "edge";
  current?: boolean;
  disabled?: boolean;
  group?: string;
  icon?: (c: C, x: number, y: number, ink: string) => number;
  /** Custom drawing; the host still draws focus and handles input. */
  draw?(c: C, look: { pressed: boolean; focused: boolean }): void;
  /** Continuous touch input (the scrub bar). Receives moves while held. */
  drag?(x: number, y: number, phase: "down" | "move" | "up" | "cancel"): void;
}

/** What a page can ask of the app. */
export interface Host {
  readonly source: FlipbookSource;
  readonly images: ImageShelf;
  /** Milliseconds since the app opened; drives page animations. */
  readonly time: number;
  push(page: Page): void;
  pushLazy<T>(load: PageLoader<T>, make: (module: T) => Page, target?: string): void;
  replace(page: Page): void;
  pop(): void;
  /** Leave Flipbook for the home menu. */
  exit(): void;
  sound(name: SoundName): void;
  /** Mark screens for repaint. */
  invalidate(top?: boolean, bottom?: boolean): void;
  /** Move focus to a control id after the next layout. */
  focus(id: string): void;
  /** Open a page in a new tab: only https links on the community's or provider's own origin. */
  openExternal(url: string): void;
  /** Announce a short status to assistive technology. */
  announce(message: string): void;
  /** A short pinned notice over the top screen, for about 1.5 s; it is also announced. */
  notice(message: string): void;
  readonly signal: AbortSignal;
}

/**
 * A screen pair. Pages own their data and drawing; the host owns input,
 * focus, transitions and the accessible mirror.
 */
export interface Page {
  /** Heading for the accessible mirror. */
  readonly title: string;
  enter(host: Host): void;
  /** Abort this page's requests and release its resources. */
  leave(): void;
  /** Called again when the page comes back to the front. */
  resume?(): void;
  /** Stop playback and pending loads while another page covers this one. */
  suspend?(): void;
  controls(): Control[];
  drawTop(c: C): void;
  /** Background and content; the host draws controls afterwards. */
  drawBottom(c: C): void;
  /** Per-frame work. Return true while animating so both screens repaint. */
  tick?(dt: number): { top?: boolean; bottom?: boolean } | void;
  /** Page-specific buttons (L/R paging, X/START on the player). Return true if handled. */
  button?(b: Button, down: boolean): boolean;
  /** Text for the accessible status line. */
  status?(): string;
  readonly defaultFocus?: string;
  wantsText?(): boolean;
  text?(ch: string, modifiers?: TextModifiers): void;
  /** Touches outside every control (e.g. tapping the grid background). */
  touch?(e: TouchEvent): void;
  /** Focus moved to another control (by d-pad or touch). */
  focusChanged?(id: string): void;
  /** Restored when the page comes back to the front. Set by the host. */
  lastFocus?: string;
  /** The accessible text field while `wantsText` is true. */
  textField?(): { label: string; value: string };
  submitText?(value: string): void;
}
