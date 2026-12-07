import { duration } from "../motion/tokens";
import type { SoundName, StrokeSound, StrokeTool } from "./types";

let ac: AudioContext | null = null;
let master: GainNode | null = null;
let volume = 0.5;
const audioListeners = new Set<() => void>();
const gestures = ["pointerdown", "pointerup", "touchend", "keydown", "click"] as const;
let gestureTime = -Infinity;
let pendingCue: readonly Note[] | undefined;

export function getAudioContext() {
  return ac?.state === "closed" ? null : ac;
}

export function audioRunning() {
  return ac?.state === "running";
}

export function onAudioState(fn: () => void) {
  audioListeners.add(fn);
  return () => audioListeners.delete(fn);
}

function audioStateChanged() {
  if (audioRunning() && pendingCue) {
    const notes = pendingCue;
    pendingCue = undefined;
    if (performance.now() - gestureTime < duration.short) playNotes(notes);
  }
  for (const listener of audioListeners) listener();
}

export function unlockAudio(event: Event) {
  if (!event.isTrusted || audioRunning() || (event as KeyboardEvent).key === "Tab") return;
  const now = performance.now();
  if (now - gestureTime >= duration.short) pendingCue = undefined;
  gestureTime = now;
  // Classify Web Audio as playback on browsers that expose AudioSession, so
  // iOS routes it with media volume even when its ringer switch is silent.
  try {
    const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
    if (session) session.type = "playback";
  } catch { /* Audio still works in the default session. */ }
  if (!getAudioContext() && deferContextCreation()) {
    // Chromium's first AudioContext blocks the main thread for about 130 ms
    // while its audio service starts. Its autoplay policy honours sticky
    // activation, so create the context after this gesture's frame instead of
    // delaying the frame that answers it. The gesture's cue waits in pendingCue.
    awaitingContext = true;
    if (navigator.userActivation?.hasBeenActive) afterPaint(startAudio);
    return;
  }
  startAudio();
}

function startAudio() {
  awaitingContext = false;
  try {
    if (!getAudioContext()) {
      const ctx = new AudioContext();
      const output = ctx.createGain();
      output.gain.value = volume;
      output.connect(ctx.destination);
      ctx.onstatechange = audioStateChanged;
      ac = ctx;
      master = output;
    }
    // A non-mouse pointer may need its release before activation. Retry on
    // the next gesture even if this resume request is still pending.
    if (audioRunning()) audioStateChanged();
    else void ac?.resume().catch(() => {});
  } catch {
    // Browsers or embedded pages can disable Web Audio.
  }
}

let awaitingContext = false;
let paintQueued = false;

/** Only Chromium exposes User-Agent Client Hints; WebKit and Gecko keep creating within the gesture. */
function deferContextCreation() {
  return typeof navigator !== "undefined" && "userAgentData" in navigator && typeof requestAnimationFrame === "function";
}

function afterPaint(fn: () => void) {
  if (paintQueued) return;
  paintQueued = true;
  let done = false;
  const run = () => {
    if (done) return;
    done = true;
    paintQueued = false;
    fn();
  };
  // The frame callback runs before that frame's paint; the next task follows it.
  requestAnimationFrame(() => setTimeout(run, 0));
  setTimeout(run, 100);
}

let prewarmed = false;

/**
 * Start Chromium's audio service while the page is idle, without creating an
 * AudioContext before a gesture. Listing devices needs no permission, returns
 * unlabelled entries that are discarded, and makes the later AudioContext
 * construction take a few milliseconds instead of about 130 ms.
 */
function prewarmAudio() {
  if (prewarmed || !deferContextCreation()) return;
  prewarmed = true;
  const warm = () => {
    if (getAudioContext() || volume === 0) return;
    void navigator.mediaDevices?.enumerateDevices?.().catch(() => {});
  };
  if (typeof requestIdleCallback === "function") requestIdleCallback(warm, { timeout: 2000 });
  else setTimeout(warm, 1000);
}

export function installAudioUnlock() {
  prewarmAudio();
  const onGesture = (event: Event) => {
    // Let the dedicated control complete activation through its own click.
    if (!(event.target as Element | null)?.closest?.(".sound-unlock")) unlockAudio(event);
  };
  const controller = new AbortController();
  const options = { capture: true, passive: true, signal: controller.signal };
  for (const type of gestures) window.addEventListener(type, onGesture, options);
  return () => controller.abort();
}

const volumeListeners = new Set<(v: number) => void>();

export function setVolume(v: number) {
  volume = Math.max(0, Math.min(1, v));
  if (master) master.gain.value = volume;
  for (const fn of volumeListeners) fn(volume);
}
/** Follow the console's volume slider (game audio). Returns an unsubscribe. */
export function onVolume(fn: (v: number) => void) {
  volumeListeners.add(fn);
  return () => volumeListeners.delete(fn);
}
export function getVolume() {
  return volume;
}

/**
 * One voice: an oscillator note, or band-passed white noise when `type` is
 * "noise" (freq = band centre).
 */
export type Note = readonly [freq: number, durationMs: number, startMs?: number, type?: OscillatorType | "noise", gain?: number];

let noiseBuf: AudioBuffer | null = null;
function noise(ctx: AudioContext) {
  if (!noiseBuf) {
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate / 2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  return noiseBuf;
}

// A brisk articulated figure ends on a soft, slightly longer bell tone.
function phrase(step: number, ...pitches: number[]): Note[] {
  return pitches.map((pitch, i) => i === pitches.length - 1
    ? [pitch, step * 1.5, i * step, "sine"]
    : [pitch, step, i * step]);
}

const receive = phrase(59, 1320, 990);

// Quick triangle blips for navigation, with softer bell partials for longer cues.
const SOUNDS: Record<SoundName, readonly Note[]> = {
  tap: [[1220, 32]],
  key: [[1510, 24]],
  cursor: [[925, 24]],
  select: phrase(35, 840, 1210),
  back: phrase(30, 960, 640),
  open: phrase(45, 730, 1160),
  close: phrase(33, 1080, 710),
  send: phrase(48, 760, 1040, 1460),
  receive,
  join: phrase(55, 620, 1070),
  leave: phrase(58, 990, 560),
  error: phrase(73, 315, 237),
  boot: [
    [615, 140, 0, "sine"], [818, 170, 88], [1227, 290, 170, "sine", 0.19],
    [2518, 165, 176, "sine", 0.039],
  ],
  powerOff: phrase(65, 1090, 785, 490),
  wake: phrase(42, 1010, 1550),
  lidSleep: phrase(38, 865, 575),
  alarm: [[1400, 80], [1880, 80, 105], [1400, 80, 250], [1880, 120, 355]],
  brightness: [[1640, 42]],

  // PictureChat textures and room notifications.
  enter: phrase(75, 510, 751, 1020, 1510),
  birthday: [[980, 70, 300], [1220, 70, 365], [1520, 70, 430], [2060, 220, 495, "sine"]],
  // Touch-down contact: a dry graphite tick, or a duller rubber press.
  pen: [[3400, 16, 0, "noise", 0.07]],
  erase: [[1150, 26, 0, "noise", 0.09]],
  // Each tool answers with its own short figure instead of a generic tap.
  toolPen: phrase(22, 1380, 1840),
  toolRainbow: [...phrase(22, 1380, 1840), [2760, 70, 40, "sine", 0.05], [3680, 90, 70, "sine", 0.035]],
  toolEraser: phrase(24, 1040, 820),
  toolThick: [[660, 34], [990, 30, 6, "sine", 0.05]],
  toolThin: [[1570, 26]],
  toolKeyboard: phrase(20, 1180, 1480),
  // A letter lifts off its key: a light upward flick, answered later by `drop`.
  pickup: [[1730, 22, 0, "noise", 0.05], [1690, 26, 6], [2260, 32, 22, "sine", 0.06]],
  clear: [[1740, 120, 0, "noise"], [670, 112, 44, "noise"]],
  copy: phrase(43, 1120, 1120, 1600),
  scroll: [[1840, 18]],
  drop: phrase(24, 1240, 920),
  receiveRainbow: [
    ...receive, [2010, 54, 108, "sine", 0.067],
    [3310, 99, 154, "sine", 0.051],
  ],
};

export function sfx(name: SoundName) {
  playNotes(SOUNDS[name]);
}

export function playNotes(notes: readonly Note[]) {
  if (volume === 0) return;
  if (!ac || !master) {
    if (awaitingContext && performance.now() - gestureTime < duration.short) pendingCue = notes;
    return;
  }
  if (!audioRunning()) {
    // Keep the immediate input cue if the first resume completes a frame late.
    if (performance.now() - gestureTime < duration.short) pendingCue = notes;
    return;
  }
  const ctx = ac;
  const t0 = ctx.currentTime + 0.005;
  for (const [f, length, offset = 0, type = "triangle", g = length <= 24 ? 0.08 : 0.13] of notes) {
    const s = offset / 1000;
    const d = length / 1000;
    const gn = ctx.createGain();
    gn.gain.setValueAtTime(0, t0 + s);
    gn.gain.linearRampToValueAtTime(g, t0 + s + (type === "noise" ? 0.001 : 0.0025));
    gn.gain.exponentialRampToValueAtTime(0.0001, t0 + s + d);
    let src: AudioScheduledSourceNode;
    if (type === "noise") {
      const n = ctx.createBufferSource();
      const buffer = noise(ctx);
      n.buffer = buffer;
      // Random offset so rapid repeats don't sound like the same click.
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = f;
      bp.Q.value = 1.4;
      n.connect(bp).connect(gn);
      src = n;
      n.start(t0 + s, Math.random() * (buffer.duration - d));
    } else {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = f;
      o.connect(gn);
      src = o;
      o.start(t0 + s);
    }
    gn.connect(master);
    src.onended = () => gn.disconnect();
    src.stop(t0 + s + d);
  }
}

const silentStroke: StrokeSound = { move() {}, end() {} };

// Bands and levels for the two textures: graphite is a bright, narrow hiss;
// the eraser is a lower, wider rub with more body.
const STROKE = {
  pen: { band: 2300, sweep: 1500, q: 1.1, floor: 900, level: 0.11 },
  eraser: { band: 760, sweep: 520, q: 0.75, floor: 260, level: 0.14 },
} as const;
/** Stylus speed (screen px per ms) treated as a full, brisk stroke. */
const BRISK_SPEED = 0.45;
/**
 * Coalesced pointer samples can arrive in one synchronous burst; distance is
 * gathered until at least this much real input time has passed.
 */
const SPEED_SPAN_MS = 4;
/** Time constant (ms) for smoothing stylus speed across samples. */
const SPEED_SMOOTH_MS = 40;

/**
 * Stylus speed in screen px per ms, measured against each sample's own input
 * time rather than when it is handled, and smoothed over elapsed time so a
 * burst of samples counts no more than the time it really spans.
 */
export class StrokeSpeed {
  speed = 0;
  private pending = 0;
  constructor(private last: number) {}

  sample(distance: number, time: number) {
    this.pending += distance;
    const dt = time - this.last;
    if (dt < SPEED_SPAN_MS) return this.speed;
    const raw = this.pending / dt;
    this.pending = 0;
    this.last = time;
    this.speed += (raw - this.speed) * (1 - Math.exp(-dt / SPEED_SMOOTH_MS));
    return this.speed;
  }
}

/** How loud and bright the stroke is for a speed: 0 at rest, 1 for a brisk stroke. */
export function strokeAmount(speed: number) {
  return Math.min(1, Math.sqrt(Math.max(0, speed) / BRISK_SPEED));
}

/** Smoothing (s) for gain and filter changes: fast enough to track, slow enough not to click. */
const FOLLOW = 0.025;
/** How long the voice keeps sounding after the last movement before it settles to silence. */
const HOLD = 0.07;
const SETTLE = 0.05;
const RELEASE = 0.03;

let strokeNoiseBuf: AudioBuffer | null = null;
/** Two seconds of noise, long enough that looping it never reads as a repeat. */
function strokeNoise(ctx: AudioContext) {
  if (!strokeNoiseBuf || strokeNoiseBuf.sampleRate !== ctx.sampleRate) {
    strokeNoiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = strokeNoiseBuf.getChannelData(0);
    // Slightly grainy noise: occasional louder grains read as paper tooth.
    for (let i = 0; i < d.length; i++) {
      const grain = Math.random() < 0.02 ? 2.2 : 1;
      d[i] = (Math.random() * 2 - 1) * grain * 0.6;
    }
  }
  return strokeNoiseBuf;
}

/**
 * Start one continuous drawing voice: looped noise through a band-pass whose
 * loudness and brightness follow stylus speed. Movement swells it, a still
 * stylus lets it settle to silence, and `end` fades it out before stopping,
 * so a stroke never clicks or retriggers.
 */
export function startStroke(tool: StrokeTool, timeStamp = performance.now()): StrokeSound {
  if (!ac || !master || volume === 0 || !audioRunning()) return silentStroke;
  const ctx = ac;
  const shape = STROKE[tool];
  const src = ctx.createBufferSource();
  src.buffer = strokeNoise(ctx);
  src.loop = true;
  const low = ctx.createBiquadFilter();
  low.type = "highpass";
  low.frequency.value = shape.floor;
  const band = ctx.createBiquadFilter();
  band.type = "bandpass";
  band.frequency.value = shape.band;
  band.Q.value = shape.q;
  const gain = ctx.createGain();
  gain.gain.value = 0;
  src.connect(low).connect(band).connect(gain).connect(master);
  src.start(ctx.currentTime, Math.random() * 1.5);

  const speed = new StrokeSpeed(timeStamp);
  let ended = false;
  src.onended = () => gain.disconnect();
  return {
    move(distance, time = performance.now()) {
      if (ended) return;
      const amount = strokeAmount(speed.sample(distance, time));
      const t = ctx.currentTime;
      gain.gain.cancelScheduledValues(t);
      gain.gain.setTargetAtTime(shape.level * amount, t, FOLLOW);
      gain.gain.setTargetAtTime(0, t + HOLD, SETTLE);
      // The settle curve is far below hearing by now; land on true silence.
      gain.gain.setValueAtTime(0, t + HOLD + SETTLE * 6);
      band.frequency.cancelScheduledValues(t);
      band.frequency.setTargetAtTime(shape.band + shape.sweep * amount, t, FOLLOW);
    },
    end() {
      if (ended) return;
      ended = true;
      const t = ctx.currentTime;
      gain.gain.cancelScheduledValues(t);
      gain.gain.setTargetAtTime(0, t, RELEASE);
      src.stop(t + RELEASE * 6);
    },
  };
}
