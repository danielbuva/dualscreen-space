import type { ThreeEvent } from "@react-three/fiber";
import { MathUtils, Vector2, Vector3, type Camera, type Group } from "three";
import type { ConsoleModelProps } from "./types";

interface LidGrip {
  shell: Group | null;
  screenTop: number;
}
type FollowPointer = (pointerId: number, move: (event: PointerEvent) => void, end: (event?: PointerEvent) => void) => void;
export type LidDrag = (value: number, velocity: number, phase: "move" | "release" | "cancel") => void;

const HINGE_AXIS = new Vector3(1, 0, 0);
const LID_DRAG_TRAVEL = 0.68;
const LID_DRAG_THRESHOLD = 4;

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
  { shell, screenTop }: LidGrip,
  follow: FollowPointer,
  { lid, onGrab, onLidDrag, onLidTap }: Pick<ConsoleModelProps, "lid" | "onGrab" | "onLidDrag" | "onLidTap">,
) {
  if (event.button > 0 || !shell) return;
  const start = lid.current;
  const closed = start < 0.1;
  // The inner shell's front face points toward negative local Y.
  if (!closed && (!event.face || event.face.normal.y > -0.55 || shell.worldToLocal(event.point.clone()).z < screenTop)) return;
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
