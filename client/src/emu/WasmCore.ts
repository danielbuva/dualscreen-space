/**
 * EmulatorCore for any core built with our pc_* ABI. Two execution modes with
 * identical behaviour so they can be compared:
 *   - "worker" (default): core + pacing in a dedicated Web Worker
 *   - "main": core + pacing on the main thread (fallback / comparison)
 * Static core assets are fetched only when `init()` is called.
 */
import { getAudioContext, onAudioState } from "../os/sound";
import { loadModule, PcCore } from "./abi";
import { AudioOut, type AudioStats } from "./audio";
import { CoreRunner, FRAME_BYTES, type RunnerStats } from "./runner";
import type { FromWorker, ToWorker } from "./protocol";
import { DS_H, DS_W, KEY, type BiosSet, type EmulatorCore, type FrameStats, type InputState } from "./types";

export interface WasmCoreConfig {
  name: string;
  version: string;
  /** URL of the Emscripten ES module glue (e.g. /cores/melonds/melonds.mjs). */
  url: string;
  /** Optional explicit .wasm URL (e.g. the SIMD build). */
  wasmUrl?: string;
  mode?: "worker" | "main";
  /** "worklet": the core plays audio itself (default). "callback": samples go to onAudio only. */
  audio?: "worklet" | "callback";
  /** Shared AudioContext (one per page is plenty). */
  audioContext?: AudioContext;
  /** Core options (libretro-style key/value), applied before the ROM loads. */
  options?: Record<string, string>;
  sampleRate?: number;
  frameRate?: number;
  pauseOnLid?: boolean;
}

const HALF = DS_W * DS_H * 4;

export class WasmCore implements EmulatorCore {
  readonly name: string;
  readonly version: string;
  private cfg: WasmCoreConfig;
  private frameFns = new Set<(top: Uint8ClampedArray, bottom: Uint8ClampedArray) => void>();
  private audioFns = new Set<(samples: Float32Array) => void>();
  private audioOut: AudioOut | null = null;
  private offAudioUnlock: (() => void) | undefined;
  private audioVolume = 1;
  private rate = 48000;
  private lastStats: FrameStats = { frames: 0, lastFrameMs: 0 };
  private keys = 0;
  private lid = false;
  private touch = { down: false, x: 0, y: 0 };
  private seq = 0;
  private saveMirror: Uint8Array | null = null;
  private saveMirrorDirty = false;
  private savePoll: ReturnType<typeof setInterval> | null = null;
  private running = false;
  /** Benchmark/diagnostic timings. */
  initMs = 0;
  loadMs = 0;
  /** Highest input sequence reflected in the last delivered frame. */
  lastFrameInputSeq = 0;

  // worker mode
  private worker: Worker | null = null;
  private pending = new Map<number, (m: FromWorker) => void>();
  private nextId = 1;
  private waiters: Array<{ t: FromWorker["t"]; resolve(m: FromWorker): void; reject(e: Error): void }> = [];

  // main mode
  private core: PcCore | null = null;
  private runner: CoreRunner | null = null;
  private pool: Uint8ClampedArray[] = [];

  constructor(cfg: WasmCoreConfig) {
    this.cfg = { mode: "worker", audio: "worklet", sampleRate: 48000, ...cfg };
    this.name = cfg.name;
    this.version = cfg.version;
  }

  get mode() {
    return this.cfg.mode!;
  }

  get sampleRate() {
    return this.rate;
  }

  async init(opts: { bios?: BiosSet } = {}) {
    const t0 = performance.now();
    if (this.cfg.audio === "worklet") {
      const shared = getAudioContext();
      const ctx = this.cfg.audioContext ?? (shared?.state === "running" ? shared : null);
      if (ctx) {
        this.connectAudio(ctx);
        await this.audioOut?.whenReady();
      } else {
        // Gamepads and restored sessions can launch without a browser gesture.
        // Until sound is authorized the worker uses its regular sample messages.
        this.offAudioUnlock = onAudioState(() => {
          const unlocked = getAudioContext();
          if (unlocked?.state !== "running") return;
          this.offAudioUnlock?.();
          this.offAudioUnlock = undefined;
          this.connectAudio(unlocked);
        });
      }
    }
    if (this.cfg.mode === "worker") {
      this.worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: `emu-${this.name}` });
      this.worker.onmessage = (e: MessageEvent<FromWorker>) => this.onWorker(e.data);
      this.worker.onerror = (e) => this.fail(new Error(e.message || "emulator worker failed"));
      // No port when audio plays on the main thread: the worker then posts samples here.
      const audio = (this.audioOut ? await this.audioOut.feedPort() : null) ?? undefined;
      const ready = this.wait("ready");
      this.send(
        { t: "init", url: this.cfg.url, wasmUrl: this.cfg.wasmUrl, sampleRate: this.cfg.sampleRate!, frameRate: this.cfg.frameRate, bios: opts.bios, options: this.cfg.options, audio },
        audio ? [audio] : [],
      );
      const m = (await ready) as Extract<FromWorker, { t: "ready" }>;
      this.initMs = m.initMs;
    } else {
      const { module, initMs } = await loadModule(this.cfg.url, this.cfg.wasmUrl);
      this.initMs = initMs;
      this.core = new PcCore(module, this.cfg.sampleRate);
      for (const [k, v] of Object.entries(this.cfg.options ?? {})) this.core.setOption(k, v);
      if (opts.bios) this.core.setBios(opts.bios);
      for (let i = 0; i < 3; i++) this.pool.push(new Uint8ClampedArray(FRAME_BYTES));
      this.runner = new CoreRunner(this.core, {
        acquire: () => this.pool.pop() ?? null,
        frame: (buf, meta) => {
          this.deliver(buf, meta.frames, meta.coreMs, meta.inputSeq);
          this.pool.push(buf);
        },
        audio: (samples, rate) => this.deliverAudio(samples, rate),
      }, this.cfg.frameRate);
    }
    // Total including worker startup (initMs from the core covers fetch+compile only).
    this.initMs = Math.max(this.initMs, performance.now() - t0);
  }

  async loadRom(rom: Uint8Array, save?: Uint8Array | null) {
    this.saveMirror = save ? save.slice() : null;
    this.saveMirrorDirty = false;
    if (this.worker) {
      const loaded = this.wait("loaded");
      const romCopy = rom.slice();
      const saveCopy = save ? save.slice() : null;
      this.send({ t: "load", rom: romCopy, save: saveCopy }, [romCopy.buffer, ...(saveCopy ? [saveCopy.buffer] : [])]);
      const m = (await loaded) as Extract<FromWorker, { t: "loaded" }>;
      this.loadMs = m.ms;
      this.rate = m.sampleRate;
    } else {
      const t0 = performance.now();
      this.core!.load(rom, save);
      this.runner!.resetStats();
      this.loadMs = performance.now() - t0;
      this.rate = this.core!.outputRate;
    }
    this.audioOut?.flush();
  }

  start() {
    this.running = true;
    // The standalone emulator lab can supply and manage its own context.
    if (this.cfg.audioContext?.state === "suspended") void this.cfg.audioContext.resume().catch(() => {});
    this.refreshAudio();
    if (!this.cfg.pauseOnLid || !this.lid) this.setPacing(true);
    this.startSavePoll();
  }

  pause() {
    this.running = false;
    this.setPacing(false);
    this.stopSavePoll();
    this.refreshAudio();
  }

  resume() {
    if (!this.running) this.start();
  }

  private setPacing(active: boolean) {
    if (this.worker) this.send({ t: active ? "start" : "pause" });
    else if (active) this.runner?.start();
    else this.runner?.stop();
  }

  setInput(input: InputState) {
    this.keys = input.keys;
    this.touch = { ...input.touch };
    this.pushInput();
  }

  setLid(closed: boolean) {
    const changed = closed !== this.lid;
    this.lid = closed;
    this.pushInput();
    if (changed && this.cfg.pauseOnLid && this.running) this.setPacing(!closed);
  }

  private pushInput() {
    const seq = ++this.seq;
    const input: InputState = { keys: this.keys & 0xfff, touch: this.touch };
    const lid = this.lid || (this.keys & KEY.LID) !== 0;
    this.refreshAudio();
    if (this.worker) this.send({ t: "input", input, seq, lid });
    else this.runner?.setInput(input, seq, lid);
  }

  /** Sequence number of the last setInput(); compare with lastFrameInputSeq. */
  get inputSeq() {
    return this.seq;
  }

  setSpeed(speed: number) {
    if (this.worker) this.send({ t: "speed", speed });
    else this.runner?.setSpeed(speed);
  }

  setVolume(volume: number) {
    this.audioVolume = volume;
    this.audioOut?.setVolume(volume);
  }

  private connectAudio(ctx: AudioContext) {
    this.audioOut = new AudioOut(ctx);
    this.audioOut.setVolume(this.audioVolume);
    this.refreshAudio();
  }

  private refreshAudio() {
    this.audioOut?.setActive(this.running && !this.lid && (this.keys & KEY.LID) === 0);
  }

  onFrame(fn: (top: Uint8ClampedArray, bottom: Uint8ClampedArray) => void) {
    this.frameFns.add(fn);
    return () => this.frameFns.delete(fn);
  }

  onAudio(fn: (samples: Float32Array) => void) {
    this.audioFns.add(fn);
    return () => this.audioFns.delete(fn);
  }

  readSave(): Uint8Array | null {
    if (this.core) {
      this.saveMirrorDirty = false;
      this.core.takeSaveDirty();
      return this.core.readSave();
    }
    this.saveMirrorDirty = false;
    return this.saveMirror ? this.saveMirror.slice() : null;
  }

  saveDirty(): boolean {
    if (this.core) return this.core.saveDirty();
    return this.saveMirrorDirty;
  }

  async flushSave(): Promise<Uint8Array | null> {
    if (this.core) return this.core.readSave();
    const id = this.nextId++;
    const m = (await this.request({ t: "readSave", id }, id)) as Extract<FromWorker, { t: "save" }>;
    if (m.dirty || m.data) {
      this.saveMirror = m.data;
      if (m.dirty) this.saveMirrorDirty = true;
    }
    return m.data ? m.data.slice() : null;
  }

  stats(): FrameStats {
    return this.lastStats;
  }

  /** Detailed runner statistics (benchmarks). */
  async runnerStats(reset = false): Promise<RunnerStats> {
    if (this.runner) {
      const s = this.runner.getStats();
      if (reset) this.runner.resetStats();
      return s;
    }
    const id = this.nextId++;
    const m = (await this.request({ t: "stats", id, reset }, id)) as Extract<FromWorker, { t: "stats" }>;
    return m.stats;
  }

  /** Emulate frames immediately, outside real-time pacing (warm-up, tests). */
  async step(frames: number) {
    if (this.runner) return this.runner.step(frames);
    const id = this.nextId++;
    await this.request({ t: "step", id, frames }, id);
  }

  audioStats(): Promise<AudioStats | null> {
    return this.audioOut ? this.audioOut.stats() : Promise.resolve(null);
  }

  resetAudioStats() {
    this.audioOut?.resetStats();
  }

  async destroy() {
    this.stopSavePoll();
    this.running = false;
    if (this.worker) {
      this.send({ t: "destroy" });
      this.worker.terminate();
      this.worker = null;
    }
    this.runner?.stop();
    this.core?.unload();
    this.core = null;
    this.runner = null;
    this.frameFns.clear();
    this.audioFns.clear();
    this.offAudioUnlock?.();
    this.offAudioUnlock = undefined;
    this.audioOut?.close();
    this.audioOut = null;
  }

  // ---- internals ----------------------------------------------------------

  private startSavePoll() {
    if (!this.worker || this.savePoll) return;
    this.savePoll = setInterval(() => void this.flushSave().catch(() => {}), 1000);
  }

  private stopSavePoll() {
    if (this.savePoll) clearInterval(this.savePoll);
    this.savePoll = null;
  }

  private deliver(buf: Uint8ClampedArray, frames: number, coreMs: number, inputSeq: number) {
    this.lastStats = { frames, lastFrameMs: coreMs };
    this.lastFrameInputSeq = inputSeq;
    const top = buf.subarray(0, HALF);
    const bottom = buf.subarray(HALF, HALF * 2);
    for (const fn of this.frameFns) fn(top, bottom);
  }

  private deliverAudio(samples: Float32Array, rate: number) {
    this.rate = rate;
    for (const fn of this.audioFns) fn(samples);
    if (this.audioOut) this.audioOut.push(samples, rate);
  }

  private send(m: ToWorker, transfer: Transferable[] = []) {
    this.worker?.postMessage(m, transfer);
  }

  private wait(t: FromWorker["t"]): Promise<FromWorker> {
    return new Promise((resolve, reject) => this.waiters.push({ t, resolve, reject }));
  }

  private request(m: ToWorker, id: number): Promise<FromWorker> {
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      this.send(m);
    });
  }

  private errorFns = new Set<(e: Error) => void>();

  /** The core crashed (worker error, wasm trap). Returns an unsubscribe. */
  onError(fn: (e: Error) => void) {
    this.errorFns.add(fn);
    return () => this.errorFns.delete(fn);
  }

  private fail(err: Error) {
    for (const w of this.waiters.splice(0)) w.reject(err);
    console.error(`[emu:${this.name}]`, err);
    for (const fn of this.errorFns) fn(err);
  }

  private onWorker(m: FromWorker) {
    switch (m.t) {
      case "frame": {
        const buf = new Uint8ClampedArray(m.buf);
        this.deliver(buf, m.frames, m.coreMs, m.inputSeq);
        this.send({ t: "release", buf: m.buf }, [m.buf]);
        return;
      }
      case "audio":
        this.deliverAudio(m.samples, m.rate);
        return;
      case "error":
        this.fail(new Error(m.message));
        return;
      case "save":
      case "stats":
      case "stepped": {
        const fn = this.pending.get(m.id);
        this.pending.delete(m.id);
        fn?.(m);
        return;
      }
      default: {
        const i = this.waiters.findIndex((w) => w.t === m.t);
        if (i >= 0) this.waiters.splice(i, 1)[0].resolve(m);
      }
    }
  }
}
