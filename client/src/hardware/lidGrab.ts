import type { ThreeEvent } from "@react-three/fiber";
import { Box3, MathUtils, Raycaster, Vector2, Vector3, type BufferGeometry, type Camera, type Group, type Mesh, type Ray } from "three";
import type { ConsoleModelProps } from "./types";

interface LidGrip {
  shell: Group | null;
  screenTop: number;
  lcd: Mesh | null;
}
type FollowPointer = (pointerId: number, move: (event: PointerEvent) => void, end: (event?: PointerEvent) => void) => void;
export type LidDrag = (value: number, velocity: number, phase: "move" | "release" | "cancel") => void;

const HINGE_AXIS = new Vector3(1, 0, 0);
const LID_DRAG_TRAVEL = 0.68;
const LID_DRAG_THRESHOLD = 4;
const innerNormal = new Vector3();
const lcdRay = new Raycaster();
export const LID_GRIP_PROXY = "Lid grip";

/** Cover the molding in hinge coordinates, including the rolled edges and front lip. */
export function lidGripBox(...parts: { geometry: BufferGeometry; y: number; z: number }[]) {
  const bounds = new Box3();
  const part = new Box3();
  const offset = new Vector3();
  for (const { geometry, y, z } of parts) {
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    bounds.union(part.copy(geometry.boundingBox!).translate(offset.set(0, y, z)));
  }
  return {
    position: bounds.getCenter(offset).toArray(),
    size: bounds.getSize(offset).toArray(),
  };
}

export function rayGripsLid(ray: Ray, shell: Group, lcd: Mesh | null, closed: boolean) {
  if (closed) return true;
  shell.updateWorldMatrix(true, false);
  innerNormal.set(0, -1, 0).transformDirection(shell.matrixWorld);
  if (ray.direction.dot(innerNormal) >= 0) return false;
  // Check the actual panel plane so a recessed or skewed LCD stays clear even
  // when the ray approaches the bezel at a shallow angle.
  if (!lcd) return true;
  lcd.updateWorldMatrix(true, false);
  lcdRay.ray.copy(ray);
  return lcdRay.intersectObject(lcd, false).length === 0;
}

export function projectLidOpening(shell: Group, screenTop: number, camera: Camera, width: number, height: number) {
  // Sample the edge from closed to upright. Its instantaneous tangent reverses
  // at wide openings, but the gesture should keep the same direction through the stop.
  const closedEdge = new Vector3(0, 0, screenTop).applyAxisAngle(HINGE_AXIS, -shell.rotation.x);
  const uprightEdge = closedEdge.clone().applyAxisAngle(HINGE_AXIS, -Math.PI / 2);
  camera.updateWorldMatrix(true, false);
  const closed = shell.localToWorld(closedEdge).project(camera);
  const upright = shell.localToWorld(uprightEdge).project(camera);
  const axis = new Vector2((upright.x - closed.x) * width / 2, (closed.y - upright.y) * height / 2);
  const length = axis.length();
  // A foreshortened arc has no reliable direction. Fade out its gain instead of
  // amplifying tiny projection differences around a view along the arc.
  return length ? axis.multiplyScalar(MathUtils.smoothstep(length, 2, 12) / length) : axis;
}

export function grabLid(
  event: ThreeEvent<PointerEvent>,
  { shell, screenTop, lcd }: LidGrip,
  follow: FollowPointer,
  { lid, onGrab, onLidDrag, onLidTap }: Pick<ConsoleModelProps, "lid" | "onGrab" | "onLidDrag" | "onLidTap">,
) {
  if (event.button > 0 || !shell) return;
  const start = lid.current;
  const closed = start < 0.1;
  // A generous proxy corner can overlap another control in projection. Let
  // physical hits take precedence there, including hits on the real lid.
  if (event.object.name === LID_GRIP_PROXY && event.intersections.some(hit => hit.eventObject !== shell)) return;
  if (!rayGripsLid(event.ray, shell, lcd, closed)) return;
  event.stopPropagation();
  const viewport = (event.nativeEvent.target as Element | null)?.getBoundingClientRect();
  const height = viewport?.height || innerHeight;
  // Hold the projection throughout the drag, including while the camera damps
  // and the hinge passes through its detents. Stage filters the resulting angle.
  const axis = projectLidOpening(shell, screenTop, event.camera, viewport?.width || innerWidth, height);
  const travel = LID_DRAG_TRAVEL * Math.max(400, height);
  let value: number | undefined;
  let velocity = 0;
  let lastDistance = 0;
  let lastTime = event.nativeEvent.timeStamp;

  onGrab?.(true);
  follow(event.pointerId, (move) => {
    const distance = (move.clientX - event.clientX) * axis.x + (move.clientY - event.clientY) * axis.y;
    if (value === undefined && Math.abs(distance) < LID_DRAG_THRESHOLD) return;
    // Measure the incoming speed before clamping travel at the mechanical stop.
    const rate = 1000 / Math.max(12, move.timeStamp - lastTime);
    const incoming = MathUtils.clamp((distance - lastDistance) / travel * rate, -5, 5);
    const next = MathUtils.clamp(start + distance / travel, 0, 1);
    velocity = MathUtils.clamp((next - (value ?? start)) * rate, -5, 5);
    value = next;
    lastDistance = distance;
    lastTime = move.timeStamp;
    onLidDrag(value, incoming, "move");
  }, (release) => {
    onGrab?.(false);
    if (value !== undefined) {
      if (release) onLidDrag(value, velocity * Math.exp(Math.min(0, lastTime - release.timeStamp) / 60), "release");
      else onLidDrag(value, 0, "cancel");
    } else if (release && closed && Math.hypot(release.clientX - event.clientX, release.clientY - event.clientY) < 5) {
      onLidTap();
    }
  });
}

export function willLidOpen(value: number, velocity: number) {
  return value + velocity * 0.15 > 0.5;
}
