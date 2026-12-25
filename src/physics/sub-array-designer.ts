// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Subwoofer array synthesis (Broadside, Cardioid CSA, End-Fire, Electronic Delay Arc)
 * and inter-group arrival / crossover phase alignment (`src/physics/sub-array-designer.ts`).
 */

import type { CabinetDimensionsMeters } from '../library/speaker-schema.js';
import type {
  SubArrayInstance,
  SubArrayMode,
  SubArrayRowPlacement,
} from '../model/project-types.js';
import { DEG_TO_RAD, distanceVec3, type EulerOrientationDeg, type Vec3 } from './transform3d.js';

/** Largest number of layers in a subwoofer array. */
export const MAX_BOXES_PER_COLUMN = 6;

/** Used when the loudspeaker is unknown. */
export const SUB_ARRAY_FALLBACK_BOX: CabinetDimensionsMeters = {
  width: 0.6,
  height: 0.65,
  depth: 0.7,
};

/** Height step of cardioid stacks of three in projects saved before layers existed. */
const LEGACY_STACK_STEP_M = 0.6;

/** Boxes that touch do not overlap, whatever the rounding. */
const OVERLAP_TOLERANCE_M = 0.001;

/** Largest spacing that holds the pattern, as a share of the wavelength. */
const SPACING_WAVELENGTH_SHARE: Record<SubArrayMode, number> = {
  broadside: 2 / 3,
  'cardioid-csa': 2 / 3,
  'delay-arc': 1 / 2,
  'end-fire': 1 / 3,
};

/** The same for front and rear boxes: behind the array, the path between them counts twice. */
const DEPTH_WAVELENGTH_SHARE = 1 / 3;

/** Individual subwoofer cabinet pose and electronic steering trim generated from a `SubArrayInstance`. */
export interface GeneratedSubCabinet {
  readonly id: string;
  readonly label: string;
  readonly speakerId: string;
  readonly dspGroupId: string;
  readonly position: Vec3;
  readonly orientation: EulerOrientationDeg;
  readonly trimGainDb: number;
  readonly trimDelayMs: number;
  readonly invertPolarity: boolean;
  readonly muted: boolean;
}

/** Layers, row and distances of a `SubArrayInstance`, with defaults and limits applied. */
export interface SubArrayLayout {
  readonly boxesPerLayer: number;
  readonly boxesPerColumn: number;
  readonly totalBoxes: number;
  /** Cardioid layer of 3, 6, 9... boxes: one rear box and two front boxes at each place. */
  readonly stacksOfThree: boolean;
  readonly rowPlacement: SubArrayRowPlacement;
  /** Places along the row, or in line for end-fire. A cardioid pair or stack of three is one. */
  readonly places: number;
  readonly spacingM: number;
  /** Center of the first place to center of the last one. */
  readonly widthM: number;
  /** True when the spacing follows from `arrayWidthM`, false when the width follows from `spacingM`. */
  readonly widthIsSet: boolean;
  /** From the center of a box to the center of the one above. */
  readonly layerHeightM: number;
}

/** Highest frequency at which the distances of an array hold its pattern. */
export interface SubArrayFrequencyLimit {
  /** Null for a single place without a rear box. */
  readonly limitHz: number | null;
  readonly setBy: 'spacing' | 'depth' | null;
  /** 2/3, 1/2 or 1/3. */
  readonly wavelengthShare: number | null;
}

/** Free space in meters, negative when boxes overlap, null when there is no such neighbor. */
export interface SubArrayFit {
  /** Spacing less the width of the box, or less its depth in end-fire mode. */
  readonly spacingGapM: number | null;
  /** Cardioid pairs only: front/rear distance less the depth of the box. */
  readonly depthGapM: number | null;
  readonly layerGapM: number | null;
  /** Height of the underside of the lowest box above Z = 0. */
  readonly undersideM: number;
  /** One of the three gaps is below -0.001 m. */
  readonly overlapping: boolean;
}

/** Place and settings of one box, as seen from the reference point of the array. */
export interface SubArrayPlacementRow {
  /** From 1, in the order of `expandSubwooferArray`. */
  readonly number: number;
  /** Along the direction of the array. */
  readonly forwardM: number;
  /** To the left of that direction. */
  readonly leftM: number;
  /** Height of the underside above Z = 0. */
  readonly baseM: number;
  readonly faces: 'front' | 'rear';
  readonly delayMs: number;
  readonly invertPolarity: boolean;
  readonly gainDb: number;
}

/** One box relative to the reference point, before the array is turned to its azimuth. */
interface LocalSubBox {
  /** Follows the name of the array in the label. */
  readonly tag: string;
  readonly forwardM: number;
  readonly leftM: number;
  readonly upM: number;
  /** Turned to the rear, with inverted polarity. */
  readonly rear: boolean;
  readonly gainDb: number;
  readonly delayMs: number;
}

/** Computed arrival times, delay delta, and polarity recommendation for aligning two source groups. */
export interface TimeAlignmentRecommendation {
  readonly referenceMeanArrivalMs: number;
  readonly targetMeanArrivalMs: number;
  /** Recommended total delay in ms to apply to the target group (`>= 0` when target is closer than reference; negative indicates reference should be delayed instead). */
  readonly recommendedDeltaDelayMs: number;
  readonly recommendedInvertPolarity: boolean;
}

/** Quarter-wavelength spacing lambda / 4 = c / (4 * f_tune) for 2-element gradient/end-fire nulling. */
export function computeQuarterWaveSpacingM(
  tuningFrequencyHz: number,
  speedOfSoundMpS: number = 343.2,
): number {
  const safeFreq = Math.max(20, Math.min(250, tuningFrequencyHz));
  return speedOfSoundMpS / (4 * safeFreq);
}

/** Reads layers, row and distances of a subwoofer array. The only place that knows their defaults. */
export function resolveSubArrayLayout(
  subArray: SubArrayInstance,
  box: CabinetDimensionsMeters = SUB_ARRAY_FALLBACK_BOX,
): SubArrayLayout {
  const { mode, rowPlacement, arrayWidthM = 0 } = subArray;
  const isCardioid = mode === 'cardioid-csa';
  const boxesPerLayer = Math.max(1, Math.min(32, Math.round(subArray.boxCount)));
  const boxesPerColumn = resolveBoxesPerColumn(subArray.boxesPerColumn);
  const stacksOfThree = isCardioid && boxesPerColumn === 1 && boxesPerLayer % 3 === 0;
  const boxesPerPlace = stacksOfThree ? 3 : isCardioid ? 2 : 1;
  const places = Math.ceil(boxesPerLayer / boxesPerPlace);

  const widthIsSet = places > 1 && arrayWidthM > 0 && Number.isFinite(arrayWidthM);
  const spacingM = Math.max(0.3, widthIsSet ? arrayWidthM / (places - 1) : subArray.spacingM);
  const isOneSided = mode !== 'end-fire' && (rowPlacement === 'left' || rowPlacement === 'right');
  const hasLegacyStep = stacksOfThree && subArray.boxesPerColumn === undefined;

  return {
    boxesPerLayer,
    boxesPerColumn,
    totalBoxes: boxesPerLayer * boxesPerColumn,
    stacksOfThree,
    rowPlacement: isOneSided ? rowPlacement : 'centered',
    places,
    spacingM,
    widthM: (places - 1) * spacingM,
    widthIsSet,
    layerHeightM: hasLegacyStep ? LEGACY_STACK_STEP_M : box.height,
  };
}

/** Number of boxes for labels: `4×` in one layer, `4×2` in two. */
export function formatSubArrayBoxCount(subArray: SubArrayInstance): string {
  const { boxesPerColumn } = resolveSubArrayLayout(subArray);
  return `${subArray.boxCount}×${boxesPerColumn > 1 ? boxesPerColumn : ''}`;
}

/**
 * Expands a parameterized `SubArrayInstance` into individual 3D subwoofer cabinets with
 * exact positions, orientations, polarities, gain trims, and electronic steering delays.
 * With several layers: column after column, each from the bottom up.
 */
export function expandSubwooferArray(
  subArray: SubArrayInstance,
  speedOfSoundMpS: number = 343.2,
  box: CabinetDimensionsMeters = SUB_ARRAY_FALLBACK_BOX,
): GeneratedSubCabinet[] {
  const { origin, azimuthDeg } = subArray;
  const azRad = azimuthDeg * DEG_TO_RAD;
  const fwdX = Math.cos(azRad);
  const fwdY = Math.sin(azRad);

  return layOutBoxes(subArray, speedOfSoundMpS, box).map((local, i) => ({
    id: `${subArray.id}:sub-${i + 1}`,
    label: `${subArray.name} ${local.tag}`,
    speakerId: subArray.speakerId,
    dspGroupId: subArray.dspGroupId,
    // Unit vector to the left of the array: (-sin(az), cos(az))
    position: {
      x: origin.x - fwdY * local.leftM + fwdX * local.forwardM,
      y: origin.y + fwdX * local.leftM + fwdY * local.forwardM,
      z: origin.z + local.upM,
    },
    orientation: {
      azimuthDeg: local.rear ? normalizeDeg(azimuthDeg + 180) : azimuthDeg,
      tiltDeg: 0,
      rollDeg: 0,
    },
    trimGainDb: local.gainDb,
    trimDelayMs: local.delayMs,
    invertPolarity: local.rear,
    muted: subArray.muted,
  }));
}

/** Lists every box of an array for the person who places and sets them. */
export function buildSubArrayPlacementTable(
  subArray: SubArrayInstance,
  speedOfSoundMpS: number,
  box: CabinetDimensionsMeters,
): SubArrayPlacementRow[] {
  return layOutBoxes(subArray, speedOfSoundMpS, box).map((local, i) => ({
    number: i + 1,
    forwardM: local.forwardM,
    leftM: local.leftM,
    baseM: subArray.origin.z + local.upM - box.height / 2,
    faces: local.rear ? 'rear' : 'front',
    delayMs: local.delayMs,
    invertPolarity: local.rear,
    gainDb: local.gainDb,
  }));
}

/** Finds the lowest of the frequency limits that the spacing and the front/rear distance set. */
export function computeSubArrayFrequencyLimit(
  subArray: SubArrayInstance,
  speedOfSoundMpS: number = 343.2,
): SubArrayFrequencyLimit {
  const { boxesPerLayer, places, spacingM } = resolveSubArrayLayout(subArray);
  const hasRearBox = subArray.mode === 'cardioid-csa' && boxesPerLayer > 1;
  const spacingShare = SPACING_WAVELENGTH_SHARE[subArray.mode];
  const spacingLimitHz = places > 1 ? (spacingShare * speedOfSoundMpS) / spacingM : Infinity;
  const depthLimitHz = hasRearBox
    ? (DEPTH_WAVELENGTH_SHARE * speedOfSoundMpS) / resolveCardioidDepthM(subArray)
    : Infinity;

  if (depthLimitHz < spacingLimitHz) {
    return { limitHz: depthLimitHz, setBy: 'depth', wavelengthShare: DEPTH_WAVELENGTH_SHARE };
  }
  if (spacingLimitHz < Infinity) {
    return { limitHz: spacingLimitHz, setBy: 'spacing', wavelengthShare: spacingShare };
  }
  return { limitHz: null, setBy: null, wavelengthShare: null };
}

/** Checks whether the boxes of an array can stand where the array puts them. */
export function checkSubArrayFit(
  subArray: SubArrayInstance,
  box: CabinetDimensionsMeters,
): SubArrayFit {
  const layout = resolveSubArrayLayout(subArray, box);
  const { boxesPerLayer, boxesPerColumn, stacksOfThree } = layout;
  const hasPairs = subArray.mode === 'cardioid-csa' && boxesPerLayer > 1 && !stacksOfThree;
  const isStacked = stacksOfThree || boxesPerColumn > 1;
  const sizeInLineM = subArray.mode === 'end-fire' ? box.depth : box.width;

  const spacingGapM = layout.places > 1 ? layout.spacingM - sizeInLineM : null;
  const depthGapM = hasPairs ? resolveCardioidDepthM(subArray) - box.depth : null;
  const layerGapM = isStacked ? layout.layerHeightM - box.height : null;
  return {
    spacingGapM,
    depthGapM,
    layerGapM,
    undersideM: subArray.origin.z - box.height / 2,
    overlapping: [spacingGapM, depthGapM, layerGapM].some(isOverlap),
  };
}

/** True when a gap of `SubArrayFit` is an overlap. */
export function isOverlap(gapM: number | null): gapM is number {
  return gapM !== null && gapM < -OVERLAP_TOLERANCE_M;
}

/**
 * Computes geometric time-of-flight alignment between a reference source set and a target source set
 * at `micPosition`, plus polarity recommendation given crossover phase difference at alignment frequency.
 */
export function computeTimeAlignmentAtPoint(
  referenceSources: ReadonlyArray<{ readonly position: Vec3; readonly electronicDelayMs?: number }>,
  targetSources: ReadonlyArray<{ readonly position: Vec3; readonly electronicDelayMs?: number }>,
  micPosition: Vec3,
  speedOfSoundMpS: number = 343.2,
  phaseDiffAtCrossoverRad: number = 0,
): TimeAlignmentRecommendation {
  const c = Math.max(250, speedOfSoundMpS);

  const firstArrivalMs = (
    items: ReadonlyArray<{ readonly position: Vec3; readonly electronicDelayMs?: number }>,
  ): number => {
    if (items.length === 0) return 0;
    let best = Number.POSITIVE_INFINITY;
    for (const item of items) {
      const flightMs = (distanceVec3(item.position, micPosition) / c) * 1000;
      const total = flightMs + (item.electronicDelayMs ?? 0);
      if (total < best) best = total;
    }
    return best;
  };

  const refMs = firstArrivalMs(referenceSources);
  const tgtMs = firstArrivalMs(targetSources);
  const deltaDelayMs = refMs - tgtMs;
  const invertPolarity = Math.cos(phaseDiffAtCrossoverRad) < 0;

  return {
    referenceMeanArrivalMs: refMs,
    targetMeanArrivalMs: tgtMs,
    recommendedDeltaDelayMs: deltaDelayMs,
    recommendedInvertPolarity: invertPolarity,
  };
}

function resolveBoxesPerColumn(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return 1;
  return Math.max(1, Math.min(MAX_BOXES_PER_COLUMN, Math.round(value)));
}

function resolveCardioidDepthM(subArray: SubArrayInstance): number {
  return Math.max(0.25, subArray.cardioidDepthOffsetM);
}

/** All boxes relative to the reference point: one layer first, then each box of it as a column. */
function layOutBoxes(
  subArray: SubArrayInstance,
  speedOfSoundMpS: number,
  box: CabinetDimensionsMeters,
): LocalSubBox[] {
  const layout = resolveSubArrayLayout(subArray, box);
  const c = Math.max(250, speedOfSoundMpS);
  const layer: LocalSubBox[] = [];
  for (let place = 0; place < layout.places; place++) {
    layer.push(...layOutPlace(subArray, layout, place, c));
  }
  if (layout.boxesPerColumn === 1) return layer;

  return layer.flatMap((local) =>
    Array.from({ length: layout.boxesPerColumn }, (_, level) => ({
      ...local,
      tag: `${local.tag} · L${level + 1}`,
      upM: level * layout.layerHeightM,
    })),
  );
}

/** The boxes of one layer at one place: a single box, or a cardioid pair or stack of three. */
function layOutPlace(
  subArray: SubArrayInstance,
  layout: SubArrayLayout,
  place: number,
  c: number,
): LocalSubBox[] {
  const tag = `#${place + 1}`;
  const leftM = computePlaceLeftM(layout, place);
  const single = { tag, forwardM: 0, leftM, upM: 0, rear: false, gainDb: 0, delayMs: 0 };

  switch (subArray.mode) {
    case 'broadside':
      return [single];
    case 'delay-arc':
      return [{ ...single, delayMs: computeArcDelayMs(subArray.arcAngleDeg, layout, leftM, c) }];
    case 'end-fire': {
      // Progressive delay tau_i = i * spacing / c aligns all boxes coherently forward
      const forwardM = place * layout.spacingM;
      return [{ ...single, tag: `EF${tag}`, forwardM, leftM: 0, delayMs: (forwardM / c) * 1000 }];
    }
    case 'cardioid-csa':
      return layOutCardioidPlace(resolveCardioidDepthM(subArray), layout, place + 1, single, c);
  }
}

/** Forward boxes at +depth/2 with an inverted, delayed box at -depth/2 that faces the rear. */
function layOutCardioidPlace(
  depthM: number,
  layout: SubArrayLayout,
  placeNumber: number,
  single: LocalSubBox,
  c: number,
): LocalSubBox[] {
  const front = { ...single, forwardM: depthM * 0.5 };
  const rear = { ...single, forwardM: -depthM * 0.5, rear: true, delayMs: (depthM / c) * 1000 };

  if (layout.stacksOfThree) {
    // -4.5 dB each, so that behind the array both front boxes together match the closer rear box
    const upper = { ...front, gainDb: -4.5 };
    return [
      { ...rear, tag: `S${placeNumber}-Rear` },
      { ...upper, tag: `S${placeNumber}-Front1`, upM: layout.layerHeightM },
      { ...upper, tag: `S${placeNumber}-Front2`, upM: 2 * layout.layerHeightM },
    ];
  }
  const isOddBox = 2 * placeNumber > layout.boxesPerLayer;
  if (isOddBox) return [{ ...single, tag: `#${layout.boxesPerLayer}` }];
  return [
    { ...front, tag: `P${placeNumber}-Front` },
    { ...rear, tag: `P${placeNumber}-Rear`, gainDb: -1.0 }, // Slight near-field spreading compensation
  ];
}

function computePlaceLeftM(layout: SubArrayLayout, place: number): number {
  switch (layout.rowPlacement) {
    case 'centered':
      return -(layout.widthM / 2) + place * layout.spacingM;
    case 'left':
      return place * layout.spacingM;
    case 'right':
      return -place * layout.spacingM;
  }
}

/** Delay of a box in a row that curves its wavefront like a source at some distance behind it. */
function computeArcDelayMs(
  arcAngleDeg: number,
  layout: SubArrayLayout,
  leftM: number,
  c: number,
): number {
  // A one-sided row is one half of a centered row that is twice as wide
  const halfSpanM = layout.rowPlacement === 'centered' ? layout.widthM / 2 : layout.widthM;
  const clampedArcDeg = Math.max(5, Math.min(150, arcAngleDeg));
  const radiusM = halfSpanM / Math.sin(clampedArcDeg * 0.5 * DEG_TO_RAD);
  const extraPathM = radiusM > 0 ? Math.hypot(radiusM, leftM) - radiusM : 0;
  return (extraPathM / c) * 1000;
}

function normalizeDeg(deg: number): number {
  let d = deg % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return d;
}
