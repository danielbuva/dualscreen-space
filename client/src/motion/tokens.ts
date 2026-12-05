/**
 * DualScreen Space motion tokens: the one source of timing, easing and spring
 * physics for the canvas OS, the React shell and the 3D hardware.
 *
 * Character: mid-2000s handheld UI. Motion is quick and decisive (most moves
 * finish inside 4-10 frames at 60 Hz), settles with a firm ease-out, and uses a
 * small overshoot only for physical things (springs, cartridges, the stylus).
 * Nothing waits on decoration: input is acknowledged on the same frame.
 *
 * CSS mirrors these values as custom properties in styles.css (--motion-*).
 */

/** Durations in milliseconds. Frame counts assume 60 Hz. */
export const duration = {
  /** Press/release acknowledgement (button depress, key flash). 2 frames. */
  instant: 33,
  /** Cursor/selection hops, small toggles. 5 frames. */
  quick: 83,
  /** Menu item slides, tab changes, panel content swaps. 8 frames. */
  short: 133,
  /** Screen-to-screen pushes, sheet entrances. 12 frames. */
  medium: 200,
  /** Whole-screen fades (app launch, power), lid and cartridge travel. 18 frames. */
  long: 300,
  /** Boot/shutdown choreography steps. */
  ceremony: 500,
} as const;

/** Stagger between siblings in a choreographed entrance (1 frame). */
export const stagger = 16;

export type Ease = (t: number) => number;

/** Cubic-bezier easing evaluated on the CPU (canvas OS and 3D). */
export function bezier(x1: number, y1: number, x2: number, y2: number): Ease {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const sx = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sy = (t: number) => ((ay * t + by) * t + cy) * t;
  const dx = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 6; i++) {
      const err = sx(t) - x;
      const d = dx(t);
      if (Math.abs(err) < 1e-5 || Math.abs(d) < 1e-6) break;
      t -= err / d;
    }
    return sy(Math.min(1, Math.max(0, t)));
  };
}

/** Easing curves as CSS strings; `ease` holds the matching JS functions. */
export const curve = {
  /** Default for anything entering or moving into place: fast start, firm settle. */
  out: "cubic-bezier(0.2, 0.7, 0.2, 1)",
  /** Things leaving the screen: accelerate away, no lingering. */
  in: "cubic-bezier(0.5, 0, 0.8, 0.4)",
  /** Moves that start and end at rest on screen (scroll, reposition). */
  inOut: "cubic-bezier(0.45, 0, 0.25, 1)",
  /** Physical pop with a hint of overshoot (cartridge spring, stylus seat). */
  pop: "cubic-bezier(0.3, 1.35, 0.5, 1)",
  /** Linear, for progress and continuous scrolls only. */
  linear: "linear",
} as const;

export const ease = {
  out: /* @__PURE__ */ bezier(0.2, 0.7, 0.2, 1),
  in: /* @__PURE__ */ bezier(0.5, 0, 0.8, 0.4),
  inOut: /* @__PURE__ */ bezier(0.45, 0, 0.25, 1),
  pop: /* @__PURE__ */ bezier(0.3, 1.35, 0.5, 1),
  linear: (t: number) => t,
} satisfies Record<keyof typeof curve, Ease>;

/** Damped springs for physical parts. Stiffness in 1/s², damping ratio dimensionless. */
export const spring = {
  /** Buttons returning after release: crisp, no visible wobble. */
  button: { stiffness: 900, damping: 1 },
  /** Cartridge push-push and seat: one small overshoot. */
  latch: { stiffness: 520, damping: 0.62 },
  /** Stylus sliding in/out of its silo. */
  stylus: { stiffness: 260, damping: 0.8 },
  /** Hinge settling, with inertia scaled by the lid of each model. */
  lid: { stiffness: 145, damping: 0.78 },
  /** Camera orbit/zoom glide after release. */
  camera: { stiffness: 120, damping: 1 },
  /** Console deck and shared keys settle without overshoot from rest. */
  menu: { stiffness: 256, damping: 1 },
} as const;

export const menuMotion = {
  settle: 540,
  tail: 90,
  exit: 150,
  enterDelay: 50,
  enter: 280,
  scale: 0.96,
} as const;

export type SpringConfig = { stiffness: number; damping: number };

/**
 * Advance a damped spring by `dt` seconds toward `target`, sub-stepping for
 * stability. Mutates and returns `state`. Interruptible: just change `target`.
 */
export function stepSpring(state: { x: number; v: number }, target: number, cfg: SpringConfig, dt: number) {
  const c = 2 * Math.sqrt(cfg.stiffness) * cfg.damping;
  let left = Math.min(dt, 0.25);
  while (left > 0) {
    const h = Math.min(left, 1 / 240);
    state.v += (cfg.stiffness * (target - state.x) - c * state.v) * h;
    state.x += state.v * h;
    left -= h;
  }
  if (Math.abs(target - state.x) < 1e-4 && Math.abs(state.v) < 1e-3) {
    state.x = target;
    state.v = 0;
  }
  return state;
}

/**
 * True when the user asked the OS to reduce motion. Cheap enough to call per frame.
 * Query afresh each time: WebKit only refreshes a held MediaQueryList when it dispatches the
 * change event, which can trail the setting by several frames.
 */
export function prefersReducedMotion() {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Duration to actually use: collapses to 0 (or a short cross-fade) under reduced motion. */
export function motionMs(ms: number, reducedMs = 0) {
  return prefersReducedMotion() ? reducedMs : ms;
}

/**
 * A tiny reusable tween clock for the canvas OS: `progress(now)` returns the
 * eased 0..1 value; `retarget` restarts from the current value so rapid input
 * reverses smoothly instead of snapping.
 */
export class Tween {
  private from = 0;
  private to = 0;
  private start = 0;
  constructor(private ms: number, private easing: Ease = ease.out, initial = 0) {
    this.from = this.to = initial;
  }
  value(now: number) {
    const ms = motionMs(this.ms);
    if (ms <= 0) return this.to;
    const t = Math.min(1, (now - this.start) / ms);
    return this.from + (this.to - this.from) * this.easing(t);
  }
  retarget(to: number, now: number, ms = this.ms) {
    this.from = this.value(now);
    this.to = to;
    this.start = now;
    this.ms = ms;
  }
  done(now: number) {
    return now - this.start >= motionMs(this.ms);
  }
  get target() {
    return this.to;
  }
}
