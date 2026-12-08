import { CARD_THICKNESS, CARD_WIDTH } from "../cartridge/slot";
import { grabLid, lidGripBox, LID_GRIP_PROXY } from "../lidGrab";
import { useModelFrame } from "./modelActivity";
import { type ThreeEvent } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { barrelGeometry, batchMaterialGroups, buttonGeometry, conformToFace, luminance, mergeRigidGeometry, profiledSlab, recessedOpening, roundedRectShape, SHOULDER_IDS, shoulderCap, shoulderMount, shoulderSeat, surfaceNoise, type FaceHeight } from "../geometry";
import { staticTransform } from "../sceneMotion";
import type { CartridgeSlotGeometry, CartridgeSlots, ConsoleModelDefinition, ConsoleModelProps, StrapAttachment } from "../types";
import { FacePrint, Indicators } from "./details";
import { useModelMaterials } from "./modelMaterials";
import { geometryPart, persistentCache, useGeometryPart } from "./persistentMemo";
import { DS_DIMENSIONS, DSI_DIMENSIONS, DSI_XL_DIMENSIONS, shoulderProfiles, lowerShellThickness, type ClamshellDimensions } from "./dimensions";
import { DPad, FaceButton, NO_RAYCAST, ScreenAssembly, ScreenMesh, ShoulderButton, usePointerTracking, type Press } from "./parts";
import { FacePower, FrontVolumeSlider, SideVolumeButtons } from "./Switches";

// Keep the supports tucked under the rounded outboard ends of the DSi hinge.
const DSI_TIP_CLEARANCE = 0.15;
const FACE = [["X", 0, -1], ["Y", -1, 0], ["A", 1, 0], ["B", 0, 1]] as const;
type Face = (typeof FACE)[number][0];

export const DS_STRAP_ATTACHMENT: StrapAttachment = {
  position: [3.24, -DS_DIMENSIONS.lidThickness / 2 - DS_DIMENSIONS.baseThickness * 0.57, -DS_DIMENSIONS.hingeRadius + 0.016],
  outward: [0, 0, -1],
};
export const DSI_STRAP_ATTACHMENT: StrapAttachment = {
  position: [3.26, -DSI_DIMENSIONS.lidThickness / 2 - DSI_DIMENSIONS.baseThickness * 0.54, -DSI_DIMENSIONS.hingeRadius + 0.016],
  outward: [0, 0, -1],
};
export const DSI_XL_STRAP_ATTACHMENT: StrapAttachment = {
  position: [3.82, -DSI_XL_DIMENSIONS.lidThickness / 2 - DSI_XL_DIMENSIONS.baseThickness * 0.54, -DSI_XL_DIMENSIONS.hingeRadius + 0.016],
  outward: [0, 0, -1],
};

function rearCardSlot(dims: ClamshellDimensions, depth: number): CartridgeSlotGeometry {
  return {
    position: [0, -dims.lidThickness / 2 - dims.baseThickness / 2 + 0.09, -dims.hingeRadius - 0.034],
    inward: [0, 0, 1],
    labelNormal: [0, -1, 0],
    depth,
    release: "push",
  };
}

export const DS_CARTRIDGE_SLOTS: CartridgeSlots = {
  ds: rearCardSlot(DS_DIMENSIONS, 3.04),
  gba: {
    position: [0, -(DS_DIMENSIONS.lidThickness + DS_DIMENSIONS.baseThickness) / 2 + 0.14, DS_DIMENSIONS.depth - DS_DIMENSIONS.hingeRadius],
    inward: [0, 0, -1], labelNormal: [0, -1, 0], depth: 3.95,
  },
};
export const DSI_CARTRIDGE_SLOTS: CartridgeSlots = { ds: rearCardSlot(DSI_DIMENSIONS, 3.11) };
export const DSI_XL_CARTRIDGE_SLOTS: CartridgeSlots = { ds: rearCardSlot(DSI_XL_DIMENSIONS, 3.12) };

const definitions = {
  ds: { dims: DS_DIMENSIONS, strapAttachment: DS_STRAP_ATTACHMENT, cartridgeSlots: DS_CARTRIDGE_SLOTS },
  dsi: { dims: DSI_DIMENSIONS, strapAttachment: DSI_STRAP_ATTACHMENT, cartridgeSlots: DSI_CARTRIDGE_SLOTS },
  dsixl: { dims: DSI_XL_DIMENSIONS, strapAttachment: DSI_XL_STRAP_ATTACHMENT, cartridgeSlots: DSI_XL_CARTRIDGE_SLOTS },
};

type ModelParts = {
  ds: typeof import("./OriginalDS").parts;
  dsi: typeof import("./DSi").parts;
  dsixl: typeof import("./DSiXL").parts;
};

/** Share the assembly and controls while each model imports its own molding and lettering code. */
export function createHandheld<Model extends keyof ModelParts>(variant: Model, parts: ModelParts[Model]) {
  // The assembly reads each model's parts only in that model's branches.
  const {
    DSI_BASE_FRONT_RADIUS, DSI_BASE_REAR_RADIUS, DSI_CAMERA, DSI_CAMERA_ANGLE, DSI_FLAP_CENTER_Z,
    DSI_KNUCKLE_LENGTH, DSI_LCD_BORDER, DSI_LCD_VERTICAL_BORDER, DSI_LCD_Y, DSI_LCD_Z, DSI_LED, DSI_MIC_X,
    DSI_OUTER_COLLAR_X, DSI_PAN_HEIGHT, DSI_TOUCH_OFFSET, DSI_TOUCH_VERTICAL_BORDER, DS_CONTROLS,
    DS_HINGE_POCKET_WIDTH, DS_LID_BUMPERS, DS_LID_FRONT, DS_LID_REAR, DS_TOP_BEZEL_Y,
    DS_TOP_LCD_X, DS_TOP_LCD_Y, DS_TOP_LCD_Z, DS_TOP_VISIBLE_HEIGHT, DS_TOP_VISIBLE_WIDTH, DS_TOUCH_ACTIVE_AREA,
    DS_TOUCH_HEIGHT, DS_TOUCH_WIDTH, DS_TOUCH_Y, DsiHingeCamera, DsiIndicatorSymbols, DsiUnderside, DsiXLUnderside,
    OriginalDSUnderside, XL_BASE_FRONT_RADIUS, XL_CAMERA_ANGLE, XL_CAMERA_LENS, XL_DIGITIZER_MARGIN,
    XL_HINGE_SEAM_X, XL_INNER_REAR, XL_LCD_DROP, XL_LCD_Z, XL_LED, XL_PAN_HEIGHT, XL_PAN_REAR_INSET,
    XL_PAN_REAR_RADIUS, XL_POWER_RADIUS, XL_SMALL_RADIUS, XL_TOUCH_Y, dsActionCap, dsActionX, dsCapLettering,
    dsDeckGeometry, dsDpadCap, dsHingeCover, dsHingeKnuckleGeometry, dsHingeReturn, dsHingeSupport,
    dsInnerBottomHeight, dsInnerLidGeometry, dsInnerTopHeight, dsLidBezelGeometry, dsLidBumperGeometry,
    dsLidGlassGeometry, dsLidGrain, dsOuterLidGeometry, dsOuterTopHeight, dsPowerCap,
    dsSmallCap, dsTouchSurround, dsiActionPrint, dsiDeckGeometry, dsiEndKnuckle, dsiHingeFoot, dsiHingeLand,
    dsiHingePin, dsiIndicatorKnuckle, dsiInnerBarrel, dsiInnerBottomHeight, dsiInnerLidGeometry, dsiInnerTopHeight,
    dsiKnuckleSkirt, dsiLedFlange, dsiLedSurface, dsiLensFloor, dsiMicFloor, dsiMicStamp, dsiOuterCollar,
    dsiOuterLid, dsiOuterTopHeight, dsiPadGeometry, dsiPadPocket, dsiPadPrint, dsiPowerPrint, dsiRoundPocket,
    dsiSweepBarrelEnds, dsiTouchSeat, dsiXLInnerBottomHeight, dsiXLInnerTopHeight, dsiXLOuterTopHeight,
    xlAudioOpening, xlCameraFloor, xlCameraSeat, xlCoverGlass, xlDeckGeometry, xlEdgeInsert, xlHingeBarrel,
    xlHingeEnd, xlHingePin, xlHingeSaddle, xlInsidePlate, xlLowerWallProfile, xlMicStamp, xlOuterLid, xlPadCap,
    xlPadPocket, xlPanColor, xlPowerPocket, xlPowerPrint,
  } = parts as ModelParts["ds"] & ModelParts["dsi"] & ModelParts["dsixl"];

  // Molded end collars and coaxial knuckles share a pin.
  const dsHingeEnd = variant === "ds" ? DS_HINGE_POCKET_WIDTH / 2 - 0.012 : 0;
  const dsLeftCollar = -2.75;
  const dsRightKnuckle = 2.20;
  const dsRightCollar = 2.73;
  const DS_KNUCKLES: Array<[left: number, right: number, covered: boolean, radius: number]> = [
    [-dsHingeEnd, dsLeftCollar - 0.007, false, 0.533],
    [dsLeftCollar + 0.007, -0.007, true, 0.542],
    [0.007, dsRightKnuckle - 0.007, false, 0.551],
    [dsRightKnuckle + 0.007, dsRightCollar - 0.007, true, 0.528],
    [dsRightCollar + 0.007, dsHingeEnd, false, 0.534],
  ];
  // The lid land only underlaps the inboard portion of the long base knuckle.
  const dsLandLeft = -0.564 * dsHingeEnd;
  const dsLandRight = DS_KNUCKLES[1][1];
  const dsHingeLeft = DS_KNUCKLES[0][0];
  const dsHingeRight = DS_KNUCKLES[DS_KNUCKLES.length - 1][1];

  const shells = persistentCache("Handheld");

  function handheldLayout(dims: ClamshellDimensions, original: boolean, xl: boolean) {
    const { width, depth, baseThickness, lidThickness, hingeRadius: r, screenWidth, bottomScreenZ } = dims;
    const dsi = !original && !xl;
    const halfLid = lidThickness / 2;
    const front = depth - r;
    const baseTop = -halfLid;
    const sideY = baseTop - baseThickness * 0.5;
    // DSi family: the lid's slab stops in front of the hinge barrel, which stays visible (photos).
    const lidRear = original ? DS_LID_REAR : xl ? XL_INNER_REAR : r * 0.75;
    // The XL axle is slightly inboard of the rear tangent of the base.
    const axleZ = xl ? 0.040 : 0;
    const lidFront = original ? DS_LID_FRONT : front;
    const lidDepth = lidFront - lidRear;
    const lidCentre = (lidFront + lidRear) / 2;
    const baseCentre = depth / 2 - r;
    const lower = lowerShellThickness(baseThickness, original);
    const baseWallHeight = lower - (xl ? XL_PAN_HEIGHT : dsi ? DSI_PAN_HEIGHT : 0);
    const socketX = width * 0.38;
    const socketHeight = 0.435; // Above the XL base floor.
    const lip = original ? 0.250 : xl ? 0.42 : 0.34;
    const innerTop = original ? dsInnerTopHeight : xl ? dsiXLInnerTopHeight : dsiInnerTopHeight;
    const innerBottom = original ? dsInnerBottomHeight : xl ? dsiXLInnerBottomHeight : dsiInnerBottomHeight;
    const outerTop = original ? dsOuterTopHeight : xl ? dsiXLOuterTopHeight : dsiOuterTopHeight;
    // The lid's inside-facing feature group turns 180° about X at the screen centre.
    const lidScreenZ = original ? DS_TOP_LCD_Z : xl ? XL_LCD_Z : DSI_LCD_Z;
    const lidFace: FaceHeight = (x, z) => innerTop(x, lidScreenZ - z);
    const tipInset = dsi ? 0.008 : xl ? 0.025 : 0.08;
    const knobLength = original ? 1.85 : xl ? width / 2 - tipInset - XL_HINGE_SEAM_X : DSI_KNUCKLE_LENGTH - tipInset;
    const knobX = width / 2 - knobLength / 2 - tipInset;
    const dsiSupportX = knobX - DSI_TIP_CLEARANCE / 2;
    const dsiFootX = knobX - 0.05;
    const xlLedSpacing = 0.36;
    const xlFirstLedX = -width / 2 + 0.59;
    const barrelRadius = original ? r - 0.004 : r;
    const barrelFace: FaceHeight = (_x, z) => Math.sqrt(Math.max(0, barrelRadius ** 2 - z ** 2));
    const hingeJoint = original ? 0.055 : 0.014;
    const barrelLength = (knobX - knobLength / 2 - hingeJoint) * 2;
    const faceSide = original ? DS_CONTROLS.side : dsi ? 5.24 : width * 0.39 + 0.03;
    const dpadZ = original ? DS_CONTROLS.dpadZ : dsi ? 2.89 : 3.23;
    const actionZ = original ? DS_CONTROLS.actionZ : dsi ? 2.585 : 3.08;
    const faceSpacing = original ? DS_CONTROLS.actionSpacing : xl ? width * 0.047 : 0.75;
    const smallZ = original ? DS_CONTROLS.smallZ : dsi ? 5.277 : 6.42;
    const smallX = original ? faceSide : dsi ? 4.29 : width * 0.332;
    const smallSpacing = xl ? width * 0.053 - 0.02 : 0.76;
    const dpadSize = original ? DS_CONTROLS.dpadSize : xl ? width * 0.115 : 1.84;
    const dpadX = original ? DS_CONTROLS.dpadX : xl ? -width * 0.39 - 0.030 : -5.17;
    const powerZ = original ? DS_CONTROLS.powerZ : dsi ? smallZ + smallSpacing : 7.192;
    const powerX = original ? DS_CONTROLS.powerX : dsi ? -4.34 : -width * 0.334;
    const bottomSupportZ = original ? DS_CONTROLS.screenZ : bottomScreenZ + (xl ? 0.070 : -0.075);

    return {
      width, depth, baseThickness, lidThickness, r, screenWidth, dsi, original, xl, halfLid, front, baseTop, sideY,
      axleZ, lidDepth, lidCentre, baseCentre, lower, baseWallHeight, socketX, socketHeight, lip, innerBottom, outerTop,
      lidScreenZ, lidFace, knobLength, knobX, dsiSupportX, dsiFootX, xlLedSpacing, xlFirstLedX, barrelRadius,
      barrelFace, hingeJoint, barrelLength, faceSide, dpadZ, actionZ, faceSpacing, smallZ, smallX, smallSpacing,
      dpadSize, dpadX, powerZ, powerX, bottomSupportZ,
    };
  }

  function handheldBase(layout: ReturnType<typeof handheldLayout>) {
    const { width, depth, original, xl, dsi } = layout;
    return { w: width, d: depth, rRear: original ? 0.42 : dsi ? DSI_BASE_REAR_RADIUS : 0.36, rFront: original ? 0.68 : xl ? XL_BASE_FRONT_RADIUS : DSI_BASE_FRONT_RADIUS };
  }

  function buildHandheldDeck(layout: ReturnType<typeof handheldLayout>, preview: boolean) {
    const { original, xl, dsi, width, depth, baseCentre, baseThickness, lower, screenWidth, innerBottom,
      bottomSupportZ, faceSide, faceSpacing, actionZ, dpadSize, dpadX, dpadZ, smallX, smallZ, smallSpacing, powerX, powerZ } = layout;
    const base = handheldBase(layout);
    const baseShape = (height: FaceHeight) => (u: number, v: number) => height(u * width / 2, baseCentre + v * depth / 2);
    const faceRadius = original ? DS_CONTROLS.actionRadius : xl ? width * 0.0232 : 0.384;
    const parting = original ? 0.02 : xl ? 0.004 : 0.010;
    const buildFace: typeof profiledSlab = xl ? options => xlDeckGeometry(options, innerBottom, baseCentre, screenWidth, bottomSupportZ) : dsiDeckGeometry;
    const deckPockets = dsi ? [
      dsiPadPocket(dpadSize, dpadX, dpadZ - baseCentre),
      ...FACE.map(([, dx, dz]) => dsiRoundPocket(faceSide + dx * faceSpacing, actionZ + dz * faceSpacing - baseCentre, faceRadius)),
      ...[0, 1].map(i => dsiRoundPocket(smallX, smallZ + i * smallSpacing - baseCentre, 0.21, 0.021)),
      dsiRoundPocket(powerX, powerZ - baseCentre, 0.217),
    ] : xl ? [
      xlPadPocket(dpadSize, dpadX, dpadZ - baseCentre),
      ...FACE.map(([, dx, dz]) => dsiRoundPocket(faceSide + dx * faceSpacing, actionZ + dz * faceSpacing - baseCentre, faceRadius, 0.017)),
      ...[0, 1].map(i => dsiRoundPocket(smallX, smallZ + i * smallSpacing - baseCentre, XL_SMALL_RADIUS, 0.014)),
      xlPowerPocket(powerX, powerZ - baseCentre),
    ] : undefined;
    return batchMaterialGroups(original ? dsDeckGeometry(baseThickness - lower, preview) : buildFace({
      preview,
      ...base, t: baseThickness - lower, bevelBottom: parting, bevelTop: xl ? 0.085 : 0.044,
      wallDraft: xl ? [0.012, 0.065, 0.012] : undefined,
      topRoll: xl ? [0.086, 0.060, 0.090] : [0.052, 0.046, 0.052],
      ellipticalRollCorners: dsi || xl,
      bottomRoll: xl ? [parting, XL_PAN_REAR_INSET, parting] : undefined,
      topRollMaterialIndex: xl ? 1 : undefined,
      topRecesses: deckPockets,
      sidewallSegments: 6, top: baseShape(innerBottom),
    }));
  }

  function buildHandheldShell(layout: ReturnType<typeof handheldLayout>, preview: boolean) {
    const { width, depth, baseThickness, lidThickness, r, screenWidth, dsi, original, xl, halfLid, axleZ, lidDepth, lidCentre,
      baseWallHeight, socketX, socketHeight, lip, innerBottom, outerTop, lidFace, knobLength, knobX,
      dsiSupportX, dsiFootX, xlLedSpacing, xlFirstLedX, barrelRadius, barrelFace, hingeJoint, barrelLength, dpadSize,
      bottomSupportZ } = layout;
    const base = handheldBase(layout);
    const faceRadius = original ? DS_CONTROLS.actionRadius : xl ? width * 0.0232 : 0.384;
    const parting = original ? 0.02 : xl ? 0.004 : 0.010;
    const socket = xl ? xlAudioOpening(socketX, socketHeight - XL_PAN_HEIGHT - baseWallHeight / 2) : null;
    const model = original ? "phat" : xl ? "dsixl" : "dsi";
    const shoulder = shoulderProfiles[model];
    const shoulderBack = shoulder.front + shoulder.travel + 0.035;
    const panRear = -r + (xl ? XL_PAN_REAR_INSET : 0);
    const bottomSeat = dsi ? dsiTouchSeat(innerBottom, screenWidth, bottomSupportZ) : null;
    if (bottomSeat) batchMaterialGroups(bottomSeat.geometry);
    return {
      bottomSeat,
      base: original ? null : profiledSlab({ ...base, preview, t: baseWallHeight, bevelTop: xl ? 0.006 : parting, bevelBottom: 0, openBottom: true, openTop: true,
        rearEndRelief: { startX: shoulder.inner - 0.036, depth: shoulderBack - panRear },
        ...(dsi ? { sidewallSegments: 4 } : {}),
        ...(xl ? { frontOpening: socket ?? undefined, d: depth - XL_PAN_REAR_INSET, rRear: XL_PAN_REAR_RADIUS,
          topRoll: [0.008, parting, 0.008] as [number, number, number], depthProfile: xlLowerWallProfile(baseWallHeight) } : {}) }),
      cardSocket: original ? null : recessedOpening(roundedRectShape(CARD_WIDTH + 0.08, CARD_THICKNESS + 0.05, 0.019), 0.018).rotateY(Math.PI),
      audioSocket: xl ? recessedOpening(xlAudioOpening(0, 0), 0.18) : null,
      outer: batchMaterialGroups(xl ? xlOuterLid(lidThickness - lip, outerTop) : original ? dsOuterLidGeometry(lidThickness - lip, preview) : dsiOuterLid(lidThickness - lip, lidCentre, outerTop)),
      outerCollar: dsi ? dsiOuterCollar() : null,
      inner: batchMaterialGroups(original ? dsInnerLidGeometry(lip, preview) : xl ? xlInsidePlate(lip) : dsiInnerLidGeometry(lip, lidCentre, lidDepth)),
      xlEdgeInserts: xl ? mergeRigidGeometry([-1, 1].map(side => xlEdgeInsert(side, lidFace))) : null,
      lidBezel: original ? dsLidBezelGeometry() : null,
      lidBumpers: original ? DS_LID_BUMPERS.map(({ x, z }) =>
        conformToFace(dsLidBumperGeometry(), lidFace, x, DS_TOP_LCD_Z - z)) : [],
      lidGlass: original ? dsLidGlassGeometry() : null,
      xlCoverGlass: xl ? xlCoverGlass() : null,
      xlCameraSeat: xl ? xlCameraSeat(barrelRadius) : null,
      xlMic: xl ? conformToFace(new THREE.RingGeometry(0, 0.073, 32, 4).rotateX(-Math.PI / 2), barrelFace) : null,
      barrel: dsi ? dsiSweepBarrelEnds(dsiInnerBarrel(barrelRadius, barrelLength, preview)) : xl ? xlHingeBarrel(barrelRadius, barrelLength, width * 0.046, preview) : barrelGeometry(barrelRadius, barrelLength, 0.016, 0.016),
      ledFlange: dsi ? dsiLedFlange(dsiLedSurface) : null,
      ledKnuckle: xl ? xlHingeEnd(r, knobLength, [0, 1, 2].map(i => xlFirstLedX + knobX + i * xlLedSpacing), preview)
        : dsi ? dsiKnuckleSkirt(dsiIndicatorKnuckle(r, knobLength, -knobX, preview), -knobX) : null,
      knuckle: xl ? xlHingeEnd(r, knobLength, [], preview) : dsi ? dsiKnuckleSkirt(dsiEndKnuckle(r, knobLength, [], preview).rotateY(Math.PI), knobX) : barrelGeometry(r, knobLength, 0.032, 0.032),
      pin: dsi ? dsiSweepBarrelEnds(dsiHingePin(r, barrelLength, hingeJoint)) : xl ? xlHingePin(r * 0.82, width - 0.32)
        : new THREE.CylinderGeometry(r * 0.61, r * 0.61, width - 0.32, 22).rotateZ(Math.PI / 2),
      faceButtons: original ? FACE.map(([, dx, dz]) => dsActionCap(dx, dz))
        : [xl ? buttonGeometry(faceRadius, 0.135, 0.010, 0.040,
          { height: 0.078, inset: 0.018, bevel: 0.005, taper: 0.006 }) : buttonGeometry(faceRadius, 0.25, 0.032, 0.032)],
      smallButtons: original ? [dsSmallCap(-1), dsSmallCap(1)] : [],
      powerCap: original ? dsPowerCap() : buttonGeometry(xl ? XL_POWER_RADIUS : 0.217, 0.12, xl ? 0.005 : 0.009, xl ? 0.018 : 0.021),
      dpadCap: original ? dsDpadCap() : xl ? xlPadCap(dpadSize) : dsiPadGeometry(dpadSize),
      touchSurround: original ? dsTouchSurround(preview) : null,
      dsHingeSupport: original ? dsHingeSupport(preview) : null,
      knuckles: original ? DS_KNUCKLES.map(([a, b, covered, radius], i) => {
        const endClearance = i === 2 ? 0.012 : 0;
        return dsHingeKnuckleGeometry(radius, b - a - 2 * endClearance, covered);
      }) : [],
      hingeCovers: original ? DS_KNUCKLES.map(([a, b, covered]) => covered ? dsHingeCover(b - a, preview) : null) : [],
      knuckleFeet: original ? DS_KNUCKLES.map(([a, b, covered]) => covered ? profiledSlab({
        w: b - a - 0.035, d: a > 0 ? 0.48 : 0.58, t: a > 0 ? 0.21 : halfLid,
        rRear: 0.055, rFront: 0.055, bevelBottom: 0.025, bevelTop: 0.055,
      }) : null) : [],
      // The inner pin fills the splits without projecting past the molded knuckles.
      dsAxle: original ? barrelGeometry(0.495, dsHingeRight - dsHingeLeft - 0.06, 0.06, 0.06).scale(1, 0.88, 0.98) : null,
      hingeShelf: original ? profiledSlab({ w: DS_HINGE_POCKET_WIDTH + 0.06, d: 0.13, t: 0.045,
        rRear: 0.018, rFront: 0.018, bevelBottom: 0.006, bevelTop: 0.009 }) : null,
      hingeLand: original ? dsHingeReturn(dsLandRight - dsLandLeft, preview) : null,
      hingeFoot: xl ? xlHingeSaddle(knobX * 2 + knobLength, r, innerBottom, axleZ)
        : dsi ? dsiSweepBarrelEnds(dsiHingeFoot(barrelLength, r)) : null,
      endFoot: dsi ? dsiSweepBarrelEnds(dsiHingeFoot(knobLength - 0.10, r, true), dsiFootX) : null,
      barrelLand: dsi ? dsiSweepBarrelEnds(dsiHingeLand(barrelLength, barrelRadius)) : null,
      capLand: dsi ? dsiSweepBarrelEnds(dsiHingeLand(knobLength - DSI_TIP_CLEARANCE, r, true), dsiSupportX) : null,
      smallRound: xl ? buttonGeometry(XL_SMALL_RADIUS, 0.106, 0.026, 0.022)
        : buttonGeometry(0.21, 0.22, dsi ? 0.015 : 0.012, dsi ? 0.022 : 0.023),
    };
  }

  const dims = definitions[variant].dims;
  const layout = handheldLayout(dims, variant === "ds", variant === "dsixl");
  const shellPart = geometryPart(shells, variant, (preview = false) => buildHandheldShell(layout, preview));
  const shoulderModel = layout.original ? "phat" : layout.xl ? "dsixl" : "dsi";
  // The XL deck stays browser-side because its analytic normals vary between engines.
  const deckPart = geometryPart(shells, `${variant}:deck`, (preview = false) => buildHandheldDeck(layout, preview));

  function View(p: ConsoleModelProps) {
    const {
      width, depth, baseThickness, r, screenWidth, dsi, original, xl, halfLid, front, baseTop, sideY, axleZ, lidCentre,
      baseCentre, lower, baseWallHeight, socketX, socketHeight, lip, innerBottom, lidScreenZ, lidFace, knobX,
      dsiSupportX, dsiFootX, xlLedSpacing, xlFirstLedX, barrelRadius, faceSide, dpadZ, actionZ, faceSpacing, smallZ,
      smallX, smallSpacing, dpadSize, dpadX, powerZ, powerX, bottomSupportZ,
    } = layout;
    const root = useRef<THREE.Group>(null);
    const lid = useRef<THREE.Group>(null);
    const topLcd = useRef<THREE.Mesh>(null);
    const latest = useRef(p);
    latest.current = p;
    const follow = usePointerTracking();
    const maxAngle = THREE.MathUtils.degToRad(dims.maxAngle);

    const { shell, inner = shell, buttons, metalness = 0 } = p.colors;
    const mats = useModelMaterials(variant, p.colors, () => {
      const plastic = (color: string, roughness: number, clearcoat = 0) =>
        new THREE.MeshPhysicalMaterial({ color, roughness, metalness, clearcoat, clearcoatRoughness: 0.14 });
      const base = plastic(original ? p.colors.lower ?? new THREE.Color(inner).multiplyScalar(0.69).getStyle() : inner, 0.70);
      if (original) {
        base.color.lerp(new THREE.Color("#575453"), 0.30);
        base.metalness = 0;
        base.roughness = 0.55;
      }
      const capMaterial = (id: string) => original
        ? new THREE.MeshStandardMaterial({ ...dsCapLettering(id, buttons), roughness: 0.53, metalness })
        : new THREE.MeshStandardMaterial({ map: dsiActionPrint(id, buttons, xl ? 65 : 62, xl ? 1.1 : 0), roughness: xl ? 0.45 : 0.53 });
      const letters = Object.fromEntries(FACE.map(([id]) => [id, capMaterial(id)])) as Record<Face, THREE.MeshStandardMaterial>;
      const hingeColor = original ? "#7e8289" : new THREE.Color(inner).multiplyScalar(0.84).getStyle();
      const glass = new THREE.MeshStandardMaterial({
        color: "#000000", roughness: xl ? 0.21 : 0.13, transparent: true,
        blending: THREE.AdditiveBlending, depthWrite: false, envMapIntensity: xl ? 0.19 : 0.33,
      });
      const lidGlass = original ? glass.clone() : null;
      if (lidGlass) lidGlass.opacity = 0.16;
      const outer = plastic(shell, original ? 0.50 : xl ? 0.28 : 0.64, original ? 0.07 : xl ? 0.84 : 0);
      if (xl) {
        outer.roughness = 0.24;
        outer.envMapIntensity = 0.125;
        outer.clearcoat = 0.48;
        outer.clearcoatRoughness = 0.16;
        outer.specularIntensity = 0.29;
      }
      if (original) {
        outer.vertexColors = true;
      }
      const touchGlass = !original ? glass.clone() : null;
      if (touchGlass) touchGlass.opacity = 0.15;
      const deck = original ? plastic(inner, 0.59, 0.045) : null;
      const lidFace = original ? plastic(inner, 0.48, 0.11) : null;
      if (lidFace) {
        lidFace.map = lidFace.roughnessMap = lidFace.bumpMap = dsLidGrain();
        lidFace.bumpScale = 0.006;
        outer.map = outer.roughnessMap = outer.bumpMap = lidFace.bumpMap;
        outer.bumpScale = 0.003;
      }
      if (deck && lidFace) {
        deck.map = deck.roughnessMap = deck.bumpMap = lidFace.map;
        deck.bumpScale = 0.003;
        deck.clearcoatRoughness = 0.46;
      }
      const xlFacePlate = xl ? plastic(inner, 0.61, 0.05) : null;
      if (xlFacePlate) {
        xlFacePlate.roughnessMap = xlFacePlate.bumpMap = surfaceNoise();
        xlFacePlate.bumpScale = 0.005;
      }
      const dsiBarrel = dsi ? plastic(inner, 0.71) : null;
      if (dsiBarrel) {
        dsiBarrel.map = dsiBarrel.bumpMap = dsiMicStamp();
        dsiBarrel.bumpScale = 0.004;
      }
      const xlHingeColor = new THREE.Color(inner).lerp(new THREE.Color(shell), 0.78).getStyle();
      const xlHingeEndMaterial = xl ? plastic(xlHingeColor, 0.58) : null;
      const shoulder = plastic(original ? base.color.clone().lerp(new THREE.Color("#505154"), 0.64).getStyle()
        : xl ? xlPanColor(shell, inner) : inner, original ? 0.59 : 0.65);
      const xlBarrel = xlHingeEndMaterial?.clone() ?? null;
      if (xlBarrel) {
        xlBarrel.vertexColors = true;
        xlBarrel.map = xlBarrel.bumpMap = xlMicStamp();
        xlBarrel.bumpScale = 0.003;
      }
      const deckFloor = deck?.clone() ?? null;
      if (deckFloor) {
        deckFloor.roughness = 0.60;
      }
      return {
        face: plastic(inner, original ? 0.62 : 0.71),
        lidFace,
        lidSeam: original ? plastic(new THREE.Color(inner).multiplyScalar(0.63).getStyle(), 0.67) : null,
        lidBezel: original ? new THREE.MeshStandardMaterial({ color: "#141619", map: surfaceNoise(), roughness: 0.62 }) : null,
        lidLcdBorder: original ? new THREE.MeshBasicMaterial({ color: "#121519", toneMapped: false }) : null,
        lidBezelLip: original ? plastic(new THREE.Color(inner).multiplyScalar(1.16).getStyle(), 0.48, 0.08) : null,
        lidBumper: original ? plastic(new THREE.Color(inner).lerp(new THREE.Color("#e3e0d8"), 0.35).getStyle(), 0.68) : null,
        deck,
        deckFloor,
        dsiBarrel,
        dsiDeck: dsi ? plastic(inner, 0.85) : null,
        touchInsert: dsi ? plastic(inner, 0.78) : null,
        lidInsert: dsi ? plastic(new THREE.Color(inner).multiplyScalar(0.97).getStyle(), 0.75) : null,
        speakerLip: dsi ? plastic(new THREE.Color(inner).multiplyScalar(1.23).getStyle(), 0.45) : null,
        xlBarrel,
        xlHingeEndMaterial,
        shoulder,
        shoulderSeat: plastic(shoulder.color.clone().multiplyScalar(0.40).getStyle(), 0.94),
        xlFacePlate,
        xlOuterFrame: xl ? plastic(new THREE.Color(shell).lerp(new THREE.Color(inner), 0.55).getStyle(), 0.51) : null,
        cameraWindow: !original ? new THREE.MeshPhysicalMaterial({ color: "#0c0b0e", roughness: 0.20, specularIntensity: 0.18, envMapIntensity: 0.18 }) : null,
        cameraOptic: !original ? new THREE.MeshPhysicalMaterial({ color: xl ? "#18191e" : "#28282f", roughness: 0.22, specularIntensity: 0.32, envMapIntensity: 0.25 }) : null,
        cameraIndicator: xl ? plastic("#301e23", 0.47) : dsi ? new THREE.MeshPhysicalMaterial({
          color: "#28222a", roughness: 0.46, specularIntensity: 0.12, envMapIntensity: 0.17,
        }) : null,
        xlDeckEdge: xl ? plastic(new THREE.Color(inner).multiplyScalar(0.62).getStyle(), 0.54) : null,
        digitizerEdge: xl ? new THREE.MeshStandardMaterial({
          color: new THREE.Color(inner).lerp(new THREE.Color("#141417"), 0.65), roughness: 0.78,
        }) : null,
        deckSeam: original ? plastic(new THREE.Color(inner).multiplyScalar(0.86).getStyle(), 0.70) : null,
        deckLip: original ? plastic(new THREE.Color(inner).multiplyScalar(1.16).getStyle(), 0.42, 0.12) : null,
        base,
        chin: plastic(new THREE.Color(inner).multiplyScalar(0.84).getStyle(), 0.62),
        recess: plastic(new THREE.Color(inner).multiplyScalar(0.94).getStyle(), 0.82),
        outer,
        hinge: new THREE.MeshStandardMaterial({ color: hingeColor, roughness: 0.53, metalness: original ? 0.40 : 0 }),
        buttons: plastic(buttons, 0.68),
        letters,
        smallLetters: original ? { SELECT: capMaterial("SELECT"), START: capMaterial("START") } : null,
        powerLetter: original ? capMaterial("POWER") : new THREE.MeshStandardMaterial({ map: xl ? xlPowerPrint(buttons) : dsiPowerPrint(), bumpMap: dsi ? dsiPowerPrint(true) : null, bumpScale: 0.003, roughness: 0.62 }),
        dpad: original ? plastic(buttons, 0.51, 0.10) : new THREE.MeshStandardMaterial({ map: dsiPadPrint(buttons, xl), roughness: xl ? 0.46 : 0.55 }),
        dark: new THREE.MeshBasicMaterial({ color: "#131316" }),
        bezel: new THREE.MeshStandardMaterial({ color: original ? "#222327" : "#151518", roughness: 0.59 }),
        touchBorder: !original ? new THREE.MeshBasicMaterial({ color: "#151518", toneMapped: false }) : null,
        touchGlass,
        glass,
        lidGlass,
      };
    }, ({ letters, smallLetters, powerLetter, ...materials }) => {
      materials.dpad?.map?.dispose();
      materials.lidFace?.map?.dispose();
      materials.dsiBarrel?.map?.dispose();
      materials.xlBarrel?.bumpMap?.dispose();
      Object.values(materials).forEach((mat) => mat?.dispose());
      [...Object.values(letters), ...Object.values(smallLetters ?? {}), powerLetter].forEach((mat) => {
        if (!mat) return;
        mat.map?.dispose();
        mat.bumpMap?.dispose();
        mat.dispose();
      });
    });

    const geo = useGeometryPart(shellPart);
    const grip = useMemo(() => lidGripBox(
      { geometry: geo.outer, y: lip / 2, z: lidCentre - axleZ },
      { geometry: geo.inner, y: -halfLid + lip / 2, z: lidCentre - axleZ },
    ), [geo.outer, geo.inner]);
    const { bottomSeat } = geo;
    const deck = useGeometryPart(deckPart);

    useModelFrame(() => {
      if (lid.current) lid.current.rotation.x = -maxAngle * Math.min(p.lid.current, 1);
    });

    const press: Press = (button, e) => {
      if (e.button > 0) return;
      e.stopPropagation();
      latest.current.onButton(button, true, undefined, e.pointerId);
      latest.current.onGrab?.(true);
      follow(e.pointerId, () => {}, (event) => {
        latest.current.onButton(button, false, !event);
        latest.current.onGrab?.(false);
      });
    };

    const topOfLcd = lidScreenZ - axleZ + (original ? DS_TOP_VISIBLE_HEIGHT : screenWidth * 0.75) / 2;
    const dragLid = (event: ThreeEvent<PointerEvent>) => grabLid(event, {
      shell: lid.current, screenTop: topOfLcd, lcd: topLcd.current,
    }, follow, p);

    const shoulders = useMemo(() => SHOULDER_IDS.map(id => shoulderCap(shoulderModel, id)), []);
    const shoulderSeats = useMemo(() => SHOULDER_IDS.map(id => shoulderSeat(shoulderModel, id)), []);
    useEffect(() => () => [...shoulders, ...shoulderSeats].forEach(geometry => geometry.dispose()), [shoulders, shoulderSeats]);
    const legend = luminance(inner) > 0.35 ? "#56555b" : "#acaaac";
    const angleLoss = original ? 0.65 : xl ? 0.12 : 0.55;
    const bumperMaterial = mats.lidBumper;
    const screen = {
      backlight: p.backlight, width: screenWidth, height: screenWidth * 0.75, angleLoss,
      border: original ? DS_CONTROLS.screenBorder : 0.08, frame: mats.bezel, glass: mats.glass,
    };

    return (
      <group ref={root} name={original ? "Original DS" : xl ? "DSi XL" : "DSi"}>
        {geo.base ? <mesh {...staticTransform} geometry={geo.base} material={mats.base} position={[0, baseTop - baseThickness + lower - baseWallHeight / 2, baseCentre + (xl ? XL_PAN_REAR_INSET / 2 : 0)]} castShadow receiveShadow />
          : <OriginalDSUnderside controls={p} thickness={lower} color={mats.base.color} position={[0, baseTop - baseThickness, baseCentre]} />}
        {dsi && <DsiUnderside base={mats.base} y={baseTop - baseThickness} controls={p} />}
        {xl && <DsiXLUnderside shell={shell} inner={inner} y={baseTop - baseThickness} controls={p} />}
        <mesh {...staticTransform} geometry={deck} material={mats.deck && mats.deckFloor && mats.deckSeam && mats.deckLip
          ? [mats.deck, mats.dark, mats.deckFloor, mats.deckSeam, mats.deckLip] : xl ? [mats.face, mats.xlDeckEdge!, mats.digitizerEdge!, mats.dark] : dsi ? [mats.dsiDeck!, mats.dark, mats.chin] : mats.face}
          position={[0, baseTop - (baseThickness - lower) / 2, baseCentre]} castShadow receiveShadow />
        <group position={[0, baseTop, 0]}>
          {bottomSeat && (
            <mesh geometry={bottomSeat.geometry} material={mats.touchInsert ? [mats.dsiDeck!, mats.chin, mats.touchInsert] : [mats.face, mats.digitizerEdge ?? mats.chin]} position={[0, bottomSeat.supportY, bottomSupportZ]} castShadow receiveShadow />
          )}
          {geo.hingeFoot && <mesh geometry={geo.hingeFoot} material={mats.xlHingeEndMaterial ?? mats.face} position={[0, xl ? 0 : innerBottom(0, 0), axleZ]} castShadow receiveShadow />}
          {geo.endFoot && [-dsiFootX, dsiFootX].map(x => <mesh key={x} geometry={geo.endFoot!} material={mats.face}
            scale-x={Math.sign(x)} position={[x, innerBottom(x, axleZ), axleZ]} castShadow receiveShadow />)}
          {geo.touchSurround && <mesh geometry={geo.touchSurround} material={mats.deckFloor!} raycast={NO_RAYCAST}
            position={[DS_CONTROLS.screenX, innerBottom(DS_CONTROLS.screenX, bottomSupportZ), bottomSupportZ]} receiveShadow />}
          <group position={[original ? DS_CONTROLS.screenX : 0, bottomSeat?.screenY ?? (xl ? XL_TOUCH_Y : DS_TOUCH_Y), dsi ? bottomSupportZ + DSI_TOUCH_OFFSET : bottomSupportZ]}>
            <ScreenAssembly texture={p.bottomTexture} meshRef={p.bottomScreenRef} {...screen}
              width={original ? DS_TOUCH_WIDTH : screen.width} height={original ? DS_TOUCH_HEIGHT : screen.height}
              activeArea={original ? DS_TOUCH_ACTIVE_AREA : undefined}
              frame={original ? mats.dark : xl ? mats.digitizerEdge! : mats.touchBorder ?? screen.frame} glass={mats.touchGlass ?? screen.glass}
              glassOverhang={original ? -DS_CONTROLS.screenBorder : 0} verticalBorder={xl ? XL_DIGITIZER_MARGIN.z : dsi ? DSI_TOUCH_VERTICAL_BORDER : undefined}
              border={original ? screen.border : xl ? XL_DIGITIZER_MARGIN.x : 0.091} frameRadius={original ? 0.084 : xl ? 0.065 : 0.045} />
          </group>
          <DPad material={mats.dpad ?? mats.buttons} held={p.held} onButton={p.onButton} onGrab={p.onGrab}
            position={[dpadX, innerBottom(dpadX, dpadZ) - (original ? 0.158 : dsi ? 0.116 : 0.034), dpadZ]} size={dpadSize} geometry={geo.dpadCap ?? undefined} />
          {FACE.map(([id, dx, dz], i) => {
            const x = original ? dsActionX(dx) : faceSide + dx * faceSpacing;
            const z = actionZ + dz * faceSpacing;
            return (
              <group key={id}>
                <FaceButton id={id} position={[x, innerBottom(x, z) - (original ? 0.154 : dsi ? 0.15 : 0.077), z]} geometry={geo.faceButtons[original ? i : 0]} material={mats.letters[id]} held={p.held.has(id)} press={press} />
              </group>
            );
          })}
          {/* Original: SELECT then START side by side above X. DSi family: START over SELECT below the buttons. */}
          {(original ? (["SELECT", "START"] as const) : (["START", "SELECT"] as const)).map((id, i) => {
            const x = original ? smallX + (i - 0.5) * DS_CONTROLS.smallSpacing : smallX;
            const z = original ? smallZ : smallZ + i * smallSpacing;
            return mats.smallLetters ? (
              <FaceButton key={id} id={id} position={[x, innerBottom(x, z) - 0.094, z]} geometry={geo.smallButtons[i]} material={mats.smallLetters[id]} held={p.held.has(id)} press={press} travel={0.055} />
            ) : (
              // DSi: small round buttons, labels printed to their right
              <group key={id}>
                <FaceButton id={id} position={[x, innerBottom(x, z) - (dsi ? 0.135 : 0.066), z]} geometry={geo.smallRound} material={mats.buttons} held={p.held.has(id)} press={press} travel={0.05} />
                <FacePrint text={id} position={[x + (dsi ? (id === "START" ? 0.646 : 0.711) : (id === "START" ? 0.73 : 0.80)), 0.009, z]} color={legend} width={dsi ? 1.44 : 1.57} height={dsi ? 0.38 : 0.40} weight={dsi ? 450 : 400} surface={innerBottom} />
              </group>
            );
          })}
          <FacePower position={[powerX, innerBottom(powerX, powerZ) + (original ? -0.108 : xl ? -0.077 : -0.052), powerZ]}
            kind={original ? "wide" : "round"} material={mats.powerLetter ?? mats.buttons} controls={p} engravedCap={geo.powerCap ?? undefined} />
          {!original && <FacePrint text="POWER" position={[powerX - (dsi ? 0.75 : 1.00), 0.009, powerZ]} color={legend} width={dsi ? 1.53 : 1.68} height={dsi ? 0.38 : 0.40} weight={dsi ? 450 : 400} surface={innerBottom} />}
          {original && (
            <Indicators position={[DS_CONTROLS.ledX, -0.037, DS_CONTROLS.frontZ]} original powered={p.powered} powerLamp={p.powerLamp}
              asleep={p.asleep} wireless={p.wireless} surface={innerBottom} recessedSpacing={DS_CONTROLS.ledSpacing} />
          )}
        </group>

        {original ? (
          <>
            <FrontVolumeSlider position={[-width / 2 + 2.10, sideY + 0.12, front - 0.13]} material={mats.buttons} controls={p} />
          </>
        ) : (
          <>
            <SideVolumeButtons position={[-width / 2 + (xl ? 0.006 : 0.010), sideY + 0.035, dsi ? 1.66 : 2.01]} material={mats.buttons} controls={p}
              lowProfile projection={xl ? 0.016 : 0} spacing={xl ? 0.865 : 0.766} />
            <group position={[width / 2 - (xl ? 0.008 : 0.013), sideY, xl ? depth * 0.325 - r : DSI_FLAP_CENTER_Z]} scale-z={xl ? 0.38 : 0.53} rotation={[0, Math.PI / 2, 0]}>
              <Port position={[0, 0, 0]} width={2.65} height={0.38} />
              <mesh position={[0.07, 0, 0.026]} material={mats.hinge} raycast={NO_RAYCAST}>
                <boxGeometry args={[2.32, 0.27, 0.047]} />
              </mesh>
              <mesh position={[-0.99, 0, 0.05]} material={mats.dark} raycast={NO_RAYCAST}>
                <boxGeometry args={[0.32, 0.09, 0.018]} />
              </mesh>
            </group>
          </>
        )}
        {geo.audioSocket ? (
          <group position={[socketX, baseTop - baseThickness + socketHeight, front]}>
            <mesh geometry={geo.audioSocket} raycast={NO_RAYCAST}>
              <meshStandardMaterial color="#201b1e" roughness={0.69} />
            </mesh>
            <mesh position={[0.37, 0, -0.15]} material={mats.dark} raycast={NO_RAYCAST}>
              <circleGeometry args={[0.150, 48]} />
            </mesh>
            {[-0.415, -0.24].map(x => <mesh key={x} position={[x, 0.081, -0.112]} rotation-x={0.33} raycast={NO_RAYCAST}>
              <boxGeometry args={[0.056, 0.061, 0.086]} />
              <meshStandardMaterial color="#81613a" roughness={0.55} metalness={0.42} />
            </mesh>)}
          </group>
        ) : <mesh position={[original ? 4.74 : 0, sideY + 0.075, front + 0.006]} material={mats.dark} raycast={NO_RAYCAST}>
          <circleGeometry args={[0.168, 24]} />
        </mesh>}
        {original && (
          <mesh position={[4.18, sideY + 0.075, front + 0.006]} material={mats.dark} raycast={NO_RAYCAST}>
            <planeGeometry args={[0.24, 0.2]} />
          </mesh>
        )}
        <group rotation={[0, Math.PI, 0]} position={[0, sideY - (xl ? 0.075 : 0), -r + (xl ? XL_PAN_REAR_INSET + 0.025 : 0)]}>
          <Port position={[2.88, 0.11, 0]} width={0.86} height={0.31} />
        </group>
        {geo.cardSocket && (
          <mesh geometry={geo.cardSocket} material={mats.dark} raycast={NO_RAYCAST}
            position={[0, definitions[variant].cartridgeSlots.ds.position[1], -r - 0.062]} />
        )}
        {shoulderSeats.map((geometry, i) => (
          <mesh key={i} geometry={geometry} material={mats.shoulderSeat} raycast={NO_RAYCAST} receiveShadow />
        ))}
        {SHOULDER_IDS.map((id, i) => (
          <ShoulderButton key={id} id={id} {...shoulderMount(shoulderModel, id)}
            geometry={shoulders[i]} material={mats.shoulder} held={p.held.has(id)} press={press} />
        ))}

        {original ? (
          <>
            {geo.dsHingeSupport && [-2.94, 2.97].map(x => (
              <mesh key={x} geometry={geo.dsHingeSupport!} material={mats.face}
                position={[x, innerBottom(x, 0), 0]} castShadow receiveShadow />
            ))}
            {geo.dsAxle && <mesh geometry={geo.dsAxle} material={mats.dark} position={[(dsHingeLeft + dsHingeRight) / 2, 0, 0]} raycast={NO_RAYCAST} />}
            {/* The axle carries three exposed sleeves. The other two sit beneath the rotating lid skin. */}
            {DS_KNUCKLES.map(([a, b, covered], i) => (
              <group key={a} position={[(a + b) / 2, 0, 0]}>
                <mesh geometry={geo.knuckles[i]} material={covered ? mats.face : mats.lidFace!} castShadow receiveShadow />
                {covered && <mesh geometry={geo.knuckleFeet[i] ?? undefined} position={[0, a > 0 ? baseTop + 0.085 : baseTop / 2 - 0.035, a > 0 ? 0.075 : -0.26]}
                  material={mats.face} castShadow receiveShadow />}
              </group>
            ))}
          </>
        ) : (
          <group position-z={axleZ}>
            <mesh geometry={geo.pin} material={mats.dark} raycast={NO_RAYCAST} />
            {[-knobX, knobX].map((x) => (
              <mesh key={x} geometry={x < 0 && geo.ledKnuckle ? geo.ledKnuckle : geo.knuckle} material={mats.xlHingeEndMaterial ?? mats.face} position={[x, 0, 0]} scale-x={xl && x > 0 ? -1 : 1} castShadow receiveShadow />
            ))}
            {geo.ledFlange && [0, 1, 2].map(i => <mesh key={i} geometry={geo.ledFlange!} material={mats.chin}
              position={[DSI_LED.firstX + i * DSI_LED.spacing, 0, DSI_LED.z]} raycast={NO_RAYCAST} />)}
            <Indicators barrelRadius={r} barrelLensInset={dsi ? DSI_LED.inset : XL_LED.inset}
              diffusedLens={dsi} barrelSurface={dsi ? dsiLedSurface : undefined} barrelLensSegments={dsi ? 64 : undefined}
              barrelSpacing={xl ? xlLedSpacing : DSI_LED.spacing} barrelScale={xl ? XL_LED.scale : DSI_LED.scale} barrelWidthScale={xl ? XL_LED.widthScale : DSI_LED.widthScale}
              position={dsi ? [DSI_LED.firstX, 0, DSI_LED.z] : [xlFirstLedX, 0, XL_LED.z]}
              original={false} powered={p.powered} powerLamp={p.powerLamp} asleep={p.asleep} wireless={p.wireless} brightness={p.indicatorBrightness} />
          </group>
        )}

        <group ref={lid} position-z={axleZ} name="Console lid" userData={{ maxOpenAngle: maxAngle }} rotation={[-maxAngle * p.lid.current, 0, 0]} onPointerDown={dragLid}>
          <mesh name={LID_GRIP_PROXY} visible={false} position={grip.position}>
            <boxGeometry args={grip.size} />
          </mesh>
          {geo.outerCollar && [-DSI_OUTER_COLLAR_X, DSI_OUTER_COLLAR_X].map(x => <mesh key={x} position-x={x} scale-x={Math.sign(x)} geometry={geo.outerCollar!} material={mats.outer} castShadow receiveShadow />)}
          <mesh {...staticTransform} geometry={geo.outer} material={!original ? [mats.outer, mats.cameraWindow!, mats.cameraOptic!, mats.cameraIndicator!, mats.dark, ...(mats.xlOuterFrame ? [mats.xlOuterFrame] : [])] : mats.lidSeam ? [mats.outer, mats.lidSeam, mats.chin] : mats.outer} position={[0, lip / 2, lidCentre - axleZ]} castShadow receiveShadow />
          <mesh {...staticTransform} geometry={geo.inner} material={mats.lidFace && mats.lidSeam && mats.lidBezelLip
            ? [mats.lidFace, mats.lidSeam, mats.dark, mats.lidBezelLip]
            : dsi ? [mats.face, mats.chin, mats.lidInsert!, mats.dark, mats.speakerLip!] : xl ? [mats.xlFacePlate!, mats.xlDeckEdge!, mats.dark, mats.touchBorder!, mats.face, mats.digitizerEdge!] : mats.face}
            position={[0, -halfLid + lip / 2, lidCentre - axleZ]} castShadow receiveShadow />
          {original ? (
            DS_KNUCKLES.map(([a, b, covered], i) => covered && (
              <mesh key={a} geometry={geo.hingeCovers[i]!} position={[(a + b) / 2, 0, 0]}
                material={mats.lidFace!} castShadow receiveShadow />
            ))
          ) : (
            <mesh geometry={geo.barrel} material={mats.xlBarrel ?? mats.dsiBarrel ?? mats.face} castShadow receiveShadow />
          )}
          {geo.barrelLand && <mesh geometry={geo.barrelLand} material={mats.face} castShadow receiveShadow />}
          {geo.capLand && [-dsiSupportX, dsiSupportX].map(x => <mesh key={x} position-x={x} scale-x={Math.sign(x)} geometry={geo.capLand!} material={mats.face} castShadow receiveShadow />)}
          {geo.hingeShelf && <mesh geometry={geo.hingeShelf} material={mats.dark}
            position={[0, 0.24, 0.58]} castShadow receiveShadow />}
          {geo.hingeLand && <mesh geometry={geo.hingeLand} material={mats.lidFace!}
            position-x={(dsLandLeft + dsLandRight) / 2} castShadow receiveShadow />}
          <group position={[0, -halfLid, lidScreenZ - axleZ]} rotation={[Math.PI, 0, 0]}>
            {original ? (
              <>
                <mesh geometry={geo.lidBezel!} material={mats.lidBezel!}
                  position={[DS_TOP_LCD_X, lidFace(DS_TOP_LCD_X, 0) + DS_TOP_BEZEL_Y, 0]} castShadow />
                <group position={[DS_TOP_LCD_X, lidFace(DS_TOP_LCD_X, 0) + DS_TOP_LCD_Y, 0]}>
                  <mesh geometry={geo.lidGlass!} material={mats.lidLcdBorder!} position-y={-0.003} raycast={NO_RAYCAST} />
                  <ScreenMesh texture={p.topTexture} meshRef={topLcd} backlight={screen.backlight} width={DS_TOP_VISIBLE_WIDTH} height={DS_TOP_VISIBLE_HEIGHT} angleLoss={screen.angleLoss} />
                  <mesh geometry={geo.lidGlass ?? undefined} material={mats.lidGlass ?? mats.glass} position={[0, 0.006, 0]} raycast={NO_RAYCAST} renderOrder={2} />
                </group>
                {bumperMaterial && DS_LID_BUMPERS.map(({ x, z }, i) => (
                  <mesh key={x} geometry={geo.lidBumpers[i]} material={bumperMaterial}
                    position={[x, 0, lidScreenZ - z]} raycast={NO_RAYCAST} receiveShadow />
                ))}
              </>
            ) : xl ? (
              <>
                <group position={[0, lidFace(0, 0) - XL_LCD_DROP + 0.012, 0]}>
                  <ScreenMesh texture={p.topTexture} meshRef={topLcd} {...screen} />
                  <mesh geometry={geo.xlCoverGlass!} material={mats.touchGlass!} position-y={0.006} raycast={NO_RAYCAST} renderOrder={2} />
                </group>
                <mesh geometry={geo.xlEdgeInserts!} material={[mats.face, mats.xlDeckEdge!]} raycast={NO_RAYCAST} />
                <DsiIndicatorSymbols position={[-width / 2 + 0.915, 0.006, lidScreenZ - 0.940]}
                  width={1.14} height={0.405} symbolScale={1.19} xlPlug surface={lidFace} color={legend} />
              </>
            ) : (
              <>
                <DsiIndicatorSymbols position={[DSI_LED.firstX + DSI_LED.spacing, 0.005, lidScreenZ - 0.768]}
                  width={3 * DSI_LED.spacing} height={0.335} symbolScale={1.28} surface={lidFace} color={luminance(inner) > 0.35 ? legend : "#c8c7c5"} />
                <group position={[0, lidFace(0, 0) + DSI_LCD_Y, 0]}>
                  <ScreenAssembly texture={p.topTexture} meshRef={topLcd} {...screen} frame={mats.touchBorder ?? mats.dark} glass={mats.touchGlass ?? mats.glass}
                    border={DSI_LCD_BORDER} verticalBorder={DSI_LCD_VERTICAL_BORDER} frameRadius={0.037} glassOverhang={-0.005} />
                </group>
              </>
            )}
          </group>
          {original ? null : (
            <>
              <group rotation={[xl ? XL_CAMERA_ANGLE : DSI_CAMERA_ANGLE, 0, 0]}>
                <group scale-z={dsi ? DSI_CAMERA.heightScale : 1}>
                  {geo.xlCameraSeat && <mesh geometry={geo.xlCameraSeat} material={[mats.dark, mats.face]} raycast={NO_RAYCAST} />}
                  <DsiHingeCamera flatFloor={xl ? xlCameraFloor(barrelRadius) : dsiLensFloor(barrelRadius)} subduedIris={dsi} radius={barrelRadius} material={mats.face} glassRadius={xl ? XL_CAMERA_LENS : DSI_CAMERA.lens} />
                </group>
                {geo.xlMic ? <mesh position={[width * 0.046, -0.014, 0]} geometry={geo.xlMic} material={mats.dark} raycast={NO_RAYCAST} /> :
                  <mesh position={[DSI_MIC_X, dsiMicFloor(barrelRadius), 0]} rotation={[-Math.PI / 2, 0, 0]} material={mats.dark} raycast={NO_RAYCAST}>
                    <circleGeometry args={[0.06, 32]} />
                  </mesh>}
              </group>
            </>
          )}
        </group>
      </group>
    );
  }
  const definition: ConsoleModelDefinition = { ...definitions[variant], View };
  return { definition, shellPart, deckPart };
}

function Port({ position, width, height }: { position: [number, number, number]; width: number; height: number }) {
  return (
    <mesh position={position} raycast={NO_RAYCAST}>
      <boxGeometry args={[width, height, 0.055]} />
      <meshStandardMaterial color="#171719" roughness={0.76} />
    </mesh>
  );
}
