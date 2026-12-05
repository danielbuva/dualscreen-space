import { Box3, MathUtils, Vector3 } from "three";
import { consoleYaw, type Orientation } from "../orientation";
import { MAX_OPEN, R, SCREEN_H, SCREEN_W, SCREEN_Z } from "./dims";
import { modelPoints, tableOffset, type ClamshellDimensions } from "./models/dimensions";

export const FOV = 30;
const PORTRAIT_ASPECT = 0.8;
const FULL_CONSOLE_ELEVATION = MathUtils.degToRad(60);
// Match the closed reference's roughly 0.37 ratio of top-face height to lid width.
export const FIRST_VISIT_CAMERA_POSE = { elevation: MathUtils.degToRad(44), azimuth: 0 };
const BOOK_ELEVATION = MathUtils.degToRad(89);
const TABLE_UP = new Vector3(0, 1, 0);

export interface PlayInsets {
  top: number;
  bottom: number;
  side: number;
}

/** LCD corners in table space at the selected open detent. */
export function playScreenPoints(dims?: ClamshellDimensions, flat = false) {
  const offset = dims ? tableOffset(dims) : 0;
  const halfLid = dims ? dims.lidThickness / 2 : R;
  const angle = dims ? MathUtils.degToRad(flat ? dims.maxAngle : dims.playAngle) : MAX_OPEN;
  const axis = new Vector3(1, 0, 0);
  const width = dims?.screenWidth ?? SCREEN_W;
  const height = dims ? width * 0.75 : SCREEN_H;
  const topCenter = new Vector3(0, -halfLid, dims?.topScreenZ ?? SCREEN_Z).applyAxisAngle(axis, -angle);
  topCenter.y += offset;
  const bottomCenter = new Vector3(0, -halfLid + offset, dims?.bottomScreenZ ?? SCREEN_Z);
  const top: Vector3[] = [];
  const bottom: Vector3[] = [];
  for (const x of [-width / 2, width / 2]) {
    for (const z of [-height / 2, height / 2]) {
      bottom.push(new Vector3(x, 0, z).add(bottomCenter));
      top.push(new Vector3(x, 0, z).applyAxisAngle(axis, -angle).add(topCenter));
    }
  }
  return { top, bottom, topCenter, bottomCenter };
}

export function computePlayPose(width: number, height: number, insets: PlayInsets,
  dims?: ClamshellDimensions, flat = false, lidOpen = true, orientation: Orientation = "normal") {
  const yaw = consoleYaw(orientation);
  const aspect = Math.max(1, width) / Math.max(1, height);
  const screens = !yaw && lidOpen && aspect < PORTRAIT_ASPECT ? playScreenPoints(dims, flat) : null;
  const points = screens ? [...screens.top, ...screens.bottom] : modelPoints(dims, flat || Boolean(yaw), lidOpen);
  if (yaw) {
    for (const point of points) point.applyAxisAngle(TABLE_UP, yaw);
  }
  // Equalize the depth of the LCD centres to keep their apparent widths similar.
  const elevation = screens ? Math.min(MathUtils.degToRad(85), Math.atan2(
    screens.bottomCenter.z - screens.topCenter.z, screens.topCenter.y - screens.bottomCenter.y,
  )) : yaw ? BOOK_ELEVATION : lidOpen ? FULL_CONSOLE_ELEVATION : FIRST_VISIT_CAMERA_POSE.elevation;
  const azimuth = !yaw && !lidOpen ? FIRST_VISIT_CAMERA_POSE.azimuth : 0;
  const direction = new Vector3(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), Math.cos(azimuth) * Math.cos(elevation));
  const horizontal = new Vector3(Math.cos(azimuth), 0, -Math.sin(azimuth));
  const up = new Vector3().crossVectors(direction, horizontal);
  const tanV = Math.tan(MathUtils.degToRad(FOV / 2));
  const tanH = tanV * aspect;
  const xEdge = 1 - 2 * Math.min(insets.side / Math.max(1, width), 0.45);
  const yMin = -1 + 2 * Math.min(insets.bottom / Math.max(1, height), 0.45);
  const yMax = 1 - 2 * Math.min(insets.top / Math.max(1, height), 0.45);
  const center = new Box3().setFromPoints(points).getCenter(new Vector3());
  const projected = points.map((point) => {
    const offset = point.clone().sub(center);
    return { x: offset.dot(horizontal), y: offset.dot(up), depth: offset.dot(direction) };
  });

  // At a given distance each corner constrains the target to a horizontal
  // and vertical interval. All corners fit once those intervals overlap.
  const bounds = (distance: number) => {
    let left = -Infinity, right = Infinity, bottom = -Infinity, top = Infinity;
    for (const point of projected) {
      const depth = distance - point.depth;
      left = Math.max(left, point.x - xEdge * depth * tanH);
      right = Math.min(right, point.x + xEdge * depth * tanH);
      bottom = Math.max(bottom, point.y - yMax * depth * tanV);
      top = Math.min(top, point.y - yMin * depth * tanV);
    }
    return { left, right, bottom, top };
  };
  let lo = Math.max(...projected.map((p) => p.depth)) + 0.5;
  let hi = lo + 32;
  const fits = ({ left, right, bottom, top }: ReturnType<typeof bounds>) => left <= right && bottom <= top;
  while (!fits(bounds(hi))) hi *= 2;
  for (let i = 0; i < 32; i++) {
    const distance = (lo + hi) / 2;
    if (fits(bounds(distance))) hi = distance;
    else lo = distance;
  }
  const { left, right, bottom, top } = bounds(hi);
  let vertical = (bottom + top) / 2;
  if (!lidOpen) {
    // At this lower angle the front lip and hinge have noticeably different
    // depths. Center their perspective projection inside the feasible interval.
    let lower = bottom, upper = top;
    for (let i = 0; i < 24; i++) {
      vertical = (lower + upper) / 2;
      let minY = Infinity, maxY = -Infinity;
      for (const point of projected) {
        const y = (point.y - vertical) / ((hi - point.depth) * tanV);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
      if (minY + maxY > yMin + yMax) lower = vertical;
      else upper = vertical;
    }
  }
  const target = center.addScaledVector(up, vertical);
  target.addScaledVector(horizontal, (left + right) / 2);
  return { position: target.clone().addScaledVector(direction, hi), target, distance: hi };
}
