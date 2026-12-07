import { duration } from "../../motion/tokens";
import { grabLid, lidGripBox, LID_GRIP_PROXY } from "../lidGrab";
import { useModelFrame } from "./modelActivity";
import { useThree, type ThreeEvent } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { TessellateModifier } from "three/addons/modifiers/TessellateModifier.js";
import type { CartridgeSlots, ConsoleModelProps, StrapAttachment } from "../types";
import {
  BASE_TOP,
  DEPTH,
  FRONT,
  MAX_OPEN,
  R,
  SCREEN_H,
  SCREEN_W,
  SCREEN_Z,
  TB,
  TL,
  W,
} from "../dims";
import {
  barrelGeometry,
  batchMaterialGroups,
  buttonGeometry,
  canvasTexture,
  faceDecal,
  glowTexture,
  letterTexture,
  luminance,
  moldedCap,
  profiledSlab,
  roundedCrossShape,
  roundedRectShape,
  surfaceNoise,
  type FaceRecess,
} from "../geometry";
import { useModelMaterials } from "./modelMaterials";
import { staticTransform } from "../sceneMotion";
import { approach, buttonTravel, DPad, FaceButton, NO_RAYCAST, ScreenAssembly, solveParam, usePointerTools, usePointerTracking, SlidingStylus, type Press } from "./parts";
import { liteInnerBottomHeight, liteInnerTopHeight, liteOuterTopHeight } from "./liteSurfaces";
import { LITE_BASE_WIDTH, LITE_TOUCH_SEAT, liteBaseFrontSetback, liteDeckGeometry } from "./liteDeck";
import { LITE_LCD_SEAT, LITE_LINER_WIDTH, LITE_LINER_FRONT, LITE_LINER_CORNER, liteLinerInset } from "./liteLidSurface";
import { LiteUnderside, LITE_PAN_HEIGHT, LITE_STYLUS_Y, LITE_STYLUS_Z, LITE_STYLUS_TRAVEL, liteStylus } from "./liteUnderside";
import { geometryPart, persistentCache, useGeometryPart } from "./persistentMemo";

const POWER_TRAVEL = 0.2;
const VOL_TRAVEL = 0.62;
// The Lite manual places volume on the front edge, to the left of Slot-2.
const VOL_X = -W / 2 + 1.75;
const VOL_Y = BASE_TOP - TB / 2;
const VOL_Z = FRONT - liteBaseFrontSetback(VOL_X) + 0.004;

/**
 * Procedurally modelled DS Lite–style handheld (original geometry, no extracted assets).
 * Every part is built from simple profiles (extruded rounded rectangles, lathes) in dims.ts units.
 */

const BASE_CENTRE = DEPTH / 2 - R;
const LID_INNER_REAR = R - 0.012;
const LID_CENTRE = (LITE_LINER_FRONT + LID_INNER_REAR) / 2;
const LID_DEPTH = LITE_LINER_FRONT - LID_INNER_REAR;
const BARREL_RADIUS = R - 0.012;
const LID_OUTER_REAR = BARREL_RADIUS + 0.003;
const LID_OUTER_BEVEL = 0.31;
const LID_INNER_BEVEL = 0.017;
const LID_RIM_WIDTH = 0.022;
const LID_HINGE_ROLL = 0.021;
const HINGE_LINER_JOIN = LID_INNER_REAR + LID_HINGE_ROLL;
const TOP_BEZEL_Z = SCREEN_Z - LITE_LCD_SEAT.z;
const TOP_BEZEL_TOP = -0.012;
const TOP_BORDER = 0.027;
const TOP_APERTURE_RADIUS = 0.049;
const TOP_FRAME_RADIUS = TOP_APERTURE_RADIUS + TOP_BORDER;
const TOP_SCREEN_Y = TOP_BEZEL_TOP - 0.034;
const LID_PAD_X = 4.788;
const LID_PAD_WIDTH = 0.405;
const LID_PAD_RADIUS = 0.128;
const EDGE_PAD_WIDTH = 0.125;
const EDGE_PAD_X = (LITE_LINER_WIDTH - EDGE_PAD_WIDTH) / 2;
const EDGE_PAD_Z = 5.922;
const EDGE_PAD_LENGTH = 0.915;
const EDGE_PAD_RADIUS = EDGE_PAD_WIDTH * 0.40;
const SPEAKER_RADIUS = W * 0.0055;
const LID_PADS = [-1, 1].flatMap((side) => [
  ...[0.850, 6.216].map((lidZ) => ({
    x: side * LID_PAD_X, z: SCREEN_Z - lidZ - side * LID_PAD_X * Math.sin(LITE_LCD_SEAT.yaw),
    w: LID_PAD_WIDTH, d: LID_PAD_WIDTH, radius: LID_PAD_RADIUS, edge: false,
  })),
  { x: side * EDGE_PAD_X, z: SCREEN_Z - EDGE_PAD_Z, w: EDGE_PAD_WIDTH, d: EDGE_PAD_LENGTH, radius: EDGE_PAD_RADIUS, edge: true },
]);
const SPEAKER_HOLES = [-1, 1].flatMap((side) => [-0.255, 0.255].flatMap((row) => [-0.511, 0, 0.511].map((column) => ({
  x: side * 5.067 + column, z: SCREEN_Z - (3.429 + row),
}))));
const D_PAD_X = -5.14;
const D_PAD_Z = 2.899;
const D_PAD_SIZE = 1.865;
const D_PAD_ARM = 0.670;
const D_PAD_CORNER = W * 0.0046;
const D_PAD_BEVEL = 0.040;
const D_PAD_INSIDE_RADIUS = 0.058;
const ACTION_RADIUS = 0.384;
const SMALL_RADIUS = 0.186;
const TOUCH_LCD_OFFSET = 0.005;
const TOUCH_WIDTH = 6.295; // digitizer surround, wider than the active LCD
const TOUCH_HEIGHT = TOUCH_WIDTH * SCREEN_H / SCREEN_W;
const TOUCH_BEZEL_Z = LITE_TOUCH_SEAT.z;
const TOUCH_BORDER = 0.034;
const TOUCH_FRAME_RADIUS = 0.078;
const TOUCH_BEZEL_W = LITE_TOUCH_SEAT.width;
const TOUCH_BEZEL_D = LITE_TOUCH_SEAT.depth;
const TOUCH_BEZEL_RADIUS = LITE_TOUCH_SEAT.radius;
const TOUCH_BEZEL_TOP = -0.002;
const TOUCH_BEZEL_THICKNESS = 0.105;
const TOUCH_SCREEN_Y = TOUCH_BEZEL_TOP - 0.055;
const BARREL_LENGTH = W * 0.754;
const BARREL_END_ROUND = 0.009;
const BARREL_INNER_RISE = 0.12;
const KNUCKLE_RADIUS = R - 0.002;
const KNUCKLE_END_X = W / 2;
const KNUCKLE_END_ROUND = W * 0.035;
const KNUCKLE_SEAM_ROUND = BARREL_END_ROUND;
const CAP_CLEARANCE = 0.016;
// Projected limits on the fixed knuckle keep both window tips clear of the open liner.
const LED_LENGTH = 0.60;
const LED_VIEW_Z = 0.041;
const LED_RECESS = 0.019;
const CHARGE_LED_X = W * (0.9295 - 0.5);
const POWER_LED_X = CHARGE_LED_X + W * 0.017;
const MIC_LID_Z = 0.038;
const MIC_WIDTH = 0.117;
const MIC_LENGTH = 0.363;
const MIC_DEPTH = 0.028;
const lidFace = (x: number, z: number) => liteInnerTopHeight(x, SCREEN_Z - z);

const ACTION_X = 5.103;
const ACTION_Z = 2.597;
const ACTION_SPACING = 0.77;
const ABXY = [
  ["X", ACTION_X, ACTION_Z - ACTION_SPACING],
  ["Y", ACTION_X - ACTION_SPACING, ACTION_Z],
  ["A", ACTION_X + ACTION_SPACING, ACTION_Z],
  ["B", ACTION_X, ACTION_Z + ACTION_SPACING],
] as const;
const SMALL_X = 4.154;
const SMALLS = [["START", SMALL_X, 5.070], ["SELECT", SMALL_X, 5.841]] as const;
const LABEL_X = SMALL_X + 1.00;
const LABEL_Z = (SMALLS[0][2] + SMALLS[1][2]) / 2;

// Rear edge, between the DS card slot and R (manual, "Wrist Strap Attachment").
export const LITE_STRAP_ATTACHMENT: StrapAttachment = {
  position: [2.75, BASE_TOP - TB * 0.55, -R + 0.016],
  outward: [0, 0, -1],
};

export const LITE_CARTRIDGE_SLOTS: CartridgeSlots = {
  ds: { position: [0, BASE_TOP - TB * 0.46, -R - 0.008], inward: [0, 0, 1], labelNormal: [0, -1, 0], depth: 3.09, release: "push" },
  gba: { position: [0, BASE_TOP - TB * 0.62, FRONT], inward: [0, 0, -1], labelNormal: [0, -1, 0], depth: 3.65 },
};

// The console ---------------------------------------------------------------

const shells = persistentCache("DSLite");
const KNUCKLE_LENGTH = KNUCKLE_END_X - BARREL_LENGTH / 2 - 0.012;
const KNUCKLE_X = KNUCKLE_END_X - KNUCKLE_LENGTH / 2;

// The skirt's finite differences use Math.hypot. Node and Chromium can produce
// different final normal bits, so keep these bearings in the browser's cache.
export const liteKnucklePart = geometryPart(shells, "knuckles", () => {
  const knuckleR = knuckleGeometry(KNUCKLE_X, KNUCKLE_LENGTH, KNUCKLE_SEAM_ROUND, KNUCKLE_END_ROUND);
  return {
    knuckleL: knuckleGeometry(-KNUCKLE_X, KNUCKLE_LENGTH, KNUCKLE_END_ROUND, KNUCKLE_SEAM_ROUND),
    knuckleR,
    ledPanel: finishHingeCover(hingeIndicatorPanel(knuckleR, KNUCKLE_X), true),
  };
});

export const liteShellPart = geometryPart(shells, "lite", (preview = false) => {
  const upperThickness = TB - LITE_PAN_HEIGHT;
  const base = liteDeckGeometry([
    ...indicatorSeats(),
    touchBezelPocket(),
    controlPocket(D_PAD_X + 0.003, D_PAD_Z, (inset) => {
      const clearance = 0.025 - inset;
      const points = roundedCrossShape(
        D_PAD_SIZE + 2 * clearance, D_PAD_ARM + 2 * clearance, D_PAD_CORNER + clearance,
        D_PAD_INSIDE_RADIUS - clearance,
      ).getPoints();
      points.pop(); // Shape closes at its starting point.
      return points;
    }, [[0, 0], [0.005, 0.006, 1], [0.017, 0.025, 1], [0.017, 0.205, 1]]),
    ...ABXY.map(([, x, z]) => controlPocket(x, z, (inset) => circleOutline(ACTION_RADIUS + 0.014 - inset),
      [[0, 0], [0.004, 0.008], [0.008, 0.022, 1], [0.008, 0.060, 1]])),
    ...SMALLS.map(([, x, z]) => controlPocket(x, z, (inset) => circleOutline(SMALL_RADIUS + 0.017 - inset),
      [[0, 0], [0.003, 0.007, 2], [0.003, 0.076, 1]])),
  ], upperThickness, preview);
  const barrel = liteBarrelGeometry(preview);
  return {
    base: batchMaterialGroups(base),
    lid: batchMaterialGroups(liteLidGeometry(preview)),
    barrel,
    hingeBlend: hingeBlendGeometry(barrel, preview),
    core: new THREE.CylinderGeometry(R - 0.12, R - 0.12, BARREL_LENGTH + 0.12, 64).rotateZ(Math.PI / 2),
    dPad: shadeCapSkirt(moldedCap(
      roundedCrossShape(
        D_PAD_SIZE - 2 * D_PAD_BEVEL, D_PAD_ARM - 2 * D_PAD_BEVEL,
        D_PAD_CORNER - D_PAD_BEVEL, D_PAD_INSIDE_RADIUS + D_PAD_BEVEL,
      ),
      D_PAD_SIZE, D_PAD_SIZE, 0.187, D_PAD_BEVEL,
    )),
    face: shadeCapSkirt(buttonGeometry(ACTION_RADIUS, 0.372, 0.014, 0.049,
      { height: 0.172, inset: 0.008, bevel: 0.009, taper: 0.010 })),
    small: buttonGeometry(SMALL_RADIUS, 0.227, 0.019, 0.024),
    print: faceDecal(1.59, (SMALLS[1][2] - SMALLS[0][2]) * 208 / 124, liteInnerBottomHeight, LABEL_X, LABEL_Z),
    ...liteStylus(preview),
    powerTrack: new THREE.ShapeGeometry(roundedRectShape(0.56, 0.24, 0.035)),
    volumeTrack: new THREE.ShapeGeometry(roundedRectShape(VOL_TRAVEL + 0.32, 0.16, 0.025)),
    touchBezel: touchBezelGeometry(),
    topBezel: topBezelGeometry(),
    ledGlow: finishHingeCover(hingeDecal(new THREE.PlaneGeometry(0.23, LED_LENGTH + 0.06, 6, 18), KNUCKLE_RADIUS + 0.003, LED_VIEW_Z), true),
    micLabel: micDecal(new THREE.PlaneGeometry(0.80, 0.31, 1, 8)),
    lidPads: LID_PADS.map(({ x, z, w, d, radius, edge }) => profiledSlab({
      w, d, t: edge ? 0.050 : 0.024, rRear: radius, rFront: radius, bevelBottom: 0, bevelTop: edge ? 0.012 : 0.007,
      topRoll: edge ? undefined : [0.014, 0.014],
      depthProfile: {
        axis: "x", sections: edge ? [-0.04, 0, 0.04] : [], preserveNormals: true,
        height: (y, localZ, localX) => y + lidFace(x + localX, z + localZ) - lidFace(x, z),
      },
    })),
  };
});

function createLiteMaterials(colors: ConsoleModelProps["colors"]) {
  const noise = surfaceNoise();
  const shellMat = new THREE.MeshPhysicalMaterial({
    color: colors.shell, roughness: 0.34, roughnessMap: noise, metalness: colors.metalness ?? 0,
    clearcoat: 1, clearcoatRoughness: 0.045, clearcoatRoughnessMap: noise, envMapIntensity: 0.9,
  });
  const baseMat = colors.inner ? shellMat.clone() : shellMat;
  if (colors.inner) baseMat.color.set(colors.inner);
  const seamMat = baseMat.clone();
  seamMat.color.multiplyScalar(0.66);
  seamMat.roughness = 0.55;
  const touchBezelMat = baseMat.clone();
  touchBezelMat.color.multiply(new THREE.Color(0.9, 0.93, 0.96));
  touchBezelMat.roughness = 0.44;
  touchBezelMat.clearcoat = 0.5;
  const lidBezelMat = touchBezelMat.clone();
  lidBezelMat.color.multiply(new THREE.Color(0.64, 0.71, 0.78));
  touchBezelMat.color.multiply(new THREE.Color(0.87, 0.93, 0.98));
  touchBezelMat.clearcoat = 0.32;
  const linerMat = baseMat.clone();
  linerMat.clearcoat = 0.18;
  linerMat.roughness = 0.48;
  const lidRimMat = linerMat.clone();
  lidRimMat.vertexColors = true;
  const knuckleMat = baseMat.clone();
  knuckleMat.roughness = 0.4;
  knuckleMat.clearcoat = 0.5;
  knuckleMat.clearcoatRoughness = 0.22;
  const innerColor = colors.inner ?? colors.shell;
  const dark = luminance(innerColor) < 0.12;
  const lidPadMat = new THREE.MeshStandardMaterial({
    color: baseMat.color.clone().multiplyScalar(dark ? 1.4 : 0.89), roughness: 0.83,
  });
  const trimMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(colors.shell).multiplyScalar(dark ? 1.35 : 0.9), roughness: 0.3,
    metalness: colors.metalness ?? 0, clearcoat: 0.7, clearcoatRoughness: 0.12, roughnessMap: noise,
  });
  const grooves = canvasTexture(128, 128, (g) => {
    g.fillStyle = "#fff";
    g.fillRect(0, 0, 128, 128);
    g.fillStyle = "#bcbcbc";
    for (let arm = 0; arm < 4; arm++) {
      g.save();
      g.translate(64, 64);
      g.rotate(arm * Math.PI / 2);
      g.filter = "blur(0.65px)";
      g.beginPath();
      g.roundRect(-2.3, -50.6, 4.6, 23.2, 1.3);
      g.fill();
      g.restore();
    }
  });
  const buttonMat = new THREE.MeshPhysicalMaterial({
    color: colors.buttons, vertexColors: true, map: grooves, bumpMap: grooves,
    bumpScale: 0.009, roughness: 0.42, clearcoat: 0.35, clearcoatRoughness: 0.3,
  });
  const letterMats = {} as Record<"A" | "B" | "X" | "Y", THREE.MeshPhysicalMaterial>;
  for (const letter of ["A", "B", "X", "Y"] as const) {
    const legend = letterTexture(letter, colors.buttons, true, 0.7);
    letterMats[letter] = new THREE.MeshPhysicalMaterial({
      vertexColors: true, map: legend, bumpMap: legend, bumpScale: luminance(colors.buttons) > 0.35 ? 0.009 : -0.009,
      roughness: 0.36, clearcoat: 0.5, clearcoatRoughness: 0.2,
    });
  }
  const smallBtnMat = new THREE.MeshPhysicalMaterial({ color: dark ? "#3a3a3d" : "#c9c9c6", roughness: 0.3, metalness: 0.15, clearcoat: 0.6 });
  const recessMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(innerColor).multiplyScalar(0.27), roughness: 0.86 });
  const frameMat = new THREE.MeshBasicMaterial({ color: "#0a0a0b" });
  const holeMat = new THREE.MeshBasicMaterial({ color: "#060606" });
  const glassMat = new THREE.MeshStandardMaterial({
    color: "#000000", roughness: 0.06, metalness: 0, transparent: true,
    blending: THREE.AdditiveBlending, depthWrite: false, envMapIntensity: 0.4,
  });
  const metalMat = new THREE.MeshStandardMaterial({ color: "#b9bcc0", roughness: 0.28, metalness: 0.85 });
  return { shellMat, baseMat, seamMat, touchBezelMat, lidBezelMat, linerMat, lidRimMat, knuckleMat, lidPadMat, trimMat, buttonMat,
    letterMats, smallBtnMat, recessMat, frameMat, holeMat, glassMat, metalMat, dark };
}

function disposeLiteMaterials({ dark: _dark, letterMats, ...materials }: ReturnType<typeof createLiteMaterials>) {
  materials.buttonMat.map?.dispose();
  for (const material of Object.values(letterMats)) material.map?.dispose();
  for (const material of new Set([...Object.values(materials), ...Object.values(letterMats)])) material.dispose();
}

export function DSLite(p: ConsoleModelProps) {
  const held = p.held;
  const tools = usePointerTools();
  const followPointer = usePointerTracking();
  const gl = useThree((s) => s.gl);
  const lidGroup = useRef<THREE.Group>(null);
  const topLcd = useRef<THREE.Mesh>(null);
  const root = useRef<THREE.Group>(null);
  // Latest props for long-lived pointer handlers.
  const latest = useRef(p);
  latest.current = p;

  const { shellMat, baseMat, seamMat, touchBezelMat, lidBezelMat, linerMat, lidRimMat, knuckleMat, lidPadMat, trimMat, buttonMat,
    letterMats, smallBtnMat, recessMat, frameMat, holeMat, glassMat, metalMat, dark } = useModelMaterials("lite", p.colors, () => createLiteMaterials(p.colors), disposeLiteMaterials);

  // Pixel-crisp screens: nearest magnification (set by Screen), plus anisotropy for oblique views.
  useLayoutEffect(() => {
    const a = Math.min(8, gl.capabilities.getMaxAnisotropy());
    for (const t of [p.topTexture, p.bottomTexture]) {
      if (t.anisotropy !== a) {
        t.anisotropy = a;
        t.needsUpdate = true;
      }
    }
  }, [gl, p.topTexture, p.bottomTexture]);

  // ---- geometry -----------------------------------------------------------
  const geo = useGeometryPart(liteShellPart);
  const grip = useMemo(() => lidGripBox({ geometry: geo.lid, y: 0, z: LID_CENTRE }), [geo.lid]);
  const { knuckleL, knuckleR, ledPanel } = useGeometryPart(liteKnucklePart);
  const baseMaterials = useMemo(() => [knuckleMat, recessMat, seamMat], [knuckleMat, recessMat, seamMat]);
  const barrelMaterials = useMemo(() => [linerMat, shellMat], [linerMat, shellMat]);
  const hingeMaterials = useMemo(() => [linerMat, seamMat, holeMat], [linerMat, seamMat, holeMat]);
  const lidMaterials = useMemo(
    () => [shellMat, seamMat, holeMat, lidRimMat, linerMat, recessMat, lidPadMat],
    [shellMat, seamMat, holeMat, lidRimMat, linerMat, recessMat, lidPadMat],
  );
  const touchBezelY = liteInnerBottomHeight(LITE_TOUCH_SEAT.x, TOUCH_BEZEL_Z);

  // ---- layout (base top-face frame: y=0 is the base's top surface, z from the hinge) ----
  const BTN_Y = -0.185;

  // Printed labels next to START / SELECT.
  const printTex = useMemo(
    () =>
      canvasTexture(256, 208, (g) => {
        g.clearRect(0, 0, 256, 208);
        g.font = "400 35px system-ui, sans-serif";
        g.textAlign = "left";
        g.textBaseline = "middle";
        g.fillStyle = luminance(p.colors.inner ?? p.colors.shell) > 0.4 ? "rgba(55,55,55,0.34)" : "rgba(235,235,235,0.6)";
        g.fillText("START", 16, 42);
        g.fillText("SELECT", 16, 166);
      }),
    [p.colors.shell, p.colors.inner],
  );
  useEffect(() => () => printTex.dispose(), [printTex]);
  const micColor = useMemo(() => baseMat.color.clone().multiplyScalar(0.65), [baseMat]);
  const micRelief = useMemo(() => {
    const texture = canvasTexture(128, 52, (g) => {
      g.fillStyle = "black";
      g.fillRect(0, 0, 128, 52);
      g.font = "500 30px system-ui, sans-serif";
      g.fillStyle = "white";
      const ink = g.measureText("MIC.");
      g.fillText("MIC.", 6, (52 + ink.actualBoundingBoxAscent - ink.actualBoundingBoxDescent) / 2);
    });
    texture.colorSpace = THREE.NoColorSpace;
    return texture;
  }, []);
  useEffect(() => () => micRelief.dispose(), [micRelief]);

  // ---- press handling -----------------------------------------------------
  const press: Press = (b, e) => {
    if (e.button > 0) return;
    e.stopPropagation();
    latest.current.onButton(b, true, undefined, e.pointerId);
    latest.current.onGrab?.(true);
    followPointer(
      e.pointerId,
      () => {},
      (event) => {
        latest.current.onButton(b, false, !event);
        latest.current.onGrab?.(false);
      },
    );
  };

  const onLidDown = (event: ThreeEvent<PointerEvent>) => grabLid(event, {
    shell: lidGroup.current, screenTop: LITE_LCD_SEAT.z + SCREEN_H / 2, lcd: topLcd.current,
  }, followPointer, p);

  useModelFrame(() => {
    if (lidGroup.current) lidGroup.current.rotation.x = -p.lid.current * MAX_OPEN;
  });

  // ---- power switch, LEDs, volume, stylus ---------------------------------
  const powerKnob = useRef<THREE.Mesh>(null);
  const powerKick = useRef(-10);
  const clock = useThree((s) => s.clock);
  // The momentary switch springs back after crossing its detent toward the hinge.
  const sw = useRef({ down: false, dragged: false, target: 0, fired: false, motion: { x: 0, v: 0 } });
  const lastPowered = useRef(p.powered);
  if (lastPowered.current !== p.powered) {
    lastPowered.current = p.powered;
    if (!sw.current.fired && !sw.current.down) powerKick.current = clock.elapsedTime;
    sw.current.fired = false;
  }
  const POWER_Z = FRONT - 2.05;

  const ledMat = useMemo(() => new THREE.MeshBasicMaterial({ color: "#1d2a1f", toneMapped: false }), []);
  const chargeMat = useMemo(() => new THREE.MeshStandardMaterial({ color: "#31382c", roughness: 0.35 }), []);
  const glowMat = useMemo(
    () => new THREE.MeshBasicMaterial({ map: glowTexture(), color: "#45ff6a", transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0, toneMapped: false }),
    [],
  );
  useEffect(() => () => {
    ledMat.dispose();
    chargeMat.dispose();
    glowMat.map?.dispose();
    glowMat.dispose();
  }, [ledMat, chargeMat, glowMat]);
  const ledPanelMaterials = useMemo(() => [knuckleMat, seamMat, chargeMat, ledMat], [knuckleMat, seamMat, chargeMat, ledMat]);

  const volKnob = useRef<THREE.Mesh>(null);
  const volShown = useRef(p.volume ?? 0.5);

  useModelFrame((state, rawDt) => {
    const dt = Math.min(rawDt, 0.05);
    const t = state.clock.elapsedTime;
    // Power switch: follows the finger while held, springs back on release.
    const s = sw.current;
    const kicked = (t - powerKick.current) * 1000 < duration.instant;
    const slide = buttonTravel(s.motion, s.down ? s.target : Number(kicked), rawDt);
    if (powerKnob.current) powerKnob.current.position.z = POWER_Z - slide * POWER_TRAVEL;
    if (kicked) p.requestMotion?.();

    // LEDs: steady green when on; slow amber-green breathing while asleep.
    const lp = latest.current;
    const strength = lp.powerLamp.current;
    const sleep = lp.asleep ? 0.5 - 0.5 * Math.cos((t * Math.PI * 2) / 2.6) : 0;
    const r = lp.asleep ? 0.12 + 0.75 * sleep : 0.13;
    const g = lp.asleep ? 0.10 + 0.62 * sleep : 0.95;
    const b = lp.asleep ? 0.02 + 0.05 * sleep : 0.10;
    ledMat.color.setRGB(0.09 + (r - 0.09) * strength, 0.13 + (g - 0.13) * strength, 0.10 + (b - 0.10) * strength);
    glowMat.color.setRGB(lp.asleep ? 1 : 0.13, lp.asleep ? 0.75 : 1, lp.asleep ? 0.2 : 0.13);
    glowMat.opacity = strength * (lp.asleep ? 0.15 + 0.5 * sleep : 0.28);

    // Volume knob follows the value (ease so external changes glide).
    volShown.current = approach(volShown.current, lp.volume ?? 0.5, 25, dt);
    if (volKnob.current) volKnob.current.position.x = (volShown.current - 0.5) * VOL_TRAVEL;


  });

  const onPowerDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.button > 0 || sw.current.down || !root.current) return;
    e.stopPropagation();
    const s = sw.current;
    Object.assign(s, { down: true, dragged: false, target: 0 });
    let actuated = false;
    latest.current.onGrab?.(true);
    const rootM = root.current.matrixWorld.clone();
    const pointAt = (v: number) => new THREE.Vector3(LITE_BASE_WIDTH / 2 + 0.06, BASE_TOP - TB / 2, POWER_Z - v * POWER_TRAVEL * 2.5).applyMatrix4(rootM);
    const start = solveParam(tools, tools.ndc(e), pointAt, 0, 1);
    const toggle = () => {
      actuated = true;
      s.fired = true;
      latest.current.onPower();
    };
    const move = (ev: PointerEvent) => {
      if (!s.dragged && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) return;
      s.dragged = true;
      s.target = THREE.MathUtils.clamp((solveParam(tools, tools.ndc(ev), pointAt, 0, 1) - start) * 2.5, 0, 1);
      if (!actuated && s.target >= 0.9) toggle();
    };
    followPointer(e.pointerId, move, (event) => {
      if (event) {
        move(event);
        if (!s.dragged) {
          powerKick.current = clock.elapsedTime;
          toggle();
        }
      }
      s.down = false;
      latest.current.onGrab?.(false);
    });
  };

  const onVolDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.button > 0 || !root.current) return;
    e.stopPropagation();
    latest.current.onGrab?.(true);
    latest.current.onControl?.("volume-slider", true);
    const rootM = root.current.matrixWorld.clone();
    const pointAt = (v: number) => new THREE.Vector3(VOL_X + (v - 0.5) * VOL_TRAVEL, VOL_Y, VOL_Z + 0.045).applyMatrix4(rootM);
    const update = (ev: PointerEvent) => latest.current.onVolume?.(solveParam(tools, tools.ndc(ev), pointAt, 0, 1));
    followPointer(e.pointerId, update, () => {
      latest.current.onControl?.("volume-slider", false);
      latest.current.onGrab?.(false);
    });
  };

  // ---- scene graph ----------------------------------------------------------
  const sideY = BASE_TOP - TB / 2;
  return (
    <group ref={root}>
      {/* ================= base ================= */}
      <mesh {...staticTransform} geometry={geo.base} material={baseMaterials} position={[0, BASE_TOP - (TB - LITE_PAN_HEIGHT) / 2, BASE_CENTRE]} castShadow receiveShadow />
      <LiteUnderside shell={baseMat} joint={seamMat} shade={recessMat} foot={lidPadMat} steel={metalMat} black={holeMat} dark={dark} held={held} press={press} />

      {/* top face of the base */}
      <group position={[0, BASE_TOP, 0]}>
        <group position={[LITE_TOUCH_SEAT.x, touchBezelY, TOUCH_BEZEL_Z]} rotation-y={LITE_TOUCH_SEAT.yaw}>
          <mesh {...staticTransform} geometry={geo.touchBezel} material={touchBezelMat} receiveShadow />
          <group position={[0, TOUCH_SCREEN_Y, TOUCH_LCD_OFFSET]}>
            <ScreenAssembly texture={p.bottomTexture} backlight={p.backlight} meshRef={p.bottomScreenRef} frame={frameMat} glass={glassMat} width={TOUCH_WIDTH} height={TOUCH_HEIGHT} activeArea={{ width: SCREEN_W, height: SCREEN_H, offsetZ: 0 }} border={TOUCH_BORDER} frameRadius={TOUCH_FRAME_RADIUS} />
          </group>
        </group>

        <DPad material={buttonMat} held={held} onButton={p.onButton} onGrab={p.onGrab} geometry={geo.dPad} position={[D_PAD_X, liteInnerBottomHeight(D_PAD_X, D_PAD_Z) - 0.047, D_PAD_Z]} />

        {ABXY.map(([b, x, z]) => (
          <FaceButton key={b} id={b} position={[x, liteInnerBottomHeight(x, z) + BTN_Y, z]} geometry={geo.face} material={letterMats[b]} held={held.has(b)} press={press} />
        ))}
        {SMALLS.map(([b, x, z]) => (
          <FaceButton key={b} id={b} position={[x, liteInnerBottomHeight(x, z) - 0.18, z]} geometry={geo.small} material={smallBtnMat} held={held.has(b)} press={press} travel={0.06} />
        ))}
        <mesh geometry={geo.print} position={[LABEL_X, 0.002, LABEL_Z]} raycast={NO_RAYCAST}>
          <meshBasicMaterial map={printTex} transparent depthWrite={false} toneMapped={false} />
        </mesh>
      </group>

      {/* Front edge headphone and microphone jacks. */}
      <group position={[0, BASE_TOP - TB / 2 - 0.12, FRONT]}>
        {[[3.35, 0.13], [3.85, 0.15]].map(([x, r]) => (
          <mesh key={x} position={[x, 0.02, 0.002 - liteBaseFrontSetback(x)]} raycast={NO_RAYCAST}>
            <circleGeometry args={[r, 20]} />
            <meshBasicMaterial color="#070707" />
          </mesh>
        ))}
      </group>

      {/* rear edge: AC adapter connector left of the card slot */}
      <mesh position={[-2.75, BASE_TOP - TB * 0.5, -R - 0.001]} rotation={[0, Math.PI, 0]} raycast={NO_RAYCAST}>
        <planeGeometry args={[0.62, 0.28]} />
        <meshBasicMaterial color="#0b0b0c" />
      </mesh>

      {/* right side: power slide switch */}
      <group position={[LITE_BASE_WIDTH / 2, sideY, 0]}>
        <mesh geometry={geo.powerTrack} material={recessMat} position={[0.002, 0, POWER_Z - 0.1]} rotation={[0, Math.PI / 2, 0]} raycast={NO_RAYCAST} />
        <mesh
          ref={powerKnob}
          position={[0.002, 0, POWER_Z]}
          material={smallBtnMat}
          castShadow
          userData={{ control: "power" }}
          onPointerDown={onPowerDown}
        >
          <boxGeometry args={[0.036, 0.17, 0.3]} />
        </mesh>
        <SlidingStylus name="DS Lite stylus" controls={p} travel={LITE_STYLUS_TRAVEL} mouthX={0}
          position={[0, LITE_STYLUS_Y - sideY, LITE_STYLUS_Z]} grip={geo.stylusGrip}
          shaft={geo.stylus} material={baseMat} shaftMaterial={trimMat} />
      </group>

      <group position={[VOL_X, VOL_Y, VOL_Z]}>
        <mesh geometry={geo.volumeTrack} material={recessMat} raycast={NO_RAYCAST} />
        <mesh ref={volKnob} position={[(volShown.current - 0.5) * VOL_TRAVEL, 0, 0.012]} material={smallBtnMat}
          castShadow onPointerDown={onVolDown} userData={{ control: "volume-slider" }}>
          <boxGeometry args={[0.3, 0.13, 0.065]} />
        </mesh>
      </group>

      {/* ================= hinge ================= */}
      <mesh geometry={geo.core} material={holeMat} raycast={NO_RAYCAST} />
      <mesh geometry={knuckleL} material={knuckleMat} position={[-KNUCKLE_X, 0, 0]} castShadow receiveShadow />
      <mesh geometry={knuckleR} material={knuckleMat} position={[KNUCKLE_X, 0, 0]} castShadow receiveShadow />
      <mesh geometry={ledPanel} material={ledPanelMaterials} position-x={KNUCKLE_X} castShadow receiveShadow raycast={NO_RAYCAST} />
      <mesh position-x={POWER_LED_X} geometry={geo.ledGlow} material={glowMat} raycast={NO_RAYCAST} />

      {/* ================= lid ================= */}
      <group ref={lidGroup} name="Console lid" userData={{ maxOpenAngle: MAX_OPEN }} onPointerDown={onLidDown}>
        <mesh name={LID_GRIP_PROXY} visible={false} position={grip.position}>
          <boxGeometry args={grip.size} />
        </mesh>
        <mesh {...staticTransform} geometry={geo.lid} material={lidMaterials} position={[0, 0, LID_CENTRE]} castShadow receiveShadow />
        {/* the lid's rounded rear edge is the central hinge barrel */}
        <mesh {...staticTransform} geometry={geo.barrel} material={barrelMaterials} castShadow receiveShadow />
        <mesh {...staticTransform} geometry={geo.hingeBlend} material={hingeMaterials} castShadow receiveShadow />
        {/* The microphone pocket is molded into the hinge blend. */}
        <mesh geometry={geo.micLabel} raycast={NO_RAYCAST}>
          <meshStandardMaterial color={micColor} roughness={0.49} alphaMap={micRelief}
            bumpMap={micRelief} bumpScale={0.003} transparent depthWrite={false} />
        </mesh>
        {/* inner face (faces -Y when closed): flip so +Y points out of the face, +Z toward the hinge */}
        <group position={[0, -R, SCREEN_Z]} rotation={[Math.PI, 0, 0]}>
          <group position={[LITE_LCD_SEAT.x, lidFace(LITE_LCD_SEAT.x, TOP_BEZEL_Z), TOP_BEZEL_Z]} rotation-y={LITE_LCD_SEAT.yaw}>
            <mesh {...staticTransform} geometry={geo.topBezel} material={lidBezelMat} raycast={NO_RAYCAST} receiveShadow />
            <group position-y={TOP_SCREEN_Y}>
              <ScreenAssembly texture={p.topTexture} meshRef={topLcd} backlight={p.backlight} frame={frameMat} glass={glassMat} border={TOP_BORDER} frameRadius={TOP_FRAME_RADIUS} apertureRadius={TOP_APERTURE_RADIUS} />
            </group>
          </group>
          {LID_PADS.map(({ x, z, edge }, i) => (
            <mesh key={`${x},${z}`} geometry={geo.lidPads[i]} material={lidPadMat} position={[x, lidFace(x, z) - (edge ? 0.016 : 0.007), z]} raycast={NO_RAYCAST} receiveShadow />
          ))}
        </group>
        {/* hinge pin caps visible in the barrel ends */}
        {[-1, 1].map((s) => (
          <mesh key={s} position={[s * (BARREL_LENGTH / 2 + 0.002), 0, 0]} rotation={[0, (s * Math.PI) / 2, 0]} material={metalMat} raycast={NO_RAYCAST}>
            <circleGeometry args={[0.16, 18]} />
          </mesh>
        ))}
      </group>
    </group>
  );
}

/** The socket shades the skirt, fading out as the cap edge rolls toward the light. */
function shadeCapSkirt(cap: THREE.BufferGeometry) {
  const normals = cap.attributes.normal;
  const shades = new Float32Array(normals.count * 3);
  for (let i = 0; i < normals.count; i++) {
    const skirt = 0.43 - 0.29 * normals.getZ(i) - 0.05 * normals.getX(i);
    const shade = THREE.MathUtils.lerp(skirt, 1, THREE.MathUtils.smoothstep(normals.getY(i), 0.22, 0.97));
    shades.fill(shade, i * 3, i * 3 + 3);
  }
  cap.setAttribute("color", new THREE.BufferAttribute(shades, 3));
  return cap;
}

/** Beneath the fixed right cap, two lands locate the lens carrier on either
 * side of the light guides. Their locating sockets face the cap. */
function indicatorSeats(): FaceRecess[] {
  const locator = (x: number, z: number, radius: number) => controlPocket(x, z,
    inset => circleOutline(radius - inset), [[0, 0], [0.008, 0.007], [0.014, 0.095, 1]]);
  // The inner locating socket is open on one side. The outboard boss has a
  // rounded end and a closed bore. Both sit beneath the removable lens cover.
  const innerLand = controlPocket(5.495, 0, inset => {
    const halfWidth = 0.150 - inset;
    const halfDepth = 0.297 - 1.85 * inset;
    const r = 0.032 - inset;
    const notch = 0.076 + inset;
    const pinX = 5.416 - 5.495;
    const shape = new THREE.Shape();
    shape.moveTo(-halfWidth, -notch);
    shape.lineTo(-halfWidth, -halfDepth + r);
    shape.absarc(-halfWidth + r, -halfDepth + r, r, Math.PI, 1.5 * Math.PI, false);
    shape.absarc(halfWidth - r, -halfDepth + r, r, -Math.PI / 2, 0, false);
    shape.absarc(halfWidth - r, halfDepth - r, r, 0, Math.PI / 2, false);
    shape.absarc(-halfWidth + r, halfDepth - r, r, Math.PI / 2, Math.PI, false);
    shape.lineTo(-halfWidth, notch);
    shape.absarc(pinX, 0, notch, Math.PI / 2, -Math.PI / 2, true);
    return shape.getPoints(10);
  }, [[0, 0], [0.006, -0.018], [0.019, -0.113], [0.025, -0.134]], BASE_CENTRE, 0);
  const outerLand = controlPocket(6.010, 0, inset => {
    const depth = 0.286 - inset;
    const points = [new THREE.Vector2(inset, -depth)];
    for (let i = 0; i <= 32; i++) {
      const a = Math.PI * (i / 32 - 0.5);
      points.push(new THREE.Vector2(0.034 + (0.386 - inset) * Math.cos(a), depth * Math.sin(a)));
    }
    points.push(new THREE.Vector2(inset, depth));
    return points;
  }, [[0, 0], [0.006, -0.016], [0.014, -0.118], [0.020, -0.136]], BASE_CENTRE, 0);
  outerLand.recesses = [locator(6.207, 0.004, 0.092)];

  // The mouths flare into the thin bridge between the light guides.
  const guideBores = [[5.718, 0.142], [5.927, 0.160]].map(([x, width]) => ({
    ...controlPocket(x, 0, inset => roundedOutline(width - 2 * inset, 0.596 - 2 * inset, 0.055 - inset),
      [[0, 0], [0.007, 0.020], [0.024, 0.047, 1], [0.039, 0.086, 1]]),
    openFloor: true,
  }));
  const pinBore = controlPocket(5.440, -0.026, inset => circleOutline(0.037 - inset),
    [[0, 0], [0.004, 0.006], [0.005, 0.085, 1]]);
  pinBore.openFloor = true;
  const locatingSeats = [[-0.20, 0.093], [0.20, 0.105]].map(([z, radius]) =>
    controlPocket(5.12, z, inset => circleOutline(radius - inset),
      [[0, 0], [0.015, 0.008], [0.044, 0.039, 1], [0.083, 0.059, 1]]));
  return [innerLand, pinBore, outerLand, ...guideBores, ...locatingSeats];
}

/** Raised surround with a shallow bevel into the glass and a straight inner wall. */
function touchBezelGeometry() {
  const thickness = TOUCH_BEZEL_THICKNESS;
  const lip = controlPocket(0, TOUCH_LCD_OFFSET, (inset) => {
    const border = TOUCH_BORDER + 0.021 - inset;
    return roundedOutline(TOUCH_WIDTH + 2 * border, TOUCH_HEIGHT + 2 * border, TOUCH_FRAME_RADIUS + 0.021 - inset);
  }, [[0, 0], [0.007, 0.004], [0.022, 0.021], [0.026, 0.030], [0.026, 0.073]], 0, 0);
  const surround = profiledSlab({
    w: TOUCH_BEZEL_W, d: TOUCH_BEZEL_D, t: thickness,
    rRear: TOUCH_BEZEL_RADIUS, rFront: TOUCH_BEZEL_RADIUS,
    bevelBottom: 0, bevelTop: 0.020, topRoll: [0.021, 0.021],
    topRecesses: [lip],
  });
  return levelTopNormals(surround, thickness / 2).translate(0, TOUCH_BEZEL_TOP - thickness / 2, 0);
}

/** Fitted lid insert with separate outer and LCD edge breaks. */
function topBezelGeometry() {
  const thickness = 0.075;
  const opening = controlPocket(0, 0, (inset) => {
    const shoulder = 0.012 - inset;
    return roundedOutline(SCREEN_W + 2 * (TOP_BORDER + shoulder), SCREEN_H + 2 * (TOP_BORDER + shoulder), TOP_FRAME_RADIUS + shoulder);
  }, [[0, 0], [0.008, 0.008], [0.02, 0.025], [0.02, 0.057]], 0, 0);
  const geometry = profiledSlab({
    w: LITE_LCD_SEAT.width, d: LITE_LCD_SEAT.depth, t: thickness,
    rRear: LITE_LCD_SEAT.radius, rFront: LITE_LCD_SEAT.radius, bevelBottom: 0, bevelTop: 0.012,
    topRoll: [0.023, 0.023],
    topRecesses: [opening],
  });
  return levelTopNormals(geometry, thickness / 2).translate(0, TOP_BEZEL_TOP - thickness / 2, 0);
}

function touchBezelPocket(): FaceRecess {
  const clearance = 0.008;
  const origin = new THREE.Vector2();
  return controlPocket(LITE_TOUCH_SEAT.x, TOUCH_BEZEL_Z, (inset) => {
    const gap = clearance - inset;
    return roundedOutline(TOUCH_BEZEL_W + 2 * gap, TOUCH_BEZEL_D + 2 * gap, TOUCH_BEZEL_RADIUS + gap)
      .map(point => point.rotateAround(origin, -LITE_TOUCH_SEAT.yaw));
  }, [[0, 0], [0.003, 0.007], [0.006, 0.024], [0.007, TOUCH_BEZEL_THICKNESS - TOUCH_BEZEL_TOP + 0.004, 2]], BASE_CENTRE, 2);
}

function roundedOutline(width: number, depth: number, radius: number) {
  const outline = roundedRectShape(width, depth, radius).getPoints(10);
  outline.pop(); // The last arc returns to the start.
  return outline;
}

/** Eased entry into a snug pocket with a darker floor beneath the cap. */
function controlPocket(
  x: number, z: number, outline: (inset: number) => THREE.Vector2[],
  profile: [inset: number, drop: number, materialIndex?: number][] = [[0, 0], [0.009, 0.005], [0.014, 0.017], [0.014, 0.078]],
  centreZ = BASE_CENTRE,
  floorMaterial = 1,
): FaceRecess {
  return {
    rings: profile.map(([inset, drop, materialIndex]) => ({
      outline: outline(inset).map((point) => point.add(new THREE.Vector2(x, z - centreZ))),
      drop, materialIndex,
    })),
    floorMaterial,
  };
}

/** Keep the outer joint straight while allowing the liner to clear the pivot. */
function liteLidGeometry(preview: boolean) {
  const screenSeat = lidSeat(LITE_LCD_SEAT.x, TOP_BEZEL_Z, LITE_LCD_SEAT.width, LITE_LCD_SEAT.depth,
    LITE_LCD_SEAT.radius, 0.024, 0.092, 4, LITE_LCD_SEAT.yaw);
  const padSeats = LID_PADS.filter(pad => !pad.edge).map(({ x, z, w, d, radius }) => (
    lidSeat(x, z, w, d, radius, 0.003, 0.019, 6)
  ));
  const speakerBores = SPEAKER_HOLES.map(({ x, z }) => controlPocket(
    x, z, (inset) => circleOutline(SPEAKER_RADIUS + 0.005 - inset, preview ? 9 : 36),
    preview ? [[0.012, 0]] : [[0, 0], [0.005, 0.002, 4], [0.010, 0.005, 1], [0.014, 0.011, 5], [0.015, 0.020, 5], [0.015, 0.060, 5]], SCREEN_Z - LID_CENTRE, 2,
  ));
  // Build with the liner facing +Y, so its openings use the same orientation as the LCD.
  const geometry = profiledSlab({
    w: LITE_LINER_WIDTH, d: LID_DEPTH, t: TL, preview, rRear: LITE_LINER_CORNER, rFront: 0.135,
    // The slab is turned over: its local rear roll forms the broad front lip.
    bevelBottom: LID_OUTER_BEVEL, bottomRoll: [W * 0.02, W * 0.03, 0.012],
    bevelTop: LID_INNER_BEVEL, topRoll: [LID_RIM_WIDTH, LID_RIM_WIDTH, LID_HINGE_ROLL], ellipticalRollCorners: true,
    topRollMaterialIndex: 3, topFaceMaterialIndex: 4,
    straightSegments: 48, sidewallSegments: 44,
    depthProfile: {
      sections: [6.845, 6.825, 6.79, 6.74, 6.68, 6.60, 6.52, 4.8, 3.5, 2, 0.62,
        ...[-1, 1].flatMap(side => [-EDGE_PAD_RADIUS, -0.015, 0, 0.004, 0.012, 0.020]
          .map(end => EDGE_PAD_Z + side * (EDGE_PAD_LENGTH / 2 + end)))]
        .map(z => LID_CENTRE - z).sort((a, b) => a - b),
      crossSections: [-1, 1].flatMap(side => [1.8, 2.7, 3.44, 4.4, 5, 5.8, 6.10, 6.22, 6.30, 6.37, 6.44, 6.48, 6.51, 6.53]
        .map(x => side * x)).sort((a, b) => a - b),
      height: y => y, preserveNormals: true, planarPocketNormals: true,
    },
    topRecesses: [screenSeat, ...padSeats, ...speakerBores],
  });
  if (preview) geometry.userData.previewLockMaterial = 2;
  levelTopNormals(geometry, R).rotateX(Math.PI).translate(0, 0, LID_CENTRE);
  const { position, normal } = geometry.attributes;
  const rimColors = new Float32Array(position.count * 3);
  const point = new THREE.Vector3(), shaped = new THREE.Vector3();
  const n = new THREE.Vector3(), u = new THREE.Vector3(), v = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    point.fromBufferAttribute(position, i);
    n.fromBufferAttribute(normal, i);
    const depth = THREE.MathUtils.clamp((point.y + R) / LID_INNER_BEVEL, 0, 1);
    // The liner and hinge are one finish across the center of the hinge edge.
    const perimeter = Math.max(
      THREE.MathUtils.smoothstep(point.z, HINGE_LINER_JOIN, HINGE_LINER_JOIN + 0.025),
      THREE.MathUtils.smoothstep(Math.abs(point.x), BARREL_LENGTH / 2 - BARREL_END_ROUND, BARREL_LENGTH / 2),
    );
    rimColors.fill(1 - perimeter * (0.25 + 0.25 * depth), 3 * i, 3 * i + 3);

    // Transport both tangents through the bend. Recomputing vertex normals
    // after the section cuts would put facets in the continuous outer roll.
    if (Math.abs(n.y) > 0.9) u.set(1, 0, 0);
    else u.set(0, 1, 0);
    u.cross(n).normalize();
    v.crossVectors(n, u);
    shapeLiteLid(shaped.copy(point));
    shapeLiteLid(u.multiplyScalar(0.0001).add(point)).sub(shaped);
    shapeLiteLid(v.multiplyScalar(0.0001).add(point)).sub(shaped);
    u.cross(v);
    if (u.lengthSq() > 1e-22) n.copy(u).normalize();
    normal.setXYZ(i, n.x, n.y, n.z);
    position.setXYZ(i, shaped.x, shaped.y, shaped.z - LID_CENTRE);
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(rimColors, 3));
  return geometry;
}

/** Form the two sides of the cover in closed lid coordinates. */
function shapeLiteLid(p: THREE.Vector3) {
  const { x, y, z } = p;
  const side = Math.abs(x);
  const rear = 1 - THREE.MathUtils.smoothstep(z, LID_INNER_REAR, LID_INNER_REAR + 0.24);
  const end = THREE.MathUtils.smoothstep(side, BARREL_LENGTH / 2 - 0.27, BARREL_LENGTH / 2 - 0.035);
  const pivotClearance = 1 - THREE.MathUtils.smoothstep(Math.abs(y), 0, 0.22);
  const outerEdge = THREE.MathUtils.lerp(LID_OUTER_REAR, KNUCKLE_RADIUS + 0.015, pivotClearance);
  const innerBlend = THREE.MathUtils.smoothstep(y, -R + LID_INNER_BEVEL, -0.27);
  const centerEdge = THREE.MathUtils.lerp(LID_INNER_REAR, outerEdge, innerBlend);
  const skirtEdge = KNUCKLE_RADIUS + 0.009 - CAP_CLEARANCE * THREE.MathUtils.smoothstep(y, -0.24, 0);
  const capEdge = THREE.MathUtils.lerp(skirtEdge, KNUCKLE_RADIUS + 0.006, THREE.MathUtils.smoothstep(y, 0, 0.20));
  const rearEdge = THREE.MathUtils.lerp(centerEdge, capEdge, end);
  // Tuck the liner behind the insert between the two fixed bearings.
  const insertEnd = BARREL_LENGTH / 2 - BARREL_END_ROUND;
  const underInsert = 1 - THREE.MathUtils.smoothstep(side, insertEnd - 0.035, insertEnd);
  const atLiner = 1 - THREE.MathUtils.smoothstep(y, -R + LID_INNER_BEVEL, -R + 0.12);
  p.z += rear * (rearEdge - LID_INNER_REAR) + Math.max(0, HINGE_LINER_JOIN - z) * underInsert * atLiner;

  // The long bumpers clip into open-sided notches in the liner. The outer
  // cover continues behind them. Sample the face at the trimmed contour.
  const padEnd = Math.abs(z - EDGE_PAD_Z) - EDGE_PAD_LENGTH / 2;
  const notchDepth = EDGE_PAD_WIDTH + 0.006 - 0.032 * THREE.MathUtils.smoothstep(padEnd, -EDGE_PAD_RADIUS, 0);
  const notch = notchDepth * (1 - THREE.MathUtils.smoothstep(padEnd, 0.004, 0.020))
    * (1 - THREE.MathUtils.smoothstep(y + R, 0.020, 0.045));
  const linerX = x - Math.sign(x) * notch * THREE.MathUtils.smoothstep(side, 6.16, LITE_LINER_WIDTH / 2);
  // The outer cover projects past the liner, with a short return at their joint.
  const rim = 1 - THREE.MathUtils.smoothstep(liteLinerInset(x, z), 0.012, 0.032);
  const cover = THREE.MathUtils.smoothstep(y + R, 0.017, 0.046)
    * THREE.MathUtils.lerp(rim, 1, THREE.MathUtils.smoothstep(y, -0.37, -0.26));
  const overhang = 0.018;
  p.x = linerX + Math.sign(x) * overhang * THREE.MathUtils.smoothstep(side, 5.95, 6.19) * cover;
  p.z += 0.009 * THREE.MathUtils.smoothstep(z, 6.25, 6.48) * cover;
  const lipDepth = R + liteOuterTopHeight(x, z) - y;
  if (lipDepth > 0 && lipDepth < LID_OUTER_BEVEL) {
    p.y -= 0.55 * lipDepth * (1 - lipDepth / LID_OUTER_BEVEL);
  }
  const liner = 1 - THREE.MathUtils.smoothstep(y, -0.34, 0.07);
  p.y -= liteInnerTopHeight(linerX, p.z) * liner;
  return p;
}

function lidSeat(x: number, z: number, width: number, depth: number, radius: number, gap: number, drop: number, material = 1, yaw = 0) {
  const origin = new THREE.Vector2();
  return controlPocket(x, z, (inset) => {
    const clearance = gap - inset;
    const contour = roundedOutline(width + 2 * clearance, depth + 2 * clearance, radius + clearance);
    return yaw ? contour.map(point => point.rotateAround(origin, -yaw)) : contour;
  }, [[0, 0], [gap * 0.45, gap * 0.20, 4], [gap * 0.92, gap * 0.65, material],
    [gap * 0.92, drop, material]], SCREEN_Z - LID_CENTRE, material);
}

function circleOutline(radius: number, segments = 36) {
  return Array.from({ length: segments }, (_, i) => {
    const angle = i * Math.PI / (segments / 2);
    return new THREE.Vector2(radius * Math.cos(angle), radius * Math.sin(angle));
  });
}

/** Keep pocket-wall normals from shading the long triangles across the flat face. */
function levelTopNormals(geometry: THREE.BufferGeometry, top: number) {
  const { position, normal } = geometry.attributes;
  for (let i = 0; i < position.count; i++) {
    if (Math.abs(position.getY(i) - top) < 1e-5) normal.setXYZ(i, 0, 1, 0);
  }
  return geometry;
}

/** Wrap a flat decal over the exposed barrel while keeping its plan-view proportions. */
function hingeDecal(flat: THREE.BufferGeometry, radius: number, centreZ: number) {
  const curved = new TessellateModifier(0.035, 8).modify(flat);
  flat.dispose();
  const p = curved.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const z = centreZ - p.getY(i);
    p.setXYZ(i, p.getX(i), Math.sqrt(radius ** 2 - z ** 2), z);
  }
  curved.computeVertexNormals();
  return curved;
}

/** Replace the straight section over the windows with a wrapped, pocketed surface. */
function hingeIndicatorPanel(knuckle: THREE.LatheGeometry, knuckleX: number) {
  const { points, segments } = knuckle.parameters;
  const span = points.findIndex(({ x }) => x === KNUCKLE_RADIUS);
  const endSpan = points.length - 1 - span;
  const width = points[endSpan].y - points[span].y;
  const centreX = points[span].y + width / 2;
  const arcStep = 2 * Math.PI / segments;
  const first = Math.round(segments * 0.58);
  const last = Math.round(segments * 0.95);
  const centreAngle = (first + last) / 2 * arcStep - 3 * Math.PI / 2;
  const arcLength = (last - first) * arcStep * KNUCKLE_RADIUS;
  removeBarrelSection(knuckle, span, first, last, endSpan - 1);

  const thickness = 0.065;
  const windows = [CHARGE_LED_X, POWER_LED_X].map((x, i) => controlPocket(0, 0, (inset) => {
    const width = 0.103;
    const clearance = 0.006 - inset;
    const outline = roundedOutline(width + 2 * clearance, LED_LENGTH + 2 * clearance, 0.048 + clearance);
    return outline.flatMap((point, j) => {
      const next = outline[(j + 1) % outline.length];
      // Sample the long sides before bending them around the barrel.
      const steps = Math.abs(next.y - point.y) > LED_LENGTH / 2 ? 10 : 1;
      return Array.from({ length: steps }, (_, step) => {
        const sample = point.clone().lerp(next, step / steps);
        const angle = Math.asin((LED_VIEW_Z + sample.y) / KNUCKLE_RADIUS);
        return sample.set(sample.x + x - knuckleX - centreX, KNUCKLE_RADIUS * (angle - centreAngle));
      });
    });
  }, [[0, 0], [0.006, 0.002], [0.012, LED_RECESS, 1]], 0, 2 + i));
  const panel = profiledSlab({
    w: width, d: arcLength, t: thickness, rRear: 0, rFront: 0, bevelBottom: 0, bevelTop: 0,
    topRecesses: windows,
    // Split at the original lathe facets so the patch joins their edges cleanly.
    depthProfile: {
      sections: Array.from({ length: last - first - 1 }, (_, i) => (i + 1) * arcStep * KNUCKLE_RADIUS - arcLength / 2),
      height: (y) => y,
    },
  });
  const { position, normal } = levelTopNormals(panel, thickness / 2).attributes;
  for (let i = 0; i < position.count; i++) {
    const angle = centreAngle + position.getZ(i) / KNUCKLE_RADIUS;
    const sector = (angle + 3 * Math.PI / 2) / arcStep;
    const start = Math.floor(sector) * arcStep - 3 * Math.PI / 2;
    const fraction = sector - Math.floor(sector);
    const radius = KNUCKLE_RADIUS + position.getY(i) - thickness / 2;
    const cos = THREE.MathUtils.lerp(Math.cos(start), Math.cos(start + arcStep), fraction);
    const sin = THREE.MathUtils.lerp(Math.sin(start), Math.sin(start + arcStep), fraction);
    position.setXYZ(i, position.getX(i) + centreX, radius * cos, radius * sin);
    const ny = normal.getY(i);
    const nz = normal.getZ(i);
    normal.setXYZ(i, normal.getX(i), ny * Math.cos(angle) - nz * Math.sin(angle), ny * Math.sin(angle) + nz * Math.cos(angle));
  }
  return panel;
}

function removeBarrelSection(barrel: THREE.LatheGeometry, span: number, first: number, last: number, lastSpan = span) {
  const spans = barrel.parameters.points.length - 1;
  const indices = barrel.getIndex()!;
  const retained: number[] = [];
  for (let i = 0; i < indices.count; i += 6) {
    const quad = i / 6;
    const segment = Math.floor(quad / spans);
    const axialSpan = quad % spans;
    if (segment >= first && segment < last && axialSpan >= span && axialSpan <= lastSpan) continue;
    for (let j = 0; j < 6; j++) retained.push(indices.getX(i + j));
  }
  barrel.setIndex(retained);
}

/** Continue the underside of the fixed cap down to its mount on the base. */
function knuckleGeometry(centreX: number, length: number, roundLeft: number, roundRight: number) {
  const start = -length / 2 + roundLeft;
  const span = length - roundLeft - roundRight;
  const rings = Array.from({ length: 11 }, (_, i) => new THREE.Vector2(KNUCKLE_RADIUS, start + span * (i + 1) / 12));
  const geometry = barrelGeometry(KNUCKLE_RADIUS, length, roundLeft, roundRight, rings, 160, 32);
  const { position, normal } = geometry.attributes;
  // Sweep the equator's plan outline down to the base. Each rounded end
  // continues vertically below its widest point, with a small fillet at its foot.
  const footRadius = 0.008;
  const wallEnd = Math.PI / 3;
  const filletEnd = 7 * Math.PI / 16;
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i);
    if (y >= -1e-7) continue;
    const x = position.getX(i);
    const z = position.getZ(i);
    const radius = Math.hypot(y, z);
    const angle = Math.atan2(-y, Math.abs(z));
    const side = Math.sign(z);
    const nx = normal.getX(i);
    const nz = side * Math.hypot(normal.getY(i), normal.getZ(i));
    const fillet = THREE.MathUtils.clamp((angle - wallEnd) / (filletEnd - wallEnd), 0, 1) * Math.PI / 2;
    const inset = footRadius * (1 - Math.cos(fillet));
    // Cover the joint down to the lowered wing under either fixed bearing.
    const footY = BASE_TOP + liteInnerBottomHeight(centreX + x, side * radius);
    const wallY = (footY + footRadius) * Math.min(angle / wallEnd, 1);
    const sole = THREE.MathUtils.clamp((Math.PI / 2 - angle) / (Math.PI / 2 - filletEnd), 0, 1);
    const mountY = wallY - footRadius * Math.sin(fillet);
    const mountZ = (side * radius - nz * inset) * sole;
    const mountX = x - nx * inset;
    const worldX = centreX + mountX;
    const scale = side > 0 ? knuckleSkirtScale(worldX, mountY) : 1;
    const dx = side > 0 ? (knuckleSkirtScale(worldX + 0.001, mountY) - scale) / 0.001 : 0;
    const dy = side > 0 ? (knuckleSkirtScale(worldX, mountY + 0.001) - scale) / 0.001 : 0;
    const normalZ = nz * Math.cos(fillet) / scale;
    position.setXYZ(i, mountX, mountY, mountZ * scale);
    normal.setXYZ(i, nx * Math.cos(fillet) - normalZ * mountZ * dx,
      -Math.sin(fillet) - normalZ * mountZ * dy, normalZ);
  }
  return finishHingeCover(geometry, true);
}

// Turn the forward skirt under the cylindrical cap, then flare back onto the
// deck over the indicator carrier. The outer end lines up with the case wall.
function knuckleSkirtScale(x: number, y: number) {
  const land = THREE.MathUtils.smoothstep(y, -0.71, -0.45);
  const end = 1 - THREE.MathUtils.smoothstep(Math.abs(x), 5.99, 6.21)
    * THREE.MathUtils.smoothstep(-y, 0.20, 0.46);
  return 1 - 0.47 * (Math.hypot(y, 0.14) - 0.14) / KNUCKLE_RADIUS * land * end;
}

/** Sweep the outer crest rearward within the bearing envelope. The fixed caps
 * also turn under just before the lid, exposing the clearance over their mounts. */
function finishHingeCover<G extends THREE.BufferGeometry>(geometry: G, cap: boolean): G {
  const { position, normal } = geometry.attributes;
  const n = new THREE.Vector3();
  const radius = cap ? KNUCKLE_RADIUS : BARREL_RADIUS;
  const rearStart = 0.32;
  const rearScale = (R - radius) / (radius - rearStart);
  const lipRun = KNUCKLE_RADIUS - 0.32;
  for (let i = 0; i < position.count; i++) {
    let height = position.getY(i);
    const z = position.getZ(i);
    n.fromBufferAttribute(normal, i);
    if (cap && height > 0 && z > 0) {
      // Turn the forward quadrant more tightly into the joint. Each axial
      // ring retains its own crest height, including the rounded end.
      const r2 = height * height + z * z;
      const roundness = 0.24;
      const d2 = height * height + roundness * z * z;
      const scale = Math.sqrt(r2 / d2);
      const dy = scale * (1 + height * height * (1 / r2 - 1 / d2));
      const dz = scale * height * z * (1 / r2 - roundness / d2);
      n.y /= dy;
      n.z -= dz * n.y;
      height *= scale;
      position.setY(i, height);
    }
    const y = Math.max(0, height);
    const crest = 0.055 * (y / R) ** 2;
    const rearWeight = 1 - z / R;
    const rear = Math.max(0, -z - rearStart) * rearScale;
    const t = cap ? THREE.MathUtils.clamp((z - 0.32) / lipRun, 0, 1) : 0;
    const lip = CAP_CLEARANCE * t * t * (3 - 2 * t);
    const h = THREE.MathUtils.clamp(1 + height / 0.24, 0, 1);
    const mountBlend = h * h * (3 - 2 * h);
    const clearance = lip * mountBlend;
    const sweptZ = z - crest * rearWeight - rear - clearance;
    // The rotating cover has a shallower rear arc than the fixed end bearings.
    const rearArc = cap ? 0 : Math.max(0, -sweptZ - rearStart);
    position.setZ(i, sweptZ + 1.3 * rearArc ** 2);
    // Transform the smooth lathe and pocket normals with the same surface slopes.
    n.z /= 1 + crest / R + (z < -rearStart ? rearScale : 0) - CAP_CLEARANCE * mountBlend * 6 * t * (1 - t) / lipRun;
    n.y += n.z * (0.11 * y * rearWeight / (R * R) + lip * 6 * h * (1 - h) / 0.24);
    n.z /= 1 - 2.6 * rearArc;
    n.normalize();
    normal.setXYZ(i, n.x, n.y, n.z);
  }
  return geometry;
}

/** Mold the collar grooves and the shallow leading edge of the central cover. */
function liteBarrelGeometry(preview: boolean) {
  const collarEdge = BARREL_LENGTH / 2 - W * 0.027;
  const groove = [
    [-0.022, 0], [-0.013, 0.004], [-0.005, 0.014],
    [0.005, 0.014], [0.013, 0.004], [0.022, 0],
  ];
  const profile = [-collarEdge, collarEdge].flatMap((x) =>
    groove.map(([offset, depth]) => new THREE.Vector2(BARREL_RADIUS - depth, x + offset)),
  );
  const barrel = barrelGeometry(BARREL_RADIUS, BARREL_LENGTH, BARREL_END_ROUND, BARREL_END_ROUND, profile, preview ? 64 : 160);
  const { position, normal } = barrel.attributes;
  const n = new THREE.Vector3();
  const radial = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    let y = position.getY(i);
    let z = position.getZ(i);
    let radius = Math.hypot(y, z);
    radial.set(0, y / radius, z / radius);
    // The cover joint fades out across the liner side of the barrel.
    const atGroove = Math.abs(Math.abs(x) - collarEdge) <= 0.0221;
    if (atGroove) {
      const inner = 1 - THREE.MathUtils.smoothstep(radial.y, 0.05, 0.40);
      const lip = 0.45 * THREE.MathUtils.smoothstep(radial.z, 0.68, 0.93);
      const fade = Math.max(inner, lip);
      radius = THREE.MathUtils.lerp(radius, BARREL_RADIUS, fade);
      y = radius * radial.y;
      z = radius * radial.z;
      position.setXYZ(i, x, y, z);
      n.fromBufferAttribute(normal, i).lerp(radial, fade).normalize();
      normal.setXYZ(i, n.x, n.y, n.z);
    }
    // The central cover fairs into the closed lid above the circular bearing.
    // Its leading wall drops behind the lid while the two end bosses stay round.
    if (y < 0) {
      const rise = THREE.MathUtils.smoothstep(-y, 0, 0.20);
      const t = THREE.MathUtils.clamp(-y / 0.20, 0, 1);
      position.setY(i, y - BARREL_INNER_RISE * rise);
      n.fromBufferAttribute(normal, i);
      n.y /= 1 + BARREL_INNER_RISE * 6 * t * (1 - t) / 0.20;
      n.normalize();
      normal.setXYZ(i, n.x, n.y, n.z);
    }
    if (y <= 0 || z <= 0) continue;
    const returnHeight = 0.10;
    const above = Math.min(y / returnHeight, 1);
    // Carry the crest almost level to the joint before turning down into it.
    const coverLift = 0.975;
    const join = Math.min(z / LID_OUTER_REAR, 1);
    const matchHeight = R - BARREL_RADIUS;
    const rise = coverLift * (radius - y) + matchHeight * join * join * (3 - 2 * join);
    const blendY = above * above * (3 - 2 * above);
    // Carry the same section through both collars, retaining their radial grooves.
    position.setY(i, y + rise * blendY);
    const dy = rise * 6 * above * (1 - above) / returnHeight + coverLift * (radial.y - 1) * blendY;
    const dz = (coverLift * radial.z + matchHeight * 6 * join * (1 - join) / LID_OUTER_REAR) * blendY;
    n.fromBufferAttribute(normal, i);
    n.y /= 1 + dy;
    n.z -= dz * n.y;
    n.normalize();
    normal.setXYZ(i, n.x, n.y, n.z);
  }
  return finishHingeCover(barrel, false);
}

/** Inner hinge surface in lid coordinates, tangent to the barrel at z = 0. */
function innerHingeY(x: number, z: number) {
  const circle = Math.sqrt(Math.max(0, BARREL_RADIUS ** 2 - z ** 2));
  const crest = circle + BARREL_INNER_RISE * THREE.MathUtils.smoothstep(circle, 0, 0.20);
  if (z <= 0) return -crest;
  // A small fillet at the tangent carries the cylinder into the recessed liner.
  const liner = R + liteInnerTopHeight(x, z);
  const blend = 0.11;
  const fillet = Math.max(0, blend - Math.abs(crest - liner));
  return -Math.max(crest, liner) - fillet * fillet / (4 * blend);
}

function hingeBlendGeometry(barrel: THREE.LatheGeometry, preview: boolean) {
  const { points, segments } = barrel.parameters;
  const span = points.findIndex(({ x }) => x === BARREL_RADIUS);
  const first = 0;
  const last = Math.round(segments * 0.325);
  const rear = BARREL_RADIUS * Math.cos(last * 2 * Math.PI / segments);
  const end = points.length - 1 - span;
  removeBarrelSection(barrel, span, first, last, end - 1);
  // The first half-turn faces the liner. Only that half has quads removed for the insert.
  const outerIndices = (segments / 2) * (points.length - 1) * 6;
  const innerIndices = barrel.getIndex()!.count - outerIndices;
  barrel.addGroup(0, innerIndices, 0);
  barrel.addGroup(innerIndices, outerIndices, 1);

  // Meet the flat liner exactly at its rolled edge, tangent to its face.
  const front = HINGE_LINER_JOIN;
  const centre = (rear + front) / 2;
  const thickness = 0.19;
  const length = front - rear;
  const mic = controlPocket(0, centre - MIC_LID_Z, (inset) => {
    const width = MIC_WIDTH - 2 * inset;
    return roundedOutline(width, MIC_LENGTH - 2 * inset, width / 2);
  }, [[0, 0], [0.009, 0.005], [0.016, 0.013, 1], [0.016, MIC_DEPTH, 1]], 0, 2);
  // Build with the microphone side up, then turn the blend into the lid frame.
  const geometry = profiledSlab({
    w: points[end].y - points[span].y, d: length, t: thickness, preview,
    rRear: 0, rFront: 0, bevelBottom: 0, bevelTop: 0,
    topRecesses: [mic],
    depthProfile: {
      crossSections: [-4.6, -3.44, -2.7, -1.8, 1.8, 2.7, 3.44, 4.6],
      sections: Array.from({ length: 59 }, (_, i) => length * ((i + 1) / 60 - 0.5)),
      height: (y, localZ, x) => {
        const z = centre - localZ;
        const surface = innerHingeY(x, z);
        return y - surface - thickness / 2;
      },
    },
  }).rotateX(Math.PI).translate(0, 0, centre);
  const { position, normal } = geometry.attributes;
  const tangentNormal = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    if (Math.abs(y - innerHingeY(x, z)) > 1e-5) continue;
    // At either butt joint the hidden end wall must not tilt the face normal.
    const dx = (innerHingeY(x + 0.0001, z) - innerHingeY(x - 0.0001, z)) / 0.0002;
    const dz = (innerHingeY(x, z + 0.0001) - innerHingeY(x, z - 0.0001)) / 0.0002;
    tangentNormal.set(dx, -1, dz).normalize();
    normal.setXYZ(i, tangentNormal.x, tangentNormal.y, tangentNormal.z);
  }
  return geometry;
}

function micDecal(geometry: THREE.BufferGeometry) {
  const p = geometry.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) + 0.55;
    const z = MIC_LID_Z + p.getY(i);
    p.setXYZ(i, x, innerHingeY(x, z) - 0.003, z);
  }
  geometry.computeVertexNormals();
  return geometry;
}
