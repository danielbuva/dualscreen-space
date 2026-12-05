/**
 * Contract between the virtual console and a cartridge emulation core.
 * Core-specific code (WASM glue, worker protocol) stays behind this interface;
 * the 3D console, input bridges and system menu never import a core directly.
 */

export const DS_W = 256;
export const DS_H = 192;
/** Native DS frame rate (≈59.8261 Hz). */
export const DS_FPS = 59.8261;

/** Button bitmask, matching the DS KEYINPUT order plus X/Y. */
export const KEY = {
  A: 1 << 0,
  B: 1 << 1,
  SELECT: 1 << 2,
  START: 1 << 3,
  RIGHT: 1 << 4,
  LEFT: 1 << 5,
  UP: 1 << 6,
  DOWN: 1 << 7,
  R: 1 << 8,
  L: 1 << 9,
  X: 1 << 10,
  Y: 1 << 11,
  LID: 1 << 12, // set while the lid is closed
} as const;

export interface InputState {
  keys: number;
  touch: { down: boolean; x: number; y: number };
}

/** User-supplied BIOS/firmware (optional; cores should run homebrew without them). */
export interface BiosSet {
  arm7?: Uint8Array;
  arm9?: Uint8Array;
  firmware?: Uint8Array;
}

export interface FrameStats {
  /** Emulated frames completed since start. */
  frames: number;
  /** Wall time spent in the core for the last frame (ms). */
  lastFrameMs: number;
  /** Frames the pacer skipped because the host could not keep up (optional). */
  droppedFrames?: number;
}

export interface EmulatorCore {
  readonly name: string;
  readonly version: string;
  /** Loads WASM / starts the worker. Must not touch the network for anything but the core's own static assets. */
  init(opts?: { bios?: BiosSet }): Promise<void>;
  loadRom(rom: Uint8Array, save?: Uint8Array | null): Promise<void>;
  /** Run one emulated frame (or let a worker loop run; see `start`). */
  start(): void;
  pause(): void;
  resume(): void;
  setInput(input: InputState): void;
  /** Latest frame for each screen as RGBA 256×192. Implementations may reuse buffers. */
  onFrame(fn: (top: Uint8ClampedArray, bottom: Uint8ClampedArray) => void): () => void;
  /** Audio: interleaved stereo float32 at `sampleRate`. */
  readonly sampleRate: number;
  onAudio(fn: (samples: Float32Array) => void): () => void;
  /** Current battery save (SRAM/EEPROM/FLASH) bytes, or null if the game has none. */
  readSave(): Uint8Array | null;
  /** True when the game wrote to its save since the last readSave(). */
  saveDirty(): boolean;
  stats(): FrameStats;
  destroy(): Promise<void>;

  // ---- optional extensions (added for Milestone 1; see docs/EMULATORS.md) ----

  /** 1 = hardware rate (default), 0 = unthrottled (benchmarks / fast-forward). */
  setSpeed?(speed: number): void;
  /** Read the save straight from the core (exact even if a worker owns it). */
  flushSave?(): Promise<Uint8Array | null>;
  /** Output volume 0..1 when the core drives its own audio output. */
  setVolume?(volume: number): void;
  /** Notify the core that the console's lid has opened or closed. */
  setLid?(closed: boolean): void;
  /** The core crashed (e.g. a wasm trap in its worker). Returns an unsubscribe. */
  onError?(fn: (e: Error) => void): () => void;
}
