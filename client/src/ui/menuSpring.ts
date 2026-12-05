import { menuMotion, spring } from "../motion/tokens";

export type MotionSample = { values: readonly number[]; velocity?: readonly number[] };

/** Analytic critically damped spring. Velocity is in units per second. */
export function menuSpring(from: MotionSample, target: readonly number[]) {
  const frequency = Math.sqrt(spring.menu.stiffness);
  const modes = target.map((end, index) => {
    const offset = from.values[index] - end;
    return { end, offset, impulse: (from.velocity?.[index] ?? 0) + frequency * offset };
  });
  const rest = { values: target, velocity: target.map(() => 0) };

  return (ms: number) => {
    if (ms >= menuMotion.settle) return rest;
    const t = Math.max(0, ms) / 1000;
    const tail = Math.max(0, Math.min(1, (ms - menuMotion.settle + menuMotion.tail) / menuMotion.tail));
    // Ease the last fraction of a pixel to exactly rest, without a last-frame snap.
    const envelope = 1 - tail * tail * (3 - 2 * tail);
    const envelopeVelocity = -6 * tail * (1 - tail) * 1000 / menuMotion.tail;
    const decay = Math.exp(-frequency * t);
    const values: number[] = [];
    const velocity: number[] = [];
    for (const { end, offset, impulse } of modes) {
      const displacement = offset + impulse * t;
      values.push(end + displacement * decay * envelope);
      velocity.push(decay * ((impulse - frequency * displacement) * envelope + displacement * envelopeVelocity));
    }
    return { values, velocity };
  };
}

/** Sample once at navigation time. WAAPI advances the painted properties without frame callbacks. */
export function playMenuSpring(
  element: HTMLElement,
  from: MotionSample,
  target: readonly number[],
  paint: (values: readonly number[]) => Keyframe,
) {
  const sample = menuSpring(from, target);
  const intervals = 64;
  const step = menuMotion.settle / intervals;
  const frames = Array.from({ length: intervals + 1 }, (_, frame) => sample(step * frame).values);
  const animation = element.animate(frames.map(paint), menuMotion.settle);
  return { animation, read: () => {
    const ms = Math.max(0, Math.min(menuMotion.settle, Number(animation.currentTime ?? 0)));
    const index = Math.min(intervals - 1, Math.floor(ms / step));
    const fraction = ms / step - index;
    // Match the browser's interpolation between adjacent painted samples.
    const values = frames[index].map((value, property) => value + (frames[index + 1][property] - value) * fraction);
    return { values, velocity: sample(ms).velocity };
  } };
}
