import type { ConsoleModel } from "../store/profile";
import type { Screen } from "../screens/Screen";

export function isDSiModel(model: ConsoleModel) {
  return model === "dsi" || model === "dsixl";
}

export type Button =
  | "A"
  | "B"
  | "X"
  | "Y"
  | "L"
  | "R"
  | "START"
  | "SELECT"
  | "UP"
  | "DOWN"
  | "LEFT"
  | "RIGHT";

export type TouchPhase = "down" | "move" | "up" | "cancel";

/** Touch in bottom-screen logical pixels (may be fractional / out of range during drags). */
export interface TouchEvent {
  phase: TouchPhase;
  x: number;
  y: number;
  /** Browser pointer sample time in milliseconds, when available. */
  timeStamp?: number;
}

export interface Screens {
  top: Screen;
  bottom: Screen;
}

export enum ScreenChange {
  None = 0,
  Top = 1,
  Bottom = 2,
  Both = Top | Bottom,
}

export type FrameChanges = boolean | ScreenChange;

export interface TextModifiers {
  shift: boolean;
  caps: boolean;
}

/**
 * The contract every piece of virtual software implements (system menu,
 * PictureChat, settings). Deliberately small: the OS owns screens and input
 * routing, apps own pixels.
 */
export interface App {
  readonly id: string;
  start(ctx: AppContext): void;
  /** System screens that keep their state while changing hardware style. */
  setModel?(model: ConsoleModel): void;
  /** Keep an open firmware brightness editor in sync with the physical controls. */
  brightnessChanged?(level: number): void;
  /** Routes with an equivalent icon on both home menus. */
  menuSelection?(): string | undefined;
  restoreMenuSelection?(id: string | undefined): void;
  /** Outgoing launch progress, shared with the two-screen cover. */
  transitionProgress?(progress: number): void;
  transitionCancelled?(): void;
  stop(): void;
  /** Return the dirty screens, or true when both screens should be presented. */
  frame(dt: number, now: number): FrameChanges;
  touch(e: TouchEvent): void;
  /** End the active gesture without applying release coordinates or actions. */
  cancelTouch?(): void;
  /** A cancelled release ends a hold without activating a short press. */
  button(b: Button, down: boolean, cancelled?: boolean): void;
  /** Physical keyboard text entry and editing controls. */
  text?(ch: string, modifiers?: TextModifiers): void;
  /** True while the app wants the physical keyboard as a text device. */
  wantsText?(): boolean;
}

export interface AppContext {
  screens: Screens;
  /** Ask the OS to switch to another app (e.g. back to the menu). */
  launch(appId: string): void;
  sound(name: SoundName): void;
  /**
   * Start the continuous drawing sound for one stroke at the pen-down sample's
   * time. It follows `move` until `end`. Hosts without UI audio may leave it out.
   */
  stroke?(tool: StrokeTool, timeStamp?: number): StrokeSound;
  /**
   * Cover both screens in white, switch apps, and reveal the new frame.
   * `launch` switches directly except when returning home.
   */
  transition(appId: string): void;
}

/** A live drawing sound that follows the stylus until `end`. */
export interface StrokeSound {
  /**
   * Report stylus travel in screen pixels since the previous call, with the
   * input sample's own time (TouchEvent.timeStamp) so coalesced samples
   * handled in one burst still measure real speed.
   */
  move(distance: number, timeStamp?: number): void;
  /** Fade out and release the voice. Safe to call more than once. */
  end(): void;
}

export type StrokeTool = "pen" | "eraser";

export type SoundName =
  | "tap"
  | "cursor"
  | "select"
  | "back"
  | "open"
  | "close"
  | "send"
  | "receive"
  | "join"
  | "leave"
  | "error"
  | "pen" // the pencil touches the drawing area
  | "key"
  | "boot"
  | "powerOff"
  | "wake"
  | "lidSleep"
  | "alarm"
  | "brightness"
  // PictureChat-specific
  | "enter" // you enter a room (distinct from someone else joining)
  | "birthday" // birthday banner on join
  | "erase" // the eraser touches the drawing area
  | "toolPen" // pencil chosen (or rainbow ink turned off)
  | "toolRainbow" // rainbow ink turned on
  | "toolEraser"
  | "toolThick"
  | "toolThin"
  | "toolKeyboard" // a keyboard page is chosen
  | "pickup" // a letter is dragged off its key
  | "clear" // CLEAR wipes the board
  | "copy" // COPY pulls a message into the board
  | "scroll" // log scroll step
  | "drop" // a dragged keyboard character is stamped
  | "receiveRainbow"; // a message drawn with the rainbow pen arrives

/** What the console knows about the card in its DS slot (no ROM bytes here). */
export interface InsertedCartridge {
  cartridgeId: string;
  gameId: string;
  label: string;
}

/**
 * Apps that run the inserted card implement this so the OS can handle card
 * removal the way the hardware does (the game stops) after saves are flushed.
 */
export interface CartridgeAwareApp extends App {
  /** Called when the card is pulled while this app is active. Must persist saves first. */
  cartridgeRemoved(): Promise<void> | void;
}
