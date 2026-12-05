import { Matrix4, Mesh, MeshBasicMaterial, Quaternion, Raycaster, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { cartridgeGeometry } from "../../../client/src/hardware/cartridge/cardGeometry";
import {
  CARD_HEIGHT, CARD_THICKNESS, CARD_WIDTH, GUIDE_RADIUS, SNAP_ANGLE, SNAP_RADIUS,
  ADVANCE_CARD, DETENT_TRAVEL, advanceSlotFor, cardAtSlot, dragTravel, findSlotSnap, pressDepth, slotFrame, travelAtSlot,
} from "../../../client/src/hardware/cartridge/slot";
import { cartridgeFits } from "../../../client/src/hardware/cartridge/platform";
import { BASE_BOTTOM, BASE_TOP, FRONT, R } from "../../../client/src/hardware/dims";
import { LITE_CARTRIDGE_SLOTS } from "../../../client/src/hardware/models/DSLite";
import { DS_CARTRIDGE_SLOTS, DSI_CARTRIDGE_SLOTS, DSI_XL_CARTRIDGE_SLOTS } from "../../../client/src/hardware/models/Handheld";
import { DS_DIMENSIONS, DSI_DIMENSIONS, DSI_XL_DIMENSIONS } from "../../../client/src/hardware/models/dimensions";

const slot = LITE_CARTRIDGE_SLOTS.ds;

describe("cartridge slot", () => {
  it.each([
    [LITE_CARTRIDGE_SLOTS, R, BASE_TOP, BASE_BOTTOM, FRONT],
    ...([
      [DS_CARTRIDGE_SLOTS, DS_DIMENSIONS],
      [DSI_CARTRIDGE_SLOTS, DSI_DIMENSIONS],
      [DSI_XL_CARTRIDGE_SLOTS, DSI_XL_DIMENSIONS],
    ] as const).map(([slots, dims]) => [slots, dims.hingeRadius, -dims.lidThickness / 2,
      -dims.lidThickness / 2 - dims.baseThickness, dims.depth - dims.hingeRadius] as const),
  ] as const)("places the label-down DS opening in the rear base", (slots, radius, top, bottom, front) => {
    const frame = slotFrame(slots.ds);
    expect(frame.mouth.z).toBeCloseTo(-radius, 1);
    expect(frame.mouth.y + CARD_THICKNESS / 2).toBeLessThan(top);
    expect(frame.mouth.y - CARD_THICKNESS / 2).toBeGreaterThan(bottom);
    expect(frame.inward.toArray()).toEqual([0, 0, 1]);
    expect(new Vector3(0, 0, 1).applyQuaternion(frame.rotation).y).toBeCloseTo(-1);
    expect(CARD_HEIGHT - frame.depth).toBeGreaterThan(0.15);
    expect(CARD_HEIGHT - frame.depth).toBeLessThan(0.3);
    if (slots.gba) {
      expect(slots.gba.position[2]).toBe(front);
      expect(slots.gba.inward).toEqual([0, 0, -1]);
    }
  });

  it.each([
    ["phat", DS_CARTRIDGE_SLOTS], ["lite", LITE_CARTRIDGE_SLOTS],
    ["dsi", DSI_CARTRIDGE_SLOTS], ["dsixl", DSI_XL_CARTRIDGE_SLOTS],
  ] as const)("matches the model's lower opening on %s", (model, slots) => {
    const lower = advanceSlotFor(model);
    expect(lower).toEqual("gba" in slots ? slots.gba : undefined);
    expect(cartridgeFits("gba", model)).toBe(Boolean(lower));
    expect(cartridgeFits(undefined, model)).toBe(true);
    if (!lower) return;
    const frame = slotFrame(lower, undefined, "gba");
    expect(frame.pull).toBe(true);
    expect(travelAtSlot(frame, cardAtSlot(frame, frame.depth).position)).toBeCloseTo(frame.depth);
    expect(ADVANCE_CARD.height - frame.depth).toBeGreaterThan(0);
  });

  it("keeps the leading edge on the slot axis when the console moves", () => {
    const world = new Matrix4().makeRotationX(0.14).setPosition(4, 2, -1);
    const frame = slotFrame(slot, world);
    for (const travel of [0, frame.depth]) {
      const card = cardAtSlot(frame, travel);
      const leadingEdge = new Vector3(0, -CARD_HEIGHT / 2, 0).applyQuaternion(card.rotation).add(card.position);
      const expected = frame.mouth.clone().addScaledVector(frame.inward, travel);
      expect(leadingEdge.distanceTo(expected)).toBeCloseTo(0, 8);
    }
    const entry = cardAtSlot(frame, 0);
    expect(findSlotSnap(entry, frame).snapped).toBe(true);
    expect(travelAtSlot(frame, entry.position)).toBeCloseTo(0, 8);
  });

  it("snaps within both thresholds and gives a wider alignment hint", () => {
    const frame = slotFrame(slot);
    const candidate = (x: number, angle: number, travel = 0) => {
      const entry = cardAtSlot(frame, travel);
      return findSlotSnap({
        position: entry.position.add(new Vector3(x, 0, 0)),
        rotation: entry.rotation.clone().multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), angle)),
      }, frame);
    };
    expect(candidate(SNAP_RADIUS - 0.01, SNAP_ANGLE - 0.01).snapped).toBeTruthy();
    expect(candidate(SNAP_RADIUS + 0.01, 0)).toMatchObject({ snapped: false, nearby: true });
    expect(candidate(0, SNAP_ANGLE + 0.01)).toMatchObject({ snapped: false, nearby: true });
    expect(candidate(0, Math.PI)).toMatchObject({ snapped: false, nearby: true });
    expect(candidate(0, 0, 0.3)).toMatchObject({ snapped: false, nearby: true });
    expect(candidate(GUIDE_RADIUS + 0.01, 0)).toMatchObject({ snapped: false, nearby: false });
  });

  it("resists the last part of the push and leaves room to depress a seated card", () => {
    const depth = slot.depth;
    expect(dragTravel(-0.1, depth)).toBe(0);
    expect(dragTravel(1, depth)).toBe(1);
    expect(dragTravel(depth - 0.15, depth)).toBeLessThan(depth - DETENT_TRAVEL);
    expect(dragTravel(depth, depth)).toBeCloseTo(depth - DETENT_TRAVEL);
    expect(dragTravel(depth + 1, depth)).toBeCloseTo(depth - DETENT_TRAVEL);
    expect(pressDepth(depth)).toBeGreaterThan(depth);
    expect(pressDepth(depth)).toBeLessThan(CARD_HEIGHT);
  });
});

describe("procedural DS card", () => {
  it("has the specified dimensions and uses a single geometry group", () => {
    cartridgeGeometry.computeBoundingBox();
    const size = cartridgeGeometry.boundingBox!.getSize(new Vector3());
    expect(size.x).toBeCloseTo(CARD_WIDTH, 6);
    expect(size.y).toBeCloseTo(CARD_HEIGHT, 6);
    expect(size.z).toBeCloseTo(CARD_THICKNESS, 6);
    expect(cartridgeGeometry.groups).toHaveLength(0);
  });

  it("recesses the label and contacts and preserves the keyed top corner", () => {
    const material = new MeshBasicMaterial();
    const mesh = new Mesh(cartridgeGeometry, material);
    const front = new Vector3(0, 0, -1);
    const back = new Vector3(0, 0, 1);
    const hit = (x: number, y: number, dir: Vector3) => new Raycaster(new Vector3(x, y, -dir.z), dir).intersectObject(mesh)[0]?.point.z;
    expect(hit(0, 0, front)).toBeCloseTo(CARD_THICKNESS / 2 - 0.034);
    expect(hit(0, 1.24, front)).toBeCloseTo(CARD_THICKNESS / 2 - 0.034);
    expect(hit(0, -1.03, front)).toBeCloseTo(CARD_THICKNESS / 2);
    expect(hit(-1.63, 0, front)).toBeCloseTo(CARD_THICKNESS / 2);
    expect(hit(0, -1.28, back)).toBeLessThan(hit(0.083, -1.28, back)!);
    expect(hit(1.69, 1.59, front)).toBeUndefined();
    material.dispose();
  });

  it("uses push latches on all four game-card slots", () => {
    for (const slots of [LITE_CARTRIDGE_SLOTS, DS_CARTRIDGE_SLOTS, DSI_CARTRIDGE_SLOTS, DSI_XL_CARTRIDGE_SLOTS]) {
      expect(slots.ds.release).toBe("push");
    }
  });
});
