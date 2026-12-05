import { describe, expect, it } from "vitest";
import { menuMotion } from "../motion/tokens";
import { menuSpring } from "./menuSpring";

describe("menu spring", () => {
  it("settles exactly at the target without bouncing from rest", () => {
    const spring = menuSpring({ values: [0, 200] }, [400, 100]);
    let previous = spring(0).values;
    for (let ms = 10; ms <= menuMotion.settle; ms += 10) {
      const { values } = spring(ms);
      expect(values[0]).toBeGreaterThanOrEqual(previous[0]);
      expect(values[0]).toBeLessThanOrEqual(400);
      expect(values[1]).toBeLessThanOrEqual(previous[1]);
      expect(values[1]).toBeGreaterThanOrEqual(100);
      previous = values;
    }
    expect(spring(menuMotion.settle)).toEqual({ values: [400, 100], velocity: [0, 0] });
  });

  it("starts a reversal at the painted position with the same signed velocity", () => {
    const opening = menuSpring({ values: [0, 200] }, [400, 100]);
    const interrupted = opening(90);
    const closing = menuSpring(interrupted, [0, 200]);
    for (const [index, velocity] of interrupted.velocity.entries()) {
      expect(closing(0).values[index]).toBeCloseTo(interrupted.values[index], 8);
      expect(closing(0).velocity[index]).toBeCloseTo(velocity, 8);
      expect(Math.sign(closing(1).values[index] - interrupted.values[index])).toBe(Math.sign(velocity));
    }
    expect(closing(menuMotion.settle).values).toEqual([0, 200]);
  });
});
