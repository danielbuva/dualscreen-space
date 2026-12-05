/**
 * Drives a PcCore in real time: pacing, input, frame and audio hand-off and
 * statistics. Identical code runs inside the Web Worker (worker.ts) and on the
 * main thread (MainThreadCore), so the two modes are directly comparable.
 */
import { PcCore } from "./abi";
import { Pacer } from "./pacer";
import { DS_FPS, DS_H, DS_W, type InputState } from "./types";

export const FRAME_BYTES = DS_W * DS_H * 2 * 4;

export interface RunnerSink {
  /** A free buffer for the next presented frame, or null if the consumer is behind. */
  acquire(): Uint8ClampedArray | null;
  frame(buf: Uint8ClampedArray, meta: FrameMeta): void;
  audio(samples: Float32Array, rate: number): void;
}

export interface FrameMeta {
  /** Emulated frames completed. */
  frames: number;
  /** Highest input sequence number applied before this frame was emulated. */
  inputSeq: number;
  /** Wall ms spent in the core for this frame. */
  coreMs: number;
}

export interface RunnerStats {
  frames: number;
  drawn: number;
  presented: number;
  /** Frames the pacer abandoned (could not keep up). */
  paceDropped: number;
  /** Frames emulated but not presented because the consumer held every buffer. */
  displayDropped: number;
  /** Wall time covered by these stats, ms. */
  wallMs: number;
  /** Total wall time spent inside the core, ms. */
  coreMs: number;
  /** Core time per emulated frame, ms. */
  p50: number;
  p95: number;
  p99: number;
  max: number;
  wasmBytes: number;
  lastFrameMs: number;
}

const MAX_SAMPLES = 1 << 16;

export class CoreRunner {
  // Half a frame of lead absorbs timer jitter (see Pacer.leadMs).
  readonly pacer: Pacer;
  private running = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private channel: MessageChannel | null = null;
  private inputSeq = 0;
  private stats = this.blank();
  private samples = new Float32Array(MAX_SAMPLES);
  private nSamples = 0;
  private statsFrom = 0;
  private lastFrameMs = 0;

  constructor(readonly core: PcCore, private sink: RunnerSink, frameRate = DS_FPS) {
    this.pacer = new Pacer(1, 3, frameRate, 8);
  }

  private blank() {
    return { frames: 0, drawn: 0, presented: 0, paceDropped: 0, displayDropped: 0, coreMs: 0 };
  }

  setInput(input: InputState, seq: number, lid = false) {
    this.inputSeq = seq;
    this.core.setInput(input.keys, input.touch.down, input.touch.x, input.touch.y, lid);
  }

  setSpeed(speed: number) {
    this.pacer.speed = speed;
    this.pacer.reset(performance.now());
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.pacer.reset(performance.now());
    this.schedule(0);
  }

  stop() {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.channel?.port1.close();
    this.channel?.port2.close();
    this.channel = null;
  }

  get isRunning() {
    return this.running;
  }

  /** Emulate `n` frames synchronously (tests, warm-up). */
  step(n: number, draw = true) {
    for (let i = 0; i < n; i++) this.emulate(draw && i === n - 1);
  }

  private schedule(ms: number) {
    if (!this.running) return;
    if (ms <= 0) {
      // setTimeout(0) is clamped to ≥4 ms when nested; a MessageChannel hop is not.
      if (!this.channel) {
        this.channel = new MessageChannel();
        this.channel.port1.onmessage = () => this.tick();
      }
      this.channel.port2.postMessage(0);
    } else {
      this.timer = setTimeout(() => this.tick(), ms);
    }
  }

  private tick() {
    this.timer = null;
    if (!this.running) return;
    if (this.pacer.speed <= 0) {
      // Unthrottled: run for a slice, then yield so messages (input, stop) get through.
      const until = performance.now() + 12;
      do this.emulate(true);
      while (performance.now() < until && this.running);
      this.schedule(0);
      return;
    }
    const d = this.pacer.decide(performance.now());
    this.stats.paceDropped += d.dropped;
    for (let i = 0; i < d.run; i++) this.emulate(i === d.run - 1);
    // Measure the wait *after* emulating: frames take real time.
    // Never spin: at least a 1 ms timer (browsers may clamp to 4 ms; the lead absorbs it).
    this.schedule(Math.max(1, Math.floor(this.pacer.msUntilNext(performance.now()))));
  }

  private emulate(draw: boolean) {
    const seq = this.inputSeq;
    const t0 = performance.now();
    this.core.runFrame(draw);
    const dt = performance.now() - t0;
    this.lastFrameMs = dt;
    const s = this.stats;
    s.frames++;
    s.coreMs += dt;
    if (this.nSamples < MAX_SAMPLES) this.samples[this.nSamples++] = dt;
    const audio = this.core.drainAudio();
    if (audio.length) this.sink.audio(audio, this.core.outputRate);
    if (!draw) return;
    s.drawn++;
    const buf = this.sink.acquire();
    if (!buf) {
      s.displayDropped++;
      return;
    }
    this.core.readFrame(buf);
    s.presented++;
    this.sink.frame(buf, { frames: s.frames, inputSeq: seq, coreMs: dt });
  }

  resetStats() {
    this.stats = this.blank();
    this.nSamples = 0;
    this.statsFrom = performance.now();
  }

  getStats(): RunnerStats {
    const sorted = Array.from(this.samples.subarray(0, this.nSamples)).sort((a, b) => a - b);
    const pick = (q: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : 0);
    return {
      ...this.stats,
      wallMs: performance.now() - this.statsFrom,
      p50: pick(0.5),
      p95: pick(0.95),
      p99: pick(0.99),
      max: sorted.length ? sorted[sorted.length - 1] : 0,
      wasmBytes: this.core.wasmBytes(),
      lastFrameMs: this.lastFrameMs,
    };
  }
}
