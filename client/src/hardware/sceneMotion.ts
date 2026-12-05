import { spring, type SpringConfig } from "../motion/tokens";
import type { ConsoleModel } from "../store/profile";
import { Matrix4, type DirectionalLight, type Object3D, type Mesh, type Scene, type WebGLRenderer } from "three";

// Console units are centimetres. Stop integrating tails far below a rendered pixel.
export const MOTION_EPSILON = 1e-9;

/** A newly mounted renderer inherits the LCD state before its first visible draw. */
export function stepBacklight(previous: number, target: number, dt: number, animate: boolean) {
  const remaining = target - previous;
  return !animate || Math.abs(remaining) < MOTION_EPSILON
    ? target
    : previous + remaining * Math.min(1, dt * (remaining > 0 ? 9 : 5));
}

// Scale hinge acceleration by lid inertia; keep the same gentle damping ratio.
const lidSprings = {
  phat: { ...spring.lid, stiffness: spring.lid.stiffness * 0.93 },
  lite: { ...spring.lid, stiffness: spring.lid.stiffness * 1.27 },
  dsi: spring.lid,
  dsixl: { ...spring.lid, stiffness: spring.lid.stiffness * 0.73 },
} satisfies Record<ConsoleModel, SpringConfig>;

/** Integrate elapsed time, returning the speed at the first arrival at the target. */
export function advanceLidSpring(lid: { current: number }, velocity: { current: number },
  target: number, limit: number, elapsed: number, model: ConsoleModel = "dsi") {
  const { stiffness, damping } = lidSprings[model];
  const friction = 2 * Math.sqrt(stiffness) * damping;
  let impact: number | undefined;
  while (elapsed > 0) {
    if (Math.abs(target - lid.current) < 0.0005 && Math.abs(velocity.current) < 0.01) {
      if (lid.current !== target) impact ??= Math.abs(velocity.current);
      lid.current = target;
      velocity.current = 0;
      break;
    }
    const step = Math.min(elapsed, 1 / 240);
    const before = lid.current;
    velocity.current += (stiffness * (target - before) - friction * velocity.current) * step;
    lid.current = Math.max(0, Math.min(limit, before + velocity.current * step));
    if ((before < target && lid.current >= target) || (before > target && lid.current <= target)) {
      impact ??= Math.abs(velocity.current);
    }
    if ((lid.current === 0 && velocity.current < 0) || (lid.current === limit && velocity.current > 0)) velocity.current = 0;
    elapsed -= step;
  }
  return impact;
}

export const staticTransform = {
  matrixAutoUpdate: false,
  onUpdate: (object: Object3D) => object.updateMatrix(),
};

type Caster = Mesh & { instanceMatrix?: { version: number } };

/** Reuse the depth map when the light and the visible casters have the same pose. */
export function cacheShadows(renderer: WebGLRenderer, scene: Scene, getLight: () => DirectionalLight | null) {
  const previousRender = scene.onBeforeRender;
  const previousAutoUpdate = renderer.shadowMap.autoUpdate;
  const lightMatrix = new Matrix4();
  const targetMatrix = new Matrix4();
  const projection = new Matrix4();
  let light: DirectionalLight | null = null;
  let mapWidth = 0;
  let mapHeight = 0;
  let shadowMap: WebGLRenderer["shadowMap"] | undefined;
  let layers = 0;
  let cursor = 0;
  let changed = false;
  const snapshots: {
    mesh: Caster; matrix: Matrix4; geometry: Mesh["geometry"]; material: Mesh["material"];
    positions: number; instances: number;
  }[] = [];

  const visit = (object: Object3D) => {
    const mesh = object as Caster;
    if (!mesh.isMesh || !mesh.castShadow || (mesh.layers.mask & layers) === 0) return;
    const { geometry, material } = mesh;
    const position = geometry.attributes.position;
    // The wrist loop updates its vertex buffer in place as the strap moves.
    const positions = position && "version" in position ? position.version : 0;
    const instances = mesh.instanceMatrix?.version ?? 0;
    const before = snapshots[cursor];
    if (!before) {
      snapshots[cursor] = { mesh, matrix: mesh.matrixWorld.clone(), geometry, material, positions, instances };
      changed = true;
    } else if (mesh !== before.mesh || !before.matrix.equals(mesh.matrixWorld) || geometry !== before.geometry ||
      material !== before.material || positions !== before.positions || instances !== before.instances) {
      before.mesh = mesh;
      before.matrix.copy(mesh.matrixWorld);
      before.geometry = geometry;
      before.material = material;
      before.positions = positions;
      before.instances = instances;
      changed = true;
    }
    cursor++;
  };

  // three has updated matrixWorld by this point, including all per-frame callbacks.
  scene.onBeforeRender = function (...args) {
    previousRender.apply(this, args);
    const [, , camera] = args;
    const map = renderer.shadowMap;
    changed = map !== shadowMap || camera.layers.mask !== layers;
    shadowMap = map;
    map.autoUpdate = false;
    layers = camera.layers.mask;
    const next = getLight();
    if (next && (light !== next || !lightMatrix.equals(next.matrixWorld) || !targetMatrix.equals(next.target.matrixWorld) ||
      !projection.equals(next.shadow.camera.projectionMatrix) || mapWidth !== next.shadow.mapSize.x || mapHeight !== next.shadow.mapSize.y)) {
      lightMatrix.copy(next.matrixWorld);
      targetMatrix.copy(next.target.matrixWorld);
      projection.copy(next.shadow.camera.projectionMatrix);
      mapWidth = next.shadow.mapSize.x;
      mapHeight = next.shadow.mapSize.y;
      changed = true;
    }
    if (light !== next) changed = true;
    light = next;
    cursor = 0;
    scene.traverseVisible(visit);
    if (snapshots.length !== cursor) {
      snapshots.length = cursor;
      changed = true;
    }
    if (changed) map.needsUpdate = true;
  };

  return () => {
    scene.onBeforeRender = previousRender;
    renderer.shadowMap.autoUpdate = previousAutoUpdate;
    renderer.shadowMap.needsUpdate = true;
  };
}
