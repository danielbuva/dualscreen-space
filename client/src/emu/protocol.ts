/** Messages between WorkerCore (main thread) and worker.ts. */
import type { BiosSet, InputState } from "./types";
import type { RunnerStats } from "./runner";

export type ToWorker =
  | { t: "init"; url: string; wasmUrl?: string; sampleRate: number; frameRate?: number; bios?: BiosSet; options?: Record<string, string>; audio?: MessagePort }
  | { t: "load"; rom: Uint8Array; save: Uint8Array | null }
  | { t: "start" }
  | { t: "pause" }
  | { t: "input"; input: InputState; seq: number; lid: boolean }
  | { t: "speed"; speed: number }
  | { t: "release"; buf: ArrayBuffer }
  | { t: "readSave"; id: number }
  | { t: "stats"; id: number; reset?: boolean }
  | { t: "step"; id: number; frames: number }
  | { t: "destroy" };

export type FromWorker =
  | { t: "ready"; initMs: number; sampleRate: number }
  | { t: "loaded"; ms: number; sampleRate: number }
  | { t: "frame"; buf: ArrayBuffer; frames: number; inputSeq: number; coreMs: number }
  | { t: "audio"; samples: Float32Array; rate: number }
  | { t: "save"; id: number; data: Uint8Array | null; dirty: boolean }
  | { t: "stats"; id: number; stats: RunnerStats }
  | { t: "stepped"; id: number }
  | { t: "error"; message: string };
