import type { ThreeEvent } from "@react-three/fiber";
import { BoxGeometry, Group, Mesh, PerspectiveCamera, PlaneGeometry, Ray, Vector3 } from "three";
import { describe, expect, it, vi } from "vitest";
import { grabLid, lidGripBox, LID_GRIP_PROXY, projectLidOpening, rayGripsLid } from "../../../client/src/hardware/lidGrab";
import { DS_DIMENSIONS } from "../../../client/src/hardware/models/dimensions";
import { computePlayPose, FOV } from "../../../client/src/hardware/playPose";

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

  it("points up on the closed first-visit console in portrait", () => {
    const width = 390, height = 700;
    const pose = computePlayPose(width, height, { top: 22, bottom: 60, side: 14 }, DS_DIMENSIONS, false, false);
    const camera = new PerspectiveCamera(FOV, width / height);
    camera.position.copy(pose.position);
    camera.lookAt(pose.target);
    expect(projectLidOpening(new Group(), 5.8, camera, width, height).toArray()).toEqual([0, -1]);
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

describe("lid grab region", () => {
  it("covers both shell moldings edge to edge in hinge coordinates", () => {
    const outer = new BoxGeometry(14, 1, 8);
    const inner = new BoxGeometry(13, 0.5, 7);
    expect(lidGripBox({ geometry: outer, y: 0.25, z: 3.5 }, { geometry: inner, y: -0.5, z: 3.5 })).toEqual({
      position: [0, 0, 3.5], size: [14, 1.5, 8],
    });
  });

  it("allows the full inside surround while an oblique ray through the recessed LCD cannot grip", () => {
    const body = new Group();
    body.rotation.y = Math.PI / 3;
    const lid = new Group();
    lid.rotation.x = -Math.PI * 5 / 6;
    body.add(lid);
    const lcd = new Mesh(new PlaneGeometry(6, 4.5));
    lcd.position.set(0.1, -0.4, 3.5);
    lcd.rotation.set(Math.PI / 2, 0, 0.02);
    lid.add(lcd);
    const rayTo = (x: number, z: number, viewY = -12) => {
      const origin = lid.localToWorld(new Vector3(15, viewY, 9));
      const target = lid.localToWorld(new Vector3(x, -0.4, z));
      return new Ray(origin, target.sub(origin).normalize());
    };
    for (const [x, z] of [[0, 6.5], [-4, 3.5], [4, 3.5], [0, 0.7]]) {
      expect(rayGripsLid(rayTo(x, z), lid, lcd, false)).toBe(true);
    }
    expect(rayGripsLid(rayTo(2.95, 3.5), lid, lcd, false)).toBe(false);
    expect(rayGripsLid(rayTo(4, 3.5, 12), lid, lcd, false)).toBe(false);
    expect(rayGripsLid(rayTo(0, 3.5, 12), lid, lcd, true)).toBe(true);
  });

  it("leaves overlapping control hits to their own handlers when only the proxy reaches them", () => {
    const shell = new Group();
    const proxy = new Mesh();
    proxy.name = LID_GRIP_PROXY;
    const stopPropagation = vi.fn();
    const follow = vi.fn();
    const event = {
      button: 0, object: proxy, stopPropagation, intersections: [{ eventObject: shell }, { eventObject: new Mesh() }],
    } as unknown as ThreeEvent<PointerEvent>;
    grabLid(event, { shell, screenTop: 6, lcd: null }, follow, { lid: { current: 0 }, onLidDrag: vi.fn(), onLidTap: vi.fn() });
    expect(stopPropagation).not.toHaveBeenCalled();
    expect(follow).not.toHaveBeenCalled();
  });
});
