import { Group, PerspectiveCamera } from "three";
import { describe, expect, it } from "vitest";
import { projectLidOpening } from "../../../client/src/hardware/lidGrab";

function opening(x: number, y: number, z: number, angle = 0, roll = 0) {
  const body = new Group();
  const lid = new Group();
  lid.rotation.x = -angle;
  body.add(lid);
  const camera = new PerspectiveCamera(30, 10 / 7);
  camera.position.set(x, y, z);
  camera.lookAt(0, 0, 0);
  camera.rotateZ(roll);
  return projectLidOpening(lid, 6, camera, 1000, 700);
}

describe("projected lid drag", () => {
  it("points up from straight on at both the closed and wide-open stops", () => {
    for (const angle of [0, Math.PI * 5 / 6, Math.PI]) {
      expect(opening(0, 25, 25, angle).toArray()).toEqual([0, -1]);
    }
  });

  it("opens left on the left profile and right on the right profile", () => {
    const left = opening(-35, 7, 0);
    const right = opening(35, 7, 0);
    expect(left.x).toBeLessThan(-0.65);
    expect(right.x).toBeCloseTo(-left.x);
    expect(right.y).toBeCloseTo(left.y);
  });

  it("blends the axes continuously across the front quarter and follows camera roll", () => {
    const diagonal = opening(25, 20, 25);
    expect(diagonal.x).toBeGreaterThan(0.2);
    expect(diagonal.y).toBeLessThan(-0.5);
    expect(diagonal.distanceTo(opening(25.1, 20, 25))).toBeLessThan(0.01);
    expect(opening(0, 25, 25, 0, Math.PI / 2).x).toBeCloseTo(1);
  });

  it("has a dead zone when the edge's opening path is viewed end-on", () => {
    expect(opening(0, 33, -27).length()).toBeCloseTo(0);
    expect(opening(0.01, 33, -27).length()).toBeCloseTo(0);
    expect(opening(-0.01, 33, -27).length()).toBeCloseTo(0);
  });
});
