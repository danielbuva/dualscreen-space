import * as THREE from "three";
import type { ReliefCapProfile } from "../geometry";
import { BASE_BOTTOM, liteConsolePoints } from "../dims";

export interface ClamshellDimensions {
  width: number;
  depth: number;
  baseThickness: number;
  lidThickness: number;
  hingeRadius: number;
  screenWidth: number;
  topScreenZ: number;
  bottomScreenZ: number;
  playAngle: number;
  maxAngle: number;
  /** Open stops described by Nintendo, in degrees from closed. See docs/HARDWARE.md. */
  openStops?: readonly number[];
}

// Centimetres. External dimensions and LCD references are listed in docs/HARDWARE.md.
// Screen centres and shell thicknesses are modelled estimates. maxAngle is the
// interaction travel limit. Only openStops carries sourced physical detents.
export const DS_DIMENSIONS: ClamshellDimensions = {
  width: 14.87, depth: 8.47, baseThickness: 1.65, lidThickness: 1.24, hingeRadius: 0.62,
  screenWidth: 6.144, topScreenZ: 3.47, bottomScreenZ: 2.93,
  playAngle: 150, maxAngle: 180,
};
export const DSI_DIMENSIONS: ClamshellDimensions = {
  width: 13.7, depth: 7.49, baseThickness: 1.01, lidThickness: 0.88, hingeRadius: 0.44,
  screenWidth: 6.6, topScreenZ: 3.53, bottomScreenZ: 3.6,
  playAngle: 155, maxAngle: 180, openStops: [155],
};
export const DSI_XL_DIMENSIONS: ClamshellDimensions = {
  width: 16.1, depth: 9.14, baseThickness: 1.15, lidThickness: 0.97, hingeRadius: 0.485,
  screenWidth: 8.525, topScreenZ: 4.3, bottomScreenZ: 4.4,
  playAngle: 155, maxAngle: 180, openStops: [120, 155],
};

/** Height of the lower shell half, below the parting line. */
export function lowerShellThickness(baseThickness: number, original: boolean) {
  return baseThickness * (original ? 0.74 : 0.64);
}

/** Called on release of an open lid. Unsourced models keep their established display poses. */
export function releasedLidAngle(dims: ClamshellDimensions, opening: number) {
  const degrees = opening * dims.maxAngle;
  const stops = dims.openStops ?? [dims.playAngle, dims.maxAngle];
  return stops.reduce((nearest, stop) =>
    Math.abs(degrees - stop) < Math.abs(degrees - nearest) ? stop : nearest);
}

export function tableOffset(dims: ClamshellDimensions) {
  return BASE_BOTTOM + dims.lidThickness / 2 + dims.baseThickness;
}

export function modelPoints(dims?: ClamshellDimensions, flat = false, lidOpen = true): THREE.Vector3[] {
  if (!dims) return liteConsolePoints(lidOpen);
  const { width, depth, baseThickness, lidThickness, hingeRadius } = dims;
  const offset = tableOffset(dims);
  const front = depth - hingeRadius;
  const halfLid = lidThickness / 2;
  const angle = lidOpen ? -THREE.MathUtils.degToRad(flat ? dims.maxAngle : dims.playAngle) : 0;
  const axis = new THREE.Vector3(1, 0, 0);
  const points: THREE.Vector3[] = [];
  for (const x of [-width / 2, width / 2]) {
    for (const y of [-halfLid - baseThickness, -halfLid]) {
      for (const z of [-hingeRadius, front]) points.push(new THREE.Vector3(x, y + offset, z));
    }
    for (const y of [-halfLid, halfLid]) {
      for (const z of [0, front]) {
        const p = new THREE.Vector3(x, y, z).applyAxisAngle(axis, angle);
        p.y += offset;
        points.push(p);
      }
    }
  }
  return points;
}

const phat = DS_DIMENSIONS;
const dsi = DSI_DIMENSIONS;
const xl = DSI_XL_DIMENSIONS;

// Cap profiles in hinge coordinates, measured in cm. The hinge pin is near
// the inner end of the cap, where the external seam moves the least.
export const shoulderProfiles = {
  phat: {
    inner: 5.19, outer: phat.width / 2 - 0.045, rear: -phat.hingeRadius - 0.031, front: 0.46,
    bottom: -2.172, top: -1.194, outerRadius: 0.51, innerRadius: 0.19,
    bottomRoll: 0.108, topRoll: 0.075, rise: 0.13, fall: 0.225, glyph: [6.10, -1.690, 0.247], travel: 0.070,
  },
  lite: {
    inner: 4.62, outer: 6.61, rear: -0.481, front: 0.331,
    bottom: BASE_BOTTOM + 0.035, top: BASE_BOTTOM + 0.676, outerRadius: 0.362, innerRadius: 0.056,
    bottomRoll: 0.110, topRoll: 0.029, glyph: [5.67, BASE_BOTTOM + 0.335, 0.216], travel: 0.044,
  },
  dsi: {
    inner: 5.13, outer: dsi.width / 2 - 0.014, rear: -dsi.hingeRadius - 0.015, front: 0.195,
    bottom: -dsi.lidThickness / 2 - dsi.baseThickness + 0.152, top: -0.817, outerRadius: 0.249, innerRadius: 0.059,
    bottomRoll: 0.075, topRoll: 0.031, glyph: [6.10, -1.072, 0.181], travel: 0.046,
  },
  dsixl: {
    inner: 6.06, outer: xl.width / 2 - 0.014, rear: -xl.hingeRadius - 0.011, front: 0.234,
    bottom: -xl.lidThickness / 2 - xl.baseThickness + 0.105, top: -0.934, outerRadius: 0.427, innerRadius: 0.060,
    bottomRoll: 0.111, topRoll: 0.040, glyph: [7.19, -1.281, 0.187], travel: 0.049,
  },
} satisfies Record<string, ReliefCapProfile & { travel: number }>;
