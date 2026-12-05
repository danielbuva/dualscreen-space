import { Matrix4, Quaternion, Vector3, MathUtils } from "three";
import type { CartridgePlatform } from "../../library/types";
import type { ConsoleModel } from "../../store/profile";
import { BASE_TOP, FRONT, TB } from "../dims";
import { DS_DIMENSIONS } from "../models/dimensions";
import type { CartridgeSlotGeometry } from "../types";

/** Card-local +Y points to the grip, +Z to the label. Dimensions are cm. */
export const CARD_WIDTH = 3.5;
export const CARD_HEIGHT = 3.3;
export const CARD_THICKNESS = 0.38;
export const GAME_CARD = { width: CARD_WIDTH, height: CARD_HEIGHT, thickness: CARD_THICKNESS };
export const ADVANCE_CARD = { width: 5.94, height: 4.15, thickness: 0.7 };

export function cartridgeSize(platform?: CartridgePlatform) {
  return platform === "gba" ? ADVANCE_CARD : GAME_CARD;
}

// The upper opening is supplied by the scene. Use the same hinge-local measurements
// as the model definitions for the two consoles with a lower opening.
const advanceSlots = {
  phat: {
    position: [0, -(DS_DIMENSIONS.lidThickness + DS_DIMENSIONS.baseThickness) / 2 + 0.14, DS_DIMENSIONS.depth - DS_DIMENSIONS.hingeRadius],
    inward: [0, 0, -1], labelNormal: [0, -1, 0], depth: 3.95,
  },
  lite: {
    position: [0, BASE_TOP - TB * 0.62, FRONT], inward: [0, 0, -1], labelNormal: [0, -1, 0], depth: 3.65,
  },
} satisfies Record<"phat" | "lite", CartridgeSlotGeometry>;

export function advanceSlotFor(model: ConsoleModel): CartridgeSlotGeometry | undefined {
  return model === "phat" || model === "lite" ? advanceSlots[model] : undefined;
}

export const SNAP_RADIUS = 0.68;
export const SNAP_ANGLE = MathUtils.degToRad(28);
export const GUIDE_RADIUS = 2.0;
export const CLEAR_TRAVEL = -0.13;
export const PUSH_POP = 0.76;
export const DETENT_TRAVEL = 0.18;
const DETENT_RANGE = 0.58;
const PRESS_TRAVEL = 0.18;

export interface CardTransform {
  position: Vector3;
  rotation: Quaternion;
}

export interface SlotFrame {
  mouth: Vector3;
  inward: Vector3;
  rotation: Quaternion;
  depth: number;
  height: number;
  pull: boolean;
}

export function slotFrame(slot: CartridgeSlotGeometry, world?: Matrix4, platform?: CartridgePlatform): SlotFrame {
  const mouth = new Vector3(...slot.position);
  const inward = new Vector3(...slot.inward);
  const face = new Vector3(...slot.labelNormal);
  if (world) {
    mouth.applyMatrix4(world);
    inward.transformDirection(world);
    face.transformDirection(world);
  }
  const up = inward.clone().negate();
  const right = up.clone().cross(face);
  const rotation = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(right, up, face));
  return { mouth, inward, rotation, depth: slot.depth, height: cartridgeSize(platform).height, pull: platform === "gba" };
}

export function cardAtSlot(slot: SlotFrame, travel: number): CardTransform {
  return {
    position: slot.mouth.clone().addScaledVector(slot.inward, travel - slot.height / 2),
    rotation: slot.rotation,
  };
}

export function travelAtSlot(slot: SlotFrame, position: Vector3) {
  return position.clone().sub(slot.mouth).dot(slot.inward) + slot.height / 2;
}

/** Compare to the mouth pose and reject approaches originating inside the shell. */
export function findSlotSnap(card: CardTransform, slot: SlotFrame) {
  const entry = cardAtSlot(slot, 0);
  const offset = card.position.clone().sub(entry.position);
  const distance = offset.length();
  const angle = card.rotation.angleTo(entry.rotation);
  const aligned = distance <= SNAP_RADIUS && angle <= SNAP_ANGLE && offset.dot(slot.inward) <= 0.24;
  return { nearby: distance <= GUIDE_RADIUS, snapped: aligned };
}

/** Last few millimetres of hand travel compress against the detent. */
export function dragTravel(travel: number, depth: number) {
  const detentStart = depth - DETENT_RANGE;
  if (travel <= detentStart) return Math.max(0, travel);
  const compression = Math.min(1, (travel - detentStart) / DETENT_RANGE);
  return MathUtils.lerp(detentStart, depth - DETENT_TRAVEL, compression * (2 - compression) ** 0.5);
}

export function pressDepth(depth: number) {
  return Math.min(CARD_HEIGHT - 0.035, depth + PRESS_TRAVEL);
}
