import { describe, expect, it } from "vitest";
import { StrokeSpeed, strokeAmount } from "../../../client/src/os/sound";

/**
 * A slow stroke (0.05 px/ms) delivered the way coalescing browsers do it: each
 * animation frame dispatches a batch of samples synchronously, but every sample
 * keeps its own real input time, 4 ms apart.
 */
function slowCoalescedStroke(speed: StrokeSpeed, start: number) {
  const amounts: number[] = [];
  for (let frame = 0; frame < 30; frame++) {
    for (let i = 1; i <= 4; i++) {
      const time = start + frame * 16 + i * 4;
      amounts.push(strokeAmount(speed.sample(0.05 * 4, time)));
    }
  }
  return amounts;
}

describe("stroke speed", () => {
  it("measures coalesced samples against their own input times, so a slow stroke stays quiet", () => {
    const speed = new StrokeSpeed(1000);
    const amounts = slowCoalescedStroke(speed, 1000);
    expect(speed.speed).toBeCloseTo(0.05, 2);
    // sqrt(0.05 / 0.45) ≈ 0.33: well short of the brisk-stroke ceiling, never saturated.
    expect(Math.max(...amounts)).toBeLessThan(0.4);
  });

  it("gathers samples that share one timestamp until real time has passed", () => {
    const speed = new StrokeSpeed(0);
    // Four samples handled together, with no time between them, then the burst's end.
    for (let i = 0; i < 4; i++) expect(speed.sample(1, 0)).toBe(0);
    speed.sample(0, 16);
    // 4 px over 16 ms = 0.25 px/ms, smoothed toward over one 16 ms step.
    expect(speed.speed).toBeCloseTo(0.25 * (1 - Math.exp(-16 / 40)), 5);
    expect(strokeAmount(speed.speed)).toBeLessThan(1);
  });

  it("still reaches full level for a genuinely brisk stroke", () => {
    const speed = new StrokeSpeed(0);
    for (let t = 8; t <= 200; t += 8) speed.sample(1.2 * 8, t);
    expect(strokeAmount(speed.speed)).toBe(1);
  });
});
