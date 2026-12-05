import { useCameraLock } from "./cameraLock";
import { willLidOpen, type LidDrag } from "./lidGrab";
import { createLidContacts, lidOpenStops } from "./lidFeedback";
import { hasRoomLighting, useRoom, type Room } from "../environments/preference";
import { registerPhotoSource } from "../photography/source";
import { useGraphics } from "../graphics/store";
import type { Graphics } from "../graphics/policy";
import { Environment, Lightformer, OrbitControls } from "@react-three/drei";
import { flushSync, useFrame, useThree } from "@react-three/fiber";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import * as THREE from "three";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import { SCREEN_H, SCREEN_W } from "@dualscreen/shared";
import { backlightIntensity, system } from "../os/System";
import { isDSiModel } from "../os/types";
import { getVolume, setVolume } from "../os/sound";
import { controlFeedback, hardwareFeedback } from "./feedback";
import { attachTouchBridge, frontmostVisible, pointerRay } from "../input/touchBridge";
import { getNet } from "../apps/picturechat/session";
import { useStore, type Hardware } from "../store/profile";
import { consoleYaw } from "../orientation";
import { releasedLidAngle, tableOffset, type ClamshellDimensions } from "./models/dimensions";
import { BASE_BOTTOM, DEPTH, MAX_OPEN, R, W } from "./dims";
import { canvasTexture } from "./geometry";
import { NO_RAYCAST } from "./models/parts";
import { disposeBodyPreview, setPersistentScope } from "./models/persistentMemo";
import { prefetchModelCode, prefetchStoredModels } from "./loadModel";
import { resolveShell } from "./palettes";
import type { ConsoleModelDefinition, ConsoleModelProps } from "./types";
import { ConsoleAccessories } from "./accessories/ConsoleAccessories";
import { useConsoleSway } from "./accessories/useConsoleSway";
import { computePlayPose } from "./playPose";
import { CartridgeShelf, type CartridgeShelfOptions } from "./cartridge/CartridgeShelf";
import { SCENE_PALETTES, useThemeMode, type ScenePalette } from "../ui/theme";
import { advanceLidSpring, cacheShadows, MOTION_EPSILON, staticTransform, stepBacklight } from "./sceneMotion";
import { ModelBodies } from "./ModelBodies";
import { useSceneRenderer } from "./useSceneRenderer";
import { prepareOfflineConsole } from "../offline";
import { useConsoleFrameLoop } from "./useConsoleFrameLoop";
import { disposeModelMaterials } from "./models/modelMaterials";
import { posterLayout } from "./posterLayout";
import { attachTouchCamera } from "./pointer";
import { useZoomSpeed } from "./zoomSpeed";
import { createStylusPointer } from "./stylusPointer";
import { duration, Tween } from "../motion/tokens";

export { FOV } from "./playPose";


const TABLE_Y = BASE_BOTTOM;

// These lights form the reflection map. Scene lighting and the page theme are separate.
const studioLights = (
  <>
    <Lightformer form="rect" intensity={2.4} position={[0, 14, 3]} rotation-x={Math.PI / 2} scale={[20, 8, 1]} />
    <Lightformer form="rect" intensity={1.4} position={[-13, 5, 5]} rotation-y={Math.PI / 2} scale={[12, 3, 1]} color="#fff2e2" />
    <Lightformer form="rect" intensity={0.9} position={[13, 4, -2]} rotation-y={-Math.PI / 2} scale={[9, 2.5, 1]} color="#e6efff" />
    <Lightformer form="rect" intensity={0.7} position={[0, 3, 16]} scale={[14, 2, 1]} />
    <Lightformer form="ring" intensity={0.5} position={[6, 9, 12]} scale={3} />
    {/* Broad, dim back softbox: gives the glossy faces a gentle reflected gradient. */}
    <Lightformer form="rect" intensity={0.55} position={[0, 10, -9]} rotation-x={Math.PI / 4} scale={[26, 7, 1]} color="#f4f0ea" />
  </>
);

const StudioEnvironment = memo(function StudioEnvironment({ invalidate, resolution, intensity = 0.75 }: { invalidate: () => void; resolution: number; intensity?: number }) {
  const canvas = useThree((state) => state.gl.domElement);
  const scene = useThree((state) => state.scene);
  const [capture, setCapture] = useState(0);
  useLayoutEffect(() => {
    // The existing cube render target loses its pixels with the WebGL context.
    const restore = () => flushSync(() => setCapture((value) => value + 1));
    canvas.addEventListener("webglcontextrestored", restore);
    return () => canvas.removeEventListener("webglcontextrestored", restore);
  }, [canvas]);
  useLayoutEffect(() => {
    // Drei captures this probe once. Adjust the existing scene uniform as the light changes.
    scene.environmentIntensity = intensity;
    invalidate();
  }, [scene, capture, resolution, intensity, invalidate]);
  return <Environment key={`${capture}-${resolution}`} resolution={resolution} environmentIntensity={intensity}>{studioLights}</Environment>;
});

function EvenLighting() {
  const map = useMemo(() => {
    // Keep metallic parts visible with constant radiance in every direction.
    const texture = new THREE.DataTexture(new Uint8Array(64 * 32 * 4).fill(153), 64, 32);
    texture.mapping = THREE.EquirectangularReflectionMapping;
    texture.needsUpdate = true;
    return texture;
  }, []);
  useEffect(() => () => map.dispose(), [map]);
  return <>
    <ambientLight intensity={1.5} />
    <Environment map={map} environmentIntensity={1} />
  </>;
}

export function useSystemSnapshot() {
  return useSyncExternalStore(
    (cb) => system.subscribe(cb),
    () => `${system.power}|${system.lidOpen}|${system.activeAppId}|${[...system.heldButtons].join(",")}`,
  );
}

/** Soft radial "table" that fades into the page background. */
function Table({ floor, palette }: { floor: number; palette: ScenePalette }) {
  const tex = useMemo(
    () =>
      canvasTexture(512, 512, (g) => {
        const gr = g.createRadialGradient(256, 256, 0, 256, 256, 256);
        gr.addColorStop(0, palette.tableCentre);
        gr.addColorStop(0.55, palette.tableMid);
        gr.addColorStop(1, palette.background);
        g.fillStyle = gr;
        g.fillRect(0, 0, 512, 512);
        if (!palette.grain) return;
        // A whisper of grain so the surface reads as a material, not a void.
        const img = g.getImageData(0, 0, 512, 512);
        const data = img.data;
        let s = 7;
        for (let i = 0; i < data.length; i += 4) {
          s = (s * 16807) % 2147483647;
          const n = ((s / 2147483647) - 0.5) * palette.grain;
          data[i] += n;
          data[i + 1] += n;
          data[i + 2] += n;
        }
        g.putImageData(img, 0, 0);
      }),
    [palette],
  );
  useEffect(() => () => tex.dispose(), [tex]);
  return (
    <mesh {...staticTransform} name="Console table" rotation={[-Math.PI / 2, 0, 0]} position={[0, floor, 2]} raycast={NO_RAYCAST}>
      <planeGeometry args={[90, 90]} />
      <meshBasicMaterial map={tex} toneMapped={false} />
    </mesh>
  );
}

/**
 * Grounding: a soft, static ambient-occlusion blob under the base (contact shadow) plus a
 * shadow-catcher that receives the key light's real shadow (the lid's shadow moves as it opens).
 * Cheaper and steadier than re-rendering the scene for a contact-shadow pass every frame.
 */
function GroundShadows({ dims, floor, palette, dynamic }: { dims?: ClamshellDimensions; floor: number; palette: ScenePalette; dynamic: boolean }) {
  const pad = 1.6;
  const width = dims?.width ?? W;
  const depth = dims?.depth ?? DEPTH;
  const radius = dims?.hingeRadius ?? R;
  const tex = useMemo(
    () =>
      canvasTexture(256, 160, (g) => {
        const sx = 256 / (width + pad * 2);
        const sy = 160 / (depth + pad * 2);
        g.filter = "blur(9px)";
        g.fillStyle = "rgba(30,24,16,0.55)";
        g.beginPath();
        g.roundRect(pad * sx, pad * sy, width * sx, depth * sy, 0.9 * sx);
        g.fill();
        g.filter = "blur(3px)";
        g.fillStyle = "rgba(20,16,10,0.5)";
        g.beginPath();
        g.roundRect((pad + 0.25) * sx, (pad + 0.2) * sy, (width - 0.5) * sx, (depth - 0.4) * sy, 0.7 * sx);
        g.fill();
      }),
    [width, depth],
  );
  useEffect(() => () => tex.dispose(), [tex]);
  return (
    <>
      <mesh {...staticTransform} name="Console ground contact" rotation={[-Math.PI / 2, 0, 0]} position={[0, floor + 0.003, depth / 2 - radius]} raycast={NO_RAYCAST} renderOrder={1}>
        <planeGeometry args={[width + pad * 2, depth + pad * 2]} />
        <meshBasicMaterial map={tex} transparent depthWrite={false} toneMapped={false} />
      </mesh>
      {dynamic && <mesh {...staticTransform} name="Console ground shadow" rotation={[-Math.PI / 2, 0, 0]} position={[0, floor + 0.006, 0]} receiveShadow raycast={NO_RAYCAST} renderOrder={1}>
        <planeGeometry args={[40, 40]} />
        <shadowMaterial transparent opacity={palette.shadowOpacity} color={palette.shadowColor} depthWrite={false} />
      </mesh>}
    </>
  );
}

/** The 3D scene: console, lighting, camera rig and the screen-input bridge. */
export function Stage({ lidOpen, onLidToggle, onFirstDraw, topTexture, bottomTexture, cartridgeShelf, viewKey = 0, hardware: hw, model, preview, detail, presentWarmFrame }: {
  /** Bumped by the Focus button: drop any manual camera move and glide back to the framed view. */
  viewKey?: number;
  lidOpen: boolean;
  onLidToggle(): void;
  onFirstDraw(canvas: HTMLCanvasElement, hardware: Hardware, quality: "preview" | Graphics["detail"]): void;
  presentWarmFrame: boolean;
  topTexture: THREE.CanvasTexture;
  bottomTexture: THREE.CanvasTexture;
  cartridgeShelf?: CartridgeShelfOptions;
  hardware: Hardware;
  model: ConsoleModelDefinition;
  preview?: Readonly<Record<string, unknown>>;
  detail: Graphics["detail"];
}) {
  useSystemSnapshot();
  const graphics = useGraphics((state) => state.effective);
  const quality = preview && detail === "final" ? "preview" : detail;
  setPersistentScope(hw.model);
  const orientation = useStore((s) => s.orientation);
  const indicatorBrightness = useStore((s) => backlightIntensity(s.settings.brightness));
  const yaw = consoleYaw(orientation);
  const [initialYaw] = useState(yaw);
  const [motionPreference] = useState(() => matchMedia("(prefers-reduced-motion: reduce)"));
  const palette = SCENE_PALETTES[useThemeMode()];
  const room = useRoom(s => s.room);
  const hasFloor = room !== "none";
  const evenLighting = useRoom(s => s.evenLighting);
  const shadows = evenLighting ? "off" : graphics.shadows;
  const daylight = useRoom(s => s.daylight);
  const attempt = useRoom(s => s.attempt);
  const [loadedRoom, setLoadedRoom] = useState<{ room: Room; module: typeof import("../environments/Desk") }>();
  useEffect(() => {
    if (!hasRoomLighting(room)) return;
    let active = true;
    const load = room === "desk" ? import("../environments/Desk") : import("../environments/Bedroom");
    void load.then(module => {
      if (active) setLoadedRoom({ room, module });
    }, () => { if (active) useRoom.setState({ failed: true }); });
    return () => { active = false; };
  }, [room, attempt]);
  const interior = loadedRoom?.room === room ? loadedRoom.module : undefined;
  const RoomView = interior?.default;
  const light = interior?.lighting[daylight];
  const { View, dims, strapAttachment, cartridgeSlots } = model;
  useLayoutEffect(() => {
    // These edges already reconcile simultaneous pointer, keyboard and gamepad ownership.
    const held = new Set(system.heldButtons);
    const unsubscribe = system.subscribe(() => {
      for (const button of held) {
        if (!system.heldButtons.has(button)) {
          held.delete(button);
          controlFeedback(hw.model, button, false);
        }
      }
      for (const button of system.heldButtons) {
        if (!held.has(button)) {
          held.add(button);
          controlFeedback(hw.model, button, true);
        }
      }
    });
    return () => { unsubscribe(); };
  }, [hw.model]);
  const shell = useMemo(() => resolveShell(hw.model, hw.shell), [hw.model, hw.shell]);
  const hasReset = hw.model === "dsi" || hw.model === "dsixl";
  const net = hasReset && system.activeAppId === "picturechat" ? getNet() : null;
  const wireless = useSyncExternalStore(
    (cb) => net?.on((event) => { if (event.t === "status") cb(); }) ?? (() => {}),
    () => net?.status === "online",
  );
  const activeBody = useRef<THREE.Group>(null);
  const modelGroup = useRef<THREE.Group>(null);
  const orientationGroup = useRef<THREE.Group>(null);
  const moveConsole = useConsoleSway();
  const maxOpening = dims?.maxAngle ?? THREE.MathUtils.radToDeg(MAX_OPEN);
  const lastModel = useRef({ model: hw.model, maxOpening });
  const swapTime = useRef(1);
  const atTable = dims ? tableOffset(dims) : 0;
  // Keep both shadow surfaces below the resting shell and the deeper Lite feet.
  const floor = TABLE_Y - (dims ? 0.012 : 0.07);
  const [releasedPose, setReleasedPose] = useState<{ model: Hardware["model"]; angle: number }>();
  const manualAngle = releasedPose?.model === hw.model ? releasedPose.angle : undefined;
  const poseDims = useMemo(() => dims && manualAngle !== undefined
    ? { ...dims, playAngle: manualAngle } : dims, [dims, manualAngle]);
  const flatterLid = orientation !== "normal";
  const normalOpening = poseDims ? poseDims.playAngle / poseDims.maxAngle : 1;
  const bottomRef = useRef<THREE.Mesh>(null);
  const controls = useRef<OrbitControlsImpl>(null);
  const zoomSpeed = useZoomSpeed(state => state.speed);
  const cartridgeGrab = useRef(false);
  const grabs = useRef(0);
  const selectPointer = useRef<number | undefined>(undefined);
  const { gl, camera, scene, size } = useThree();
  const frame = useConsoleFrameLoop();
  useLayoutEffect(() => { frame.invalidate(); });
  useEffect(() => {
    motionPreference.addEventListener("change", frame.request);
    return () => motionPreference.removeEventListener("change", frame.request);
  }, [frame, motionPreference]);
  const keyLight = useRef<THREE.DirectionalLight>(null);
  useLayoutEffect(() => shadows === "dynamic" ? cacheShadows(gl, scene, () => keyLight.current) : undefined, [gl, scene, shadows]);
  useLayoutEffect(() => () => disposeModelMaterials(gl), [gl]);
  const codePrefetch = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const { drawnModel, drawnPreview, drawnFinalBodies, ready: shadersReady } = useSceneRenderer(hw.model, quality, activeBody, frame, (canvas) => {
    onFirstDraw(canvas, hw, quality);
    clearTimeout(codePrefetch.current);
    if (quality === "final") codePrefetch.current = setTimeout(() => prefetchModelCode(useStore.getState().hardware.model), 3000);
  }, (detail) => prepareOfflineConsole(hw.model, detail), presentWarmFrame);
  useEffect(() => () => clearTimeout(codePrefetch.current), []);
  useEffect(() => () => disposeBodyPreview(preview), [preview]);
  // Once the console is up, read the other models' stored shapes for instant switching.
  useEffect(() => {
    const timer = setTimeout(() => void prefetchStoredModels(), 3000);
    return () => clearTimeout(timer);
  }, []);
  // Dev (or a build with VITE_SCENE_HOOK=1): lets scripts/model-views.mjs, load-profile.mjs
  // and scene-fingerprint.mjs frame and inspect the console.
  if (import.meta.env.DEV || import.meta.env.VITE_SCENE_HOOK) (window as any).__scene = {
    scene, camera, gl,
    get controls() { return controls.current; },
    get model() { return modelGroup.current; },
    get rendered() { return drawnModel.current === hw.model && quality !== "preview" && !drawnPreview.current; },
    get quality() { return quality; },
    get previewRendered() { return drawnModel.current === hw.model && quality === "preview" && drawnPreview.current; },
    get posterInsets() { return posterLayout(hw.model).insets; },
  };
  const lid = useRef(lidOpen ? (flatterLid ? 1 : normalOpening) : 0);
  const lidVel = useRef(0);
  const lidRest = useRef<{ open: boolean; speed: number } | null>(null);
  const drag = useRef<{ value: number; speed: number } | null>(null);
  const lidContacts = useMemo(() => createLidContacts(lidOpenStops(dims), (open, speed) => {
    hardwareFeedback(hw.model, open ? "lidOpen" : "lidClose", speed);
  }), [dims, hw.model]);
  const backlight = useRef(system.backlight);
  const [volume, setVol] = useState(getVolume);
  const powerLamp = useRef(Number(system.power !== "off"));
  const [lampTween] = useState(() => new Tween(duration.short, undefined, powerLamp.current));
  const latest = useRef({ lidOpen, onLidToggle });
  latest.current = { lidOpen, onLidToggle };

  // ---- framing ----------------------------------------------------------
  const [initialPose] = useState(() => computePlayPose(size.width, size.height, posterLayout(hw.model).insets, poseDims, flatterLid, lidOpen, orientation));
  const pose = useRef(initialPose);
  const [insetsKey, setInsetsKey] = useState(0);
  useEffect(() => {
    // Re-frame when the HUD wraps/reflows (fonts load, viewport changes).
    const ro = new ResizeObserver(() => setInsetsKey((k) => k + 1));
    for (const sel of [".hud", ".session", ".disclaimer"]) {
      const el = document.querySelector(sel);
      if (el) ro.observe(el);
    }
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    const { insets } = posterLayout(hw.model);
    const next = computePlayPose(size.width, size.height, insets, poseDims, flatterLid, lidOpen, orientation);
    pose.current = next;
    if (controls.current) controls.current.maxDistance = Math.max(60, next.distance * 1.4);
  }, [size.width, size.height, insetsKey, hw.model, poseDims, flatterLid, lidOpen, orientation]);
  useEffect(() => {
    if (!lidOpen) setReleasedPose(undefined);
  }, [lidOpen]);
  useLayoutEffect(() => {
    if (lastModel.current.model === hw.model) return;
    const angleRatio = lastModel.current.maxOpening / maxOpening;
    lid.current = Math.min(lid.current * angleRatio, 1);
    lidVel.current *= angleRatio;
    lidRest.current = null;
    lastModel.current = { model: hw.model, maxOpening };
    swapTime.current = 0;
  }, [hw.model, maxOpening]);
  const snapped = useRef(false);
  const framingElapsed = useRef(0);
  // Manual camera gestures pause framing until Focus or a console orientation change.
  const userCamera = useRef(false);
  const touchOrbit = useRef(false);
  const canOrbit = () => grabs.current === 0 && !touchOrbit.current && !useCameraLock.getState().locked;
  const syncOrbit = () => { if (controls.current) controls.current.enabled = canOrbit(); };
  useEffect(() => {
    // Right and middle drags belong to the camera. R3F listens on the canvas's parent, so
    // stopping them at the canvas keeps them off the console's buttons, lid and switches
    // while OrbitControls (on the canvas itself) still gets them.
    const canvas = gl.domElement;
    const cameraOnly = (e: PointerEvent) => {
      if (e.pointerType === "mouse" && e.button > 0) e.stopPropagation();
    };
    canvas.addEventListener("pointerdown", cameraOnly);
    return () => canvas.removeEventListener("pointerdown", cameraOnly);
  }, [gl]);
  const touchCamera = useRef<ReturnType<typeof attachTouchCamera>>(null);
  function clearOrbitDamping(ctl: OrbitControlsImpl) {
    // Discard residual orbit movement without disturbing the visible camera.
    const position = camera.position.clone();
    const quaternion = camera.quaternion.clone();
    const target = ctl.target.clone();
    ctl.enableDamping = false;
    ctl.update();
    camera.position.copy(position);
    camera.quaternion.copy(quaternion);
    ctl.target.copy(target);
    camera.updateMatrixWorld();
    ctl.enableDamping = !motionPreference.matches;
  }

  useEffect(() => {
    if (!(camera instanceof THREE.PerspectiveCamera)) return;
    const touch = attachTouchCamera({
      canvas: gl.domElement, camera, controls: () => controls.current,
      orbiting(active) {
        touchOrbit.current = active;
        if (active) {
          userCamera.current = true;
          if (controls.current) clearOrbitDamping(controls.current);
        }
        syncOrbit();
      },
      locked: () => useCameraLock.getState().locked,
      brightnessChord(first, event) {
        if (selectPointer.current !== first || !system.awake || !system.heldButtons.has("SELECT") || !isDSiModel(system.displayedModel)) return false;
        const hit = frontmostVisible(pointerRay(gl.domElement, camera, event.clientX, event.clientY), scene);
        const control = hit?.userData.control;
        return !!hit && (control === "volume-up" || control === "volume-down") && !!activeBody.current?.getObjectById(hit.id);
      },
      requestFrame: frame.request,
    });
    touchCamera.current = touch;
    return () => {
      touchCamera.current = null;
      touch.dispose();
    };
  }, [gl, camera, scene, frame]);
  useLayoutEffect(() => {
    userCamera.current = false;
    framingElapsed.current = 0;
    touchCamera.current?.stopGlide();
  }, [viewKey, hw.model, orientation]);
  useLayoutEffect(() => {
    function applyLock() {
      const ctl = controls.current;
      if (!ctl) return;
      syncOrbit();
      if (!useCameraLock.getState().locked) return;
      userCamera.current = true;
      touchCamera.current?.stopGlide();
      clearOrbitDamping(ctl);
    }
    function applyMotionPreference() {
      if (controls.current) clearOrbitDamping(controls.current);
    }
    applyLock();
    applyMotionPreference();
    motionPreference.addEventListener("change", applyMotionPreference);
    const unsubscribe = useCameraLock.subscribe(applyLock);
    return () => {
      unsubscribe();
      motionPreference.removeEventListener("change", applyMotionPreference);
    };
  }, [camera, motionPreference]);
  useEffect(() => {
    const ctl = controls.current;
    if (!ctl) return;
    const moved = () => {
      userCamera.current = true;
      touchCamera.current?.stopGlide();
    };
    ctl.addEventListener("start", moved);
    return () => ctl.removeEventListener("start", moved);
  }, []);
  const roll = useRef(0);
  const sph = useMemo(() => ({ cur: new THREE.Spherical(), goal: new THREE.Spherical(), off: new THREE.Vector3() }), []);

  const canvasPointers = useRef(new Set<number>());
  useEffect(() => {
    const canvas = gl.domElement;
    const active = canvasPointers.current;
    // Observe before the touch bridge consumes screen events in the capture phase.
    const down = (event: PointerEvent) => active.add(event.pointerId);
    const up = (event: PointerEvent) => active.delete(event.pointerId);
    const clear = () => active.clear();
    canvas.addEventListener("pointerdown", down, true);
    canvas.addEventListener("lostpointercapture", up, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    window.addEventListener("blur", clear);
    return () => {
      canvas.removeEventListener("pointerdown", down, true);
      canvas.removeEventListener("lostpointercapture", up, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
      window.removeEventListener("blur", clear);
      clear();
    };
  }, [gl]);

  const stylusInput = useMemo(() => createStylusPointer(gl.domElement, frame.request), [gl, frame]);
  useEffect(() => stylusInput.attach(), [stylusInput]);

  useEffect(
    () =>
      attachTouchBridge({
        canvas: gl.domElement,
        camera: () => camera,
        screen: () => bottomRef.current,
        system,
        onScreenPress: () => {
          if (stylusInput.free) hardwareFeedback(system.displayedModel, "stylusTap");
        },
        size: () => {
          const g = bottomRef.current?.geometry as THREE.PlaneGeometry | undefined;
          return { w: g?.parameters.width ?? 1, h: g?.parameters.height ?? 1 };
        },
      }),
    [gl, camera, stylusInput],
  );

  useLayoutEffect(() => registerPhotoSource(() => {
    if (!modelGroup.current || !controls.current || !(camera instanceof THREE.PerspectiveCamera)) return;
    return { gl, console: modelGroup.current, camera, target: controls.current.target, lcd: [topTexture, bottomTexture], environment: scene.environment };
  }), [gl, camera, scene, topTexture, bottomTexture]);

  useEffect(() => {
    // Extend the existing Playwright hook with projections of the actual LCD meshes.
    const debug = (window as any).__dualscreen;
    if (!debug) return;
    debug.projectScreens = (pixel = { x: SCREEN_W / 2, y: SCREEN_H / 2 }) => {
      const bottom = bottomRef.current;
      const top = modelGroup.current?.getObjectsByProperty("isMesh", true).find((object) =>
        ((object as THREE.Mesh).material as THREE.MeshBasicMaterial).map === topTexture,
      ) as THREE.Mesh | undefined;
      if (!top || !bottom) return null;
      const rect = gl.domElement.getBoundingClientRect();
      const project = (mesh: THREE.Mesh, u: number, v: number) => {
        const { width, height } = (mesh.geometry as THREE.PlaneGeometry).parameters;
        const local = new THREE.Vector3((u - 0.5) * width, (0.5 - v) * height, 0);
        const p = mesh.localToWorld(local).project(camera);
        return { x: rect.left + (p.x + 1) * rect.width / 2, y: rect.top + (1 - p.y) * rect.height / 2, z: p.z };
      };
      const corners = (mesh: THREE.Mesh) => [project(mesh, 0, 0), project(mesh, 1, 0), project(mesh, 1, 1), project(mesh, 0, 1)];
      return { top: corners(top), bottom: corners(bottom), touchPoint: project(bottom, pixel.x / SCREEN_W, pixel.y / SCREEN_H) };
    };
    return () => { delete debug.projectScreens; };
  }, [camera, gl, topTexture]);

  useFrame(({ clock }, rawDt) => {
    const dt = Math.min(rawDt, 0.05);
    const reducedMotion = motionPreference.matches;

    // The model can change while the same scene, touch bridge and system keep running.
    if (swapTime.current < 1 && (reducedMotion || shadersReady())) {
      swapTime.current = reducedMotion ? 1 : Math.min(1, swapTime.current + dt / 0.27);
    }
    const interacting = canvasPointers.current.size > 0 || cartridgeGrab.current;
    const oriented = orientationGroup.current;
    if (oriented && !interacting && oriented.rotation.y !== yaw) {
      oriented.rotation.y = reducedMotion || Math.abs(oriented.rotation.y - yaw) < 0.001
        ? yaw
        : THREE.MathUtils.damp(oriented.rotation.y, yaw, 9, dt);
    }

    // ---- lid: direct drag, else a slightly under-damped spring (tiny physical overshoot) ----
    const target = latest.current.lidOpen ? (flatterLid ? 1 : normalOpening) : 0;
    const grip = drag.current;
    const before = lid.current;
    if (grip !== null) {
      lid.current = reducedMotion || Math.abs(grip.value - before) < 0.0003
        ? grip.value : THREE.MathUtils.damp(before, grip.value, 45, dt);
      if (lid.current !== grip.value) frame.request();
      const hingeSpeed = !reducedMotion && dt > 0 ? Math.abs(lid.current - before) / dt : 0;
      lidContacts(before, lid.current, { speed: Math.max(grip.speed, hingeSpeed) });
    } else {
      const rest = lidRest.current;
      let impact: number | undefined;
      if (reducedMotion) {
        if (before !== target) impact = rest?.speed;
        lid.current = target;
        lidVel.current = 0;
      } else {
        impact = advanceLidSpring(lid, lidVel, target, dims ? 1 : 1.015, rawDt, hw.model);
        if (lid.current !== target || lidVel.current) frame.request();
      }
      const physical = rest && rest.open === latest.current.lidOpen;
      lidContacts(before, lid.current, physical && impact !== undefined ? { stop: target, speed: impact } : undefined);
      if (!physical || impact !== undefined || (lid.current === target && !lidVel.current)) lidRest.current = null;
    }
    system.setLid(lid.current > 0.35);
    if (modelGroup.current) {
      moveConsole(modelGroup.current, controls.current, userCamera.current, lid.current,
        atTable + 0.82 * (1 - swapTime.current) ** 3, dims?.width ?? W, dims?.depth ?? DEPTH, dt, reducedMotion);
    }

    const now = clock.elapsedTime * 1000;
    const lampGoal = Number(system.power !== "off" && !system.shuttingDownNow);
    if (lampTween.target !== lampGoal) lampTween.retarget(lampGoal, now);
    powerLamp.current = lampTween.value(now);
    if (!lampTween.done(now)) frame.request();

    // ---- backlight: quick fade up on wake, slower fade to dark ----
    backlight.current = stepBacklight(backlight.current, system.backlight, dt, !!drawnModel.current && !reducedMotion);

    // Glide around the console to the framed pose after Focus.
    const ctl = controls.current;
    let focusBlend = 0;
    if (ctl && !userCamera.current && (!snapped.current || !interacting)) {
      const goal = pose.current;
      const tgt: THREE.Vector3 = ctl.target;
      const settled = tgt.distanceToSquared(goal.target) < MOTION_EPSILON ** 2 &&
        camera.position.distanceToSquared(goal.position) < MOTION_EPSILON ** 2;
      if (!snapped.current || reducedMotion) {
        focusBlend = 1;
        snapped.current = true;
        tgt.copy(goal.target);
        camera.position.copy(goal.position);
      } else if (!settled || roll.current) {
        framingElapsed.current = Math.min(0.3, framingElapsed.current + dt);
        const easeIn = THREE.MathUtils.smoothstep(framingElapsed.current, 0, 0.3);
        const a = focusBlend = 1 - Math.exp(-dt * 6 * easeIn);
        tgt.lerp(goal.target, a);
        sph.cur.setFromVector3(sph.off.subVectors(camera.position, tgt));
        sph.goal.setFromVector3(sph.off.subVectors(goal.position, goal.target));
        let dTheta = sph.goal.theta - sph.cur.theta;
        if (dTheta > Math.PI) dTheta -= 2 * Math.PI;
        if (dTheta < -Math.PI) dTheta += 2 * Math.PI;
        sph.cur.theta += dTheta * a;
        sph.cur.phi += (sph.goal.phi - sph.cur.phi) * a;
        sph.cur.radius += (sph.goal.radius - sph.cur.radius) * a;
        camera.position.setFromSpherical(sph.cur).add(tgt);
      }
      if (!touchCamera.current) camera.lookAt(tgt);
    }
    roll.current = touchCamera.current?.step(dt, focusBlend) ?? 0;
  }, -0.5); // After orbit controls (-1), before the model and accessories read the pose.

  const onGrab = (active: boolean) => {
    grabs.current += active ? 1 : -1;
    syncOrbit();
  };

  const onVolume = (v: number) => {
    setVolume(v);
    setVol(getVolume());
  };

  const onLidDrag: LidDrag = (value, velocity, phase) => {
    frame.request();
    if (phase === "move") {
      lidRest.current = null;
      // Keep the arrival speed while the pointer continues into a hard stop.
      if (drag.current?.value !== value) drag.current = { value, speed: Math.abs(velocity) };
      return;
    }
    drag.current = null;
    lidVel.current = velocity;
    if (phase === "cancel") return;
    // Fling-aware decision: where would the lid be in ~0.15 s?
    const open = willLidOpen(value, velocity);
    lidRest.current = { open, speed: Math.abs(velocity) };
    if (open && dims) setReleasedPose({ model: hw.model, angle: releasedLidAngle(dims, value) });
    if (open !== latest.current.lidOpen) latest.current.onLidToggle();
  };

  return (
    <>
      <color attach="background" args={[light?.background ?? palette.background]} />
      {evenLighting ? <EvenLighting /> : <>
        <hemisphereLight args={[light?.sky ?? palette.sky, light?.bounce ?? palette.ground, light?.ambient ?? 0.55]} />
        <directionalLight
          ref={keyLight}
          position={[5, 16, 9]}
          intensity={light?.intensity ?? 1.9}
          color={light?.key ?? "#fff6ec"}
          castShadow={shadows === "dynamic"}
          shadow-mapSize={[2048, 2048]}
          shadow-bias={-0.0004}
          shadow-normalBias={0.025}
          shadow-camera-left={-11}
          shadow-camera-right={11}
          shadow-camera-top={11}
          shadow-camera-bottom={-11}
          shadow-camera-near={2}
          shadow-camera-far={45}
        />
        <directionalLight position={[-9, 7, 3]} intensity={light?.fillIntensity ?? 0.45} color={light?.fill ?? "#e8efff"} />
        <directionalLight position={[0, 6, -12]} intensity={light?.rim ?? 0.5} />
        <StudioEnvironment invalidate={frame.invalidate} resolution={graphics.reflections} intensity={light?.reflections} />
      </>}
      {RoomView ? <RoomView low={graphics.detail === "low"} anisotropy={graphics.anisotropy} floor={floor} /> : hasFloor && <Table floor={floor} palette={palette} />}
      <group ref={orientationGroup} rotation-y={initialYaw}>
        <group ref={modelGroup} position={[0, atTable, 0]}>
          <ModelBodies retain={detail === "final"} activeRoot={activeBody} id={hw.model} View={View} preview={preview}
            drawnFinalBodies={drawnFinalBodies}
            controls={{
              topTexture, bottomTexture, lid, backlight, bottomScreenRef: bottomRef,
              powered: system.power !== "off", powerLamp, asleep: system.power === "sleep",
              held: system.heldButtons, onButton: (b, down, cancelled, pointerId) => {
                if (b === "SELECT") selectPointer.current = down ? pointerId : undefined;
                system.button(b, down, undefined, cancelled);
              },
              onPower: () => {
                if (system.shuttingDownNow) return;
                if (hw.model === "lite") hardwareFeedback(hw.model, "powerSlide");
                system.togglePower();
              },
              onReset: () => {
                if (system.awake && !system.shuttingDownNow) system.transition("menu");
              },
              onControl: (control, down) => controlFeedback(hw.model, control, down),
              stylusPointer: stylusInput,
              onStylusRest: out => hardwareFeedback(hw.model, out ? "stylusOut" : "stylusIn"),
              onLidDrag, onLidTap: () => onLidDrag(normalOpening, 0, "release"),
              onGrab, requestMotion: frame.request, volume, wireless, indicatorBrightness, onVolume,
              onVolumeStep: (delta) => {
                if (!system.adjustBrightnessWithSelect(Math.sign(delta))) onVolume(getVolume() + delta);
              }, colors: shell,
            }} />
          <ConsoleAccessories consoleRef={modelGroup} attachment={strapAttachment} hardware={hw} dims={dims} lid={lid} tableY={TABLE_Y} motionPreference={motionPreference} />
        </group>
        {hasFloor && shadows !== "off" && <GroundShadows dims={dims} floor={floor} palette={palette} dynamic={shadows === "dynamic"} />}
      </group>
      {cartridgeShelf && (
        <CartridgeShelf {...cartridgeShelf} consoleRef={modelGroup} model={hw.model} slot={cartridgeSlots.ds}
          consoleWidth={dims?.width ?? W} tableY={TABLE_Y} powered={system.power !== "off"}
          onMotion={frame.request}
          onGrab={(active) => {
            cartridgeGrab.current = active;
            onGrab(active);
          }} />
      )}
      <OrbitControls
        ref={controls}
        onChange={frame.request}
        makeDefault
        // On the canvas itself (drei's default is its parent), so the right/middle-button filter
        // above can keep those drags from R3F's handlers without hiding them from the camera.
        domElement={gl.domElement}
        enabled={canOrbit()}
        // Right-drag pans. Left-drag and middle-drag orbit unless hardware owns the pointer.
        mouseButtons={{ LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.ROTATE, RIGHT: THREE.MOUSE.PAN }}
        touches={{ ONE: THREE.TOUCH.ROTATE, TWO: -1 as THREE.TOUCH }}
        zoomSpeed={zoomSpeed}
        screenSpacePanning
        enableDamping={!motionPreference.matches}
        dampingFactor={0.12}
        minDistance={12}
        maxPolarAngle={hasFloor ? Math.PI * 0.49 : Math.PI - 0.05}
        target={initialPose.target}
      />
    </>
  );
}
