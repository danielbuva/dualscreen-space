import { describe, expect, it } from "vitest";
import { flipFrom, revealInsets, spatialTarget } from "./menuGeometry";

describe("menu geometry", () => {
  it("inverts the measured layout from the current painted bounds", () => {
    expect(flipFrom(
      { left: 30, top: 140, width: 150, height: 100 },
      { left: 180, top: 16, width: 300, height: 400 },
    )).toBe("translate(-150px, 124px) scale(0.5, 0.25)");
  });

  it("starts a reveal against the edge nearest its launcher", () => {
    expect(revealInsets(
      { left: 340, top: 20, width: 80, height: 35 },
      { left: 80, top: 100, width: 300, height: 200 },
    )).toEqual([0, 0, 165, 220]);
  });

  it("prefers a control in the same row or column and ignores the opposite direction", () => {
    const origin = { left: 100, top: 100, width: 60, height: 40 };
    const targets = [
      { ...origin, left: 150, top: 160 },
      { ...origin, left: 190 },
      { ...origin, left: 20 },
      { ...origin, top: 200 },
    ];
    expect(spatialTarget(origin, targets, "ArrowRight")).toBe(1);
    expect(spatialTarget(origin, targets, "ArrowLeft")).toBe(2);
    expect(spatialTarget(origin, targets, "ArrowDown")).toBe(3);
    expect(spatialTarget(origin, targets, "ArrowUp")).toBe(-1);
  });
});
