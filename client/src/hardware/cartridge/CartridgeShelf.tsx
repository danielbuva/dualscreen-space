import { useFrame, useThree } from "@react-three/fiber";
import { lazy, Suspense, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, type Ref, type RefObject } from "react";
import { Euler, MathUtils, Plane, Quaternion, Vector3, type Group, type Mesh, type Object3D, type Raycaster } from "three";
import type { CartridgeRecord } from "../../library/types";
import { useLibrary } from "../../library/useLibrary";
import { duration, ease, motionMs, prefersReducedMotion, spring, stepSpring, type SpringConfig } from "../../motion/tokens";
import type { ConsoleModel } from "../../store/profile";
import { hardwareFeedback } from "../feedback";
import { slabGeometry } from "../geometry";
import type { CartridgeSlotGeometry } from "../types";
import { CartridgeSlot } from "./CartridgeSlot";
import { advanceInsertion, type InsertionEvent, type InsertionState } from "./insertion";
import { ADVANCE_SLOT_MESSAGE, cartridgeFits } from "./platform";
import {
  ADVANCE_CARD, CLEAR_TRAVEL, DETENT_TRAVEL, GUIDE_RADIUS, PUSH_POP, SNAP_RADIUS,
  advanceSlotFor, cardAtSlot, cartridgeSize, dragTravel, findSlotSnap, pressDepth, slotFrame, travelAtSlot,
  type CardTransform, type SlotFrame,
} from "./slot";
import { useCartridgePointer } from "./useCartridgePointer";

const CartridgeInHand = lazy(() => import("./CartridgeInHand"));

export interface CartridgeControls {
  /** Returns whether the request was accepted. Selecting another card ejects the current one first. */
  insert(cartridgeId: string): boolean;
  eject(): boolean;
}

export interface CartridgeShelfOptions {
  cartridges: readonly CartridgeRecord[];
  /** Borrowed images keyed by CartridgeRecord.artworkId. The caller owns their lifetime. */
  artwork?: ReadonlyMap<string, ImageBitmap>;
  controlsRef?: Ref<CartridgeControls>;
  /** Restore an already seated card if the 3D scene was remounted. */
  initialInsertedId?: string | null;
  onInsert?(cartridgeId: string): void;
  onEject?(cartridgeId: string): void;
}

interface CartridgeShelfProps extends CartridgeShelfOptions {
  consoleRef: RefObject<Group | null>;
  model: ConsoleModel;
  slot: CartridgeSlotGeometry;
  consoleWidth: number;
  tableY: number;
  powered: boolean;
  onGrab(active: boolean): void;
  onMotion(): void;
}

const UP = new Vector3(0, 1, 0);
const LABEL = new Vector3(0, 0, 1);
const REST = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2);
const TRAY_THICKNESS = 0.13;
const PITCH = 3.78;
const FIRST_Z = 5.0;
const PULL_THRESHOLD = 0.32;
const RAIL_TOLERANCE = 1.15;
const noRaycast = () => null;

function setTransform(object: Object3D, transform: CardTransform) {
  object.position.copy(transform.position);
  object.quaternion.copy(transform.rotation);
}

function isVisible(object: Object3D | null): boolean {
  for (; object; object = object.parent) {
    if (!object.visible) return false;
  }
  return true;
}

function progress(elapsed: number, ms: number) {
  const time = motionMs(ms);
  return time === 0 ? 1 : Math.min(1, elapsed / time);
}

export function CartridgeShelf({ cartridges, artwork, controlsRef, initialInsertedId, onInsert, onEject,
  consoleRef, model, slot, consoleWidth, tableY, powered, onGrab, onMotion }: CartridgeShelfProps) {
  const { camera, scene } = useThree();
  const mouth = useRef<Group>(null);
  const guide = useRef<Group>(null);
  const ejectButton = useRef<Mesh>(null);
  const advanceMouth = useRef<Group>(null);
  const advanceGuide = useRef<Group>(null);
  const advanceEject = useRef<Mesh>(null);
  const meshes = useRef(new Map<string, Mesh>());
  const platforms = useMemo(() => new Map(cartridges.map(({ id, platform }) => [id, platform])), [cartridges]);
  const advanceSlot = advanceSlotFor(model);
  const hasAdvance = cartridges.some(({ platform }) => platform === "gba");
  const startsInserted = initialInsertedId && cartridgeFits(platforms.get(initialInsertedId), model) ? initialInsertedId : null;
  // The card remains electrically connected while it pops out or clicks back in.
  const connected = useRef(startsInserted);
  const state = useRef<InsertionState>(connected.current === null
    ? { phase: "idle" } : { phase: "inserted", cartridgeId: connected.current });
  const hand = useRef({ anchor: new Vector3(), offset: new Vector3(), origin: new Vector3(), plane: new Plane(),
    yaw: 0, pitch: 0, inRails: false, pullStart: null as number | null });
  const travel = useRef({ x: (startsInserted && platforms.get(startsInserted) === "gba" ? advanceSlot?.depth : slot.depth) ?? slot.depth, v: 0 });
  const motion = useRef({ elapsed: 0, from: new Vector3(), rotation: new Quaternion(), fromTravel: 0,
    withdrawal: null as number | null, popped: false });
  const pitchX = hasAdvance ? ADVANCE_CARD.width + 0.34 : PITCH;
  const pitchZ = hasAdvance ? ADVANCE_CARD.height + 0.34 : PITCH;
  const firstX = consoleWidth / 2 + pitchX / 2 + 0.36;
  const rows = Math.min(3, cartridges.length);
  const columns = Math.ceil(cartridges.length / 3);
  const rests = useMemo(() => new Map(cartridges.map(({ id, platform }, i) => [id, new Vector3(
    firstX + Math.floor(i / 3) * pitchX,
    tableY + TRAY_THICKNESS + cartridgeSize(platform).thickness / 2 + 0.006,
    FIRST_Z - (i % 3) * pitchZ,
  )])), [cartridges, firstX, pitchX, pitchZ, tableY]);
  const tray = useMemo(() => rows && columns
    ? slabGeometry(columns * pitchX + 0.14, rows * pitchZ + 0.14, TRAY_THICKNESS, 0.25, 0.25, 0.04)
    : null, [columns, pitchX, pitchZ, rows]);
  useEffect(() => () => tray?.dispose(), [tray]);

  function currentSlot(id = state.current.phase === "idle" ? null : state.current.cartridgeId) {
    const console = consoleRef.current;
    console?.updateWorldMatrix(true, false);
    const platform = id ? platforms.get(id) : undefined;
    return advanceSlot && platform === "gba"
      ? slotFrame(advanceSlot, console?.matrixWorld, platform)
      : slotFrame(slot, console?.matrixWorld);
  }

  function rejectIncompatible(id: string) {
    if (cartridgeFits(platforms.get(id), model)) return false;
    useLibrary.setState({ error: ADVANCE_SLOT_MESSAGE });
    return true;
  }

  function transition(event: InsertionEvent) {
    const previous = state.current;
    let next = advanceInsertion(previous, event);
    if (next === previous) return false;
    if (next.phase === "aligning" && (!rests.has(next.cartridgeId) || rejectIncompatible(next.cartridgeId))) next = { phase: "idle" };
    state.current = next;
    const animation = motion.current;
    animation.elapsed = 0;
    animation.fromTravel = travel.current.x;
    animation.withdrawal = null;
    animation.popped = false;
    if (next.phase !== "idle") {
      const mesh = meshes.current.get(next.cartridgeId);
      if (mesh) {
        animation.from.copy(mesh.position);
        animation.rotation.copy(mesh.quaternion);
      }
    }
    if ((next.phase === "pressing" || (next.phase === "ejecting" && next.from === "inserted")) && !currentSlot().pull) {
      hardwareFeedback(model, "cartridgePress");
    }
    if (event.type === "release" && next.phase === "unlatched") hardwareFeedback(model, "cartridgeEject");
    if (event.type === "seated" && next.phase === "inserted") {
      hardwareFeedback(model, "cartridge");
      if (connected.current !== next.cartridgeId) {
        connected.current = next.cartridgeId;
        onInsert?.(next.cartridgeId);
      }
    }
    if ((event.type === "extracted" || event.type === "pulledClear") && previous.phase !== "idle" && previous.cartridgeId === connected.current) {
      connected.current = null;
      onEject?.(previous.cartridgeId);
    }
    onMotion();
    return true;
  }

  const insert = (id: string) => {
    if (!rests.has(id)) return false;
    if (rejectIncompatible(id)) return true; // The Games panel displays the model message.
    return transition({ type: "insert", cartridgeId: id });
  };
  const eject = () => transition({ type: "eject" });
  const methods = useRef({ insert, eject });
  methods.current = { insert, eject };
  useImperativeHandle(controlsRef, () => ({ insert: (id) => methods.current.insert(id), eject: () => methods.current.eject() }), []);

  useLayoutEffect(() => {
    // The library may restore its slot after the scene has already mounted.
    const previous = state.current;
    if (previous.phase !== "idle" && !cartridgeFits(platforms.get(previous.cartridgeId), model)) {
      connected.current = null;
      transition({ type: "reset" });
    }
    if (state.current.phase === "idle" && startsInserted && rests.has(startsInserted)) {
      connected.current = startsInserted;
      travel.current = { x: currentSlot(startsInserted).depth, v: 0 };
      state.current = { phase: "inserted", cartridgeId: startsInserted };
    }
    const active = state.current;
    if (active.phase !== "idle" && !rests.has(active.cartridgeId) && active.cartridgeId !== initialInsertedId) {
      connected.current = null;
      if (active.phase === "ejecting") transition({ type: "extracted" });
      else if (active.phase !== "returning") transition({ type: "reset" });
    }
    for (const [id, position] of rests) {
      if (state.current.phase !== "idle" && state.current.cartridgeId === id) continue;
      const mesh = meshes.current.get(id);
      if (mesh) setTransform(mesh, { position, rotation: REST });
    }
    onMotion();
  }, [rests, initialInsertedId, startsInserted, platforms, model, slot.depth]);

  function heldPose(frame: SlotFrame, anchor = hand.current.anchor): CardTransform {
    const { yaw, pitch } = hand.current;
    const entry = cardAtSlot(frame, 0);
    const distance = anchor.distanceTo(entry.position);
    const blend = 1 - MathUtils.smoothstep(distance, SNAP_RADIUS, GUIDE_RADIUS + 0.8);
    const position = anchor.clone().addScaledVector(UP, (1 - blend) * 0.95);
    const cameraNormal = camera.position.clone().sub(position);
    cameraNormal.y = 0;
    cameraNormal.normalize().multiplyScalar(0.32).add(UP).normalize();
    const rotation = new Quaternion().setFromUnitVectors(UP, cameraNormal).multiply(REST);
    rotation.slerp(entry.rotation, blend).multiply(new Quaternion().setFromEuler(new Euler(pitch, yaw, 0, "YXZ")));
    return { position, rotation };
  }

  function pointerTarget(ray: Raycaster) {
    const candidates = [...meshes.current.values()];
    for (const button of [ejectButton.current, advanceEject.current]) {
      if (button?.visible) candidates.push(button);
    }
    const hit = ray.intersectObjects(candidates, false)[0];
    if (!hit) return null;
    const nearest = ray.intersectObjects(scene.children, true).find(({ object }) => isVisible(object));
    return nearest?.object === hit.object ? hit.object : null;
  }

  useCartridgePointer(cartridges.length > 0, {
    down(ray, rotate) {
      const hit = pointerTarget(ray);
      const active = state.current;
      if (hit && (hit === ejectButton.current || hit === advanceEject.current) && eject()) return "blocked";
      const card = [...meshes.current].find(([, mesh]) => mesh === hit);
      if (active.phase === "held" && card?.[0] !== active.cartridgeId) {
        transition({ type: hand.current.inRails ? "withdraw" : "drop" });
        return "blocked";
      }
      if (!card) return null;
      const [id, mesh] = card;
      if (rejectIncompatible(id)) return "blocked";
      if (active.phase !== "idle" && active.cartridgeId !== id) return "blocked";

      const frame = currentSlot(id);
      const control = hand.current;
      control.plane.setFromNormalAndCoplanarPoint(LABEL.clone().applyQuaternion(frame.rotation), frame.mouth);
      const point = ray.ray.intersectPlane(control.plane, new Vector3());
      if (active.phase === "inserted" || active.phase === "unlatched" || (active.phase === "latching" && connected.current === id)) {
        control.pullStart = null;
        if (point) control.origin.copy(point);
        else control.origin.copy(frame.mouth);
        return transition({ type: "press" }) ? "press" : "blocked";
      }
      if (!point) return null;
      if (active.phase !== "held") {
        if (!transition({ type: "pickUp", cartridgeId: id })) return "blocked";
        control.inRails = active.phase === "inserting" || active.phase === "latching" || active.phase === "ejecting";
        control.plane.projectPoint(mesh.position, control.anchor);
        control.yaw = control.pitch = 0;
      }
      control.offset.subVectors(control.anchor, point);
      return rotate && !control.inRails ? "rotate" : "move";
    },
    move(ray, gesture) {
      const control = hand.current;
      const point = ray.ray.intersectPlane(control.plane, new Vector3());
      if (!point) return;
      const active = state.current;
      const frame = currentSlot();
      if (gesture === "press" && active.phase === "pressing" && (frame.pull || active.from === "unlatched")) {
        const distance = control.origin.clone().sub(point).dot(frame.inward);
        if (control.pullStart === null && distance < PULL_THRESHOLD) return;
        control.pullStart ??= travel.current.x + PULL_THRESHOLD;
        travel.current.x = Math.min(frame.pull ? frame.depth : pressDepth(frame.depth), control.pullStart - distance);
        travel.current.v = 0;
        if (travel.current.x <= CLEAR_TRAVEL) {
          const clear = cardAtSlot(frame, CLEAR_TRAVEL);
          const mesh = meshes.current.get(active.cartridgeId);
          if (mesh) setTransform(mesh, clear);
          control.anchor.copy(clear.position).addScaledVector(frame.inward, travel.current.x - CLEAR_TRAVEL);
          control.offset.subVectors(control.anchor, point);
          control.inRails = false;
          control.yaw = control.pitch = 0;
          if (frame.pull) hardwareFeedback(model, "cartridgeEject");
          transition({ type: frame.pull ? "pulledClear" : "extracted" });
        }
        onMotion();
        return;
      }
      if (active.phase !== "held") return;
      const anchor = point.add(control.offset);
      const rawTravel = travelAtSlot(frame, anchor);
      const offset = anchor.clone().sub(cardAtSlot(frame, rawTravel).position);
      if (control.inRails) {
        // Follow along the rails until the leading edge has backed out.
        if (rawTravel < -SNAP_RADIUS || (rawTravel <= 0 && offset.length() > RAIL_TOLERANCE)) control.inRails = false;
      } else {
        let approach = anchor;
        const lastTravel = travelAtSlot(frame, control.anchor);
        if (lastTravel <= 0 && rawTravel > 0) {
          // A fast move can cross the mouth between two pointer events.
          approach = control.anchor.clone().lerp(anchor, -lastTravel / (rawTravel - lastTravel));
        }
        control.inRails = findSlotSnap(heldPose(frame, approach), frame).snapped;
      }
      if (control.inRails) {
        travel.current.x = frame.pull ? MathUtils.clamp(rawTravel, 0, frame.depth) : dragTravel(rawTravel, frame.depth);
        travel.current.v = 0;
      }
      control.anchor.copy(anchor);
      onMotion();
    },
    rotate(dx, dy) {
      if (state.current.phase !== "held" || hand.current.inRails) return;
      const control = hand.current;
      control.yaw = MathUtils.euclideanModulo(control.yaw + dx * 0.012 + Math.PI, 2 * Math.PI) - Math.PI;
      control.pitch = MathUtils.euclideanModulo(control.pitch + dy * 0.012 + Math.PI, 2 * Math.PI) - Math.PI;
      onMotion();
    },
    canRotate: () => state.current.phase === "held" && !hand.current.inRails,
    finish(gesture, moved, cancelled) {
      const active = state.current;
      const control = hand.current;
      if (gesture === "press" && active.phase === "pressing") {
        transition({ type: cancelled || currentSlot().pull || control.pullStart !== null ? "cancelPress" : "release" });
      } else if (active.phase === "held" && gesture !== "blocked") {
        if (!cancelled && gesture === "rotate") return;
        if (!cancelled && !moved) {
          transition({ type: control.inRails ? "aligned" : "align" });
        } else if (!cancelled && control.inRails && travel.current.x >= currentSlot().depth - DETENT_TRAVEL - 0.001
          && control.anchor.distanceTo(cardAtSlot(currentSlot(), travel.current.x).position) <= RAIL_TOLERANCE) {
          transition({ type: "latch" });
        } else {
          transition({ type: control.inRails ? "withdraw" : "drop" });
        }
      }
    },
    grab: onGrab,
  });

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.05);
    const frame = currentSlot();
    if (mouth.current) {
      const upper = frame.pull ? currentSlot(null) : frame;
      setTransform(mouth.current, { position: upper.mouth, rotation: upper.rotation });
    }
    if (advanceMouth.current && advanceSlot) {
      const lower = frame.pull ? frame : slotFrame(advanceSlot, consoleRef.current?.matrixWorld, "gba");
      setTransform(advanceMouth.current, { position: lower.mouth, rotation: lower.rotation });
    }
    const active = state.current;
    const mesh = active.phase === "idle" ? null : meshes.current.get(active.cartridgeId);
    const canEject = (active.phase === "inserted" || active.phase === "unlatched") && !!mesh;
    if (ejectButton.current) ejectButton.current.visible = !frame.pull && canEject;
    if (advanceEject.current) advanceEject.current.visible = frame.pull && canEject;
    if (guide.current) guide.current.visible = false;
    if (advanceGuide.current) advanceGuide.current.visible = false;
    if (active.phase === "idle") return;
    // Also finish ejection if a caller removes the record before the animation ends.
    if (!mesh) {
      if (active.phase === "ejecting") transition({ type: "extracted" });
      if (active.phase === "returning") transition({ type: "returned" });
      return;
    }

    const control = hand.current;
    const animation = motion.current;
    animation.elapsed += dt * 1000;
    const rail = travel.current;
    const poppedDepth = frame.depth - PUSH_POP;
    const pressedDepth = pressDepth(frame.depth);

    function springTo(target: number, config: SpringConfig = spring.latch) {
      if (prefersReducedMotion()) {
        rail.x = target;
        rail.v = 0;
      } else {
        stepSpring(rail, target, config, dt);
      }
      if (rail.x !== target || rail.v !== 0) onMotion();
    }

    function moveBetween(target: CardTransform, t: number, arcScale: number) {
      if (!mesh) return;
      const eased = ease.inOut(t);
      mesh.position.lerpVectors(animation.from, target.position, eased);
      const arc = Math.sin(Math.PI * eased) * arcScale;
      const distance = animation.from.distanceTo(target.position);
      mesh.position.addScaledVector(frame.inward, -arc * Math.min(2.2, distance * 0.2));
      mesh.position.y += arc * Math.min(1.25, distance * 0.13);
      mesh.quaternion.slerpQuaternions(animation.rotation, target.rotation, eased);
    }

    switch (active.phase) {
      case "held": {
        const target = control.inRails ? cardAtSlot(frame, rail.x) : heldPose(frame);
        const blend = prefersReducedMotion() ? 1 : 1 - 0.01 ** (dt * 1000 / duration.quick);
        if (control.inRails) {
          // Once aligned, the rails transmit the push directly. Only the sideways snap settles.
          mesh.position.addScaledVector(frame.inward, rail.x - travelAtSlot(frame, mesh.position));
        }
        mesh.position.lerp(target.position, blend);
        mesh.quaternion.slerp(target.rotation, blend);
        if (mesh.position.distanceToSquared(target.position) < 0.000001 && mesh.quaternion.angleTo(target.rotation) < 0.001) {
          setTransform(mesh, target);
        } else onMotion();
        const outline = frame.pull ? advanceGuide.current : guide.current;
        if (outline && !control.inRails && findSlotSnap(target, frame).nearby) {
          setTransform(outline, cardAtSlot(frame, 0));
          outline.visible = true;
        }
        break;
      }
      case "aligning": {
        const entry = cardAtSlot(frame, 0);
        const distance = animation.from.distanceTo(entry.position);
        const t = progress(animation.elapsed, distance > GUIDE_RADIUS ? duration.long : duration.short);
        moveBetween(entry, t, 1);
        if (t === 1) {
          travel.current.x = travel.current.v = 0;
          transition({ type: "aligned" });
        } else onMotion();
        break;
      }
      case "inserting": {
        const t = progress(animation.elapsed, duration.medium);
        const detent = frame.depth - DETENT_TRAVEL;
        rail.x = frame.pull ? MathUtils.lerp(animation.fromTravel, frame.depth, ease.out(t))
          : MathUtils.lerp(animation.fromTravel, detent, dragTravel(ease.out(t) * frame.depth, frame.depth) / detent);
        rail.v = 0;
        setTransform(mesh, cardAtSlot(frame, rail.x));
        if (t === 1) transition({ type: "latch" });
        else onMotion();
        break;
      }
      case "latching": {
        const before = rail.x - frame.depth;
        springTo(frame.depth);
        setTransform(mesh, cardAtSlot(frame, rail.x));
        if (before * (rail.x - frame.depth) <= 0) transition({ type: "seated" });
        break;
      }
      case "inserted":
      case "unlatched":
        springTo(active.phase === "inserted" ? frame.depth : poppedDepth);
        setTransform(mesh, cardAtSlot(frame, rail.x));
        break;
      case "pressing":
        if (!frame.pull && control.pullStart === null) springTo(pressedDepth, spring.button);
        setTransform(mesh, cardAtSlot(frame, rail.x));
        break;
      case "ejecting": {
        const pressTime = motionMs(duration.instant);
        const popTime = motionMs(duration.medium);
        const releasingLatch = !frame.pull && active.from === "inserted" && animation.withdrawal === null;
        if (releasingLatch && animation.elapsed < pressTime) {
          springTo(pressedDepth, spring.button);
        } else if (releasingLatch && !animation.popped) {
          hardwareFeedback(model, "cartridgeEject");
          animation.popped = true;
          springTo(poppedDepth);
        } else if (releasingLatch && animation.elapsed < pressTime + popTime) {
          springTo(poppedDepth);
        } else {
          if (animation.withdrawal === null) {
            if (frame.pull && active.from === "inserted") hardwareFeedback(model, "cartridgeEject");
            animation.withdrawal = rail.x;
            animation.elapsed = 0;
          }
          const t = progress(animation.elapsed, duration.short);
          rail.x = MathUtils.lerp(animation.withdrawal, CLEAR_TRAVEL, ease.out(t));
          rail.v = 0;
          if (t === 1) {
            setTransform(mesh, cardAtSlot(frame, rail.x));
            transition({ type: "extracted" });
            break;
          }
        }
        setTransform(mesh, cardAtSlot(frame, rail.x));
        onMotion();
        break;
      }
      case "returning": {
        const rest = rests.get(active.cartridgeId);
        if (!rest) {
          transition({ type: "returned" });
          break;
        }
        const t = progress(animation.elapsed, duration.long);
        moveBetween({ position: rest, rotation: REST }, t, 1);
        if (t === 1) transition({ type: "returned" });
        else onMotion();
        break;
      }
    }
  });

  return (
    <group name="Cartridge shelf">
      <CartridgeSlot mouthRef={mouth} guideRef={guide} ejectRef={ejectButton} powered={powered} />
      {advanceSlot && hasAdvance && (
        <CartridgeSlot mouthRef={advanceMouth} guideRef={advanceGuide} ejectRef={advanceEject} powered={powered} platform="gba" />
      )}
      {tray && (
        <mesh geometry={tray} raycast={noRaycast} receiveShadow
          position={[firstX + (columns - 1) * pitchX / 2, tableY + TRAY_THICKNESS / 2, FIRST_Z - (rows - 1) * pitchZ / 2]}>
          <meshStandardMaterial color="#a69b89" roughness={0.94} />
        </mesh>
      )}
      <Suspense fallback={null}>
        {cartridges.map((record) => (
          <CartridgeInHand key={record.id} record={record} artwork={record.artworkId ? artwork?.get(record.artworkId) : undefined}
            meshRef={(mesh) => {
              if (!mesh) {
                meshes.current.delete(record.id);
                return;
              }
              meshes.current.set(record.id, mesh);
              const rest = rests.get(record.id)!;
              setTransform(mesh, { position: rest, rotation: REST });
              if (state.current.phase === "aligning" && state.current.cartridgeId === record.id) {
                motion.current.from.copy(rest);
                motion.current.rotation.copy(REST);
                motion.current.elapsed = 0;
              }
              onMotion();
            }} />
        ))}
      </Suspense>
    </group>
  );
}
