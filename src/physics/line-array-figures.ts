// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Outline of the boxes of a line array, its size, and what is wrong with it. No DOM. */

import type { CabinetDimensionsMeters, SpeakerDefinition } from '../library/speaker-schema.js';
import { totalSplayDeg } from '../model/line-array-edit.js';
import type { LineArrayBox, LineArrayInstance, ProjectScene } from '../model/project-types.js';
import { floorHeightAt } from '../model/zone-geometry.js';
import { placeLineArrayBoxes, type PlacedBox } from './line-array.js';
import { listLineArrayTwins } from './radiator-expander.js';
import { DEG_TO_RAD, buildOrientationMatrix, localToWorldVec3, type Vec3 } from './transform3d.js';
import { resolveMaxSplayDeg, resolveLineHeightM } from './waveguide.js';

/** What no figure of the array replaces. */
export const NO_RIGGING_PLAN = 'Not a rigging plan: weights and rigging points are not computed.';

/** A flown array lower than this above an audience is within reach, in meters. */
const MIN_CLEARANCE_M = 2.5;
/** Rounding of heights and angles. */
const TOLERANCE = 1e-6;
/** Size drawn for a box whose loudspeaker is not in the library; the height is that of its place. */
const UNKNOWN_BOX = { width: 0.7, depth: 0.42 } as const;

/** Size of a line array and its warnings, in the order of their weight. */
export interface LineArrayFigures {
  /** Lowest edge above the floor below it; negative under the ground. */
  readonly clearanceM: number;
  /** From the lowest edge to the highest one. */
  readonly heightM: number;
  readonly totalDeg: number;
  readonly warnings: readonly string[];
  /** Whose figures the lowest edge is, when the array and its mirrored twin differ: `+Y` or `−Y`. */
  readonly side: '+Y' | '−Y' | null;
}

/**
 * The 8 corners of a box, its left side first, each from the front top round to the back top. A box
 * with a largest splay angle narrows towards the back, so that its neighbours can close up to it.
 */
export function listBoxCorners(
  { position, azimuthDeg, tiltDeg, heightM }: PlacedBox,
  speaker: SpeakerDefinition | undefined,
): Vec3[] {
  const size: Pick<CabinetDimensionsMeters, 'width' | 'depth'> =
    speaker?.dimensionsMeters ?? UNKNOWN_BOX;
  const maxSplayDeg = (speaker && resolveMaxSplayDeg(speaker)) ?? 0;
  const taper = size.depth * Math.tan((maxSplayDeg / 2) * DEG_TO_RAD);
  const front = heightM / 2;
  const back = Math.max(heightM / 4, front - taper);
  const basis = buildOrientationMatrix({ azimuthDeg, tiltDeg, rollDeg: 0 });
  return [size.width / 2, -size.width / 2].flatMap((y) =>
    [
      { x: 0, y, z: front },
      { x: 0, y, z: -front },
      { x: -size.depth, y, z: -back },
      { x: -size.depth, y, z: back },
    ].map((corner) => {
      const { x, y: side, z } = localToWorldVec3(basis, corner);
      return { x: position.x + x, y: position.y + side, z: position.z + z };
    }),
  );
}

/** Measures an array in its venue. */
export function computeLineArrayFigures(
  array: LineArrayInstance,
  speakers: ReadonlyMap<string, SpeakerDefinition>,
  scene: Pick<ProjectScene, 'surfaces'>,
): LineArrayFigures {
  const placed = placeLineArrayBoxes(array, speakers);
  const corners = placed.flatMap((box, i) =>
    listBoxCorners(box, speakers.get(array.boxes[i].speakerId)),
  );
  const top = Math.max(...corners.map(({ z }) => z));
  const bottom = Math.min(...corners.map(({ z }) => z));

  // The twin is the array mirrored: the same heights, over what may be another floor
  const isMirrored = listLineArrayTwins(array).length > 1;
  const sides = (isMirrored ? [1, -1] : [1]).map((sign) => {
    const under = findFloorUnder(
      corners.map((corner) => ({ ...corner, y: sign * corner.y })),
      top,
      scene,
    );
    const middle = sign * array.position.y;
    return { ...under, clearanceM: bottom - under.floorM, side: middle > 0 ? '+Y' : '−Y' } as const;
  });
  sides.sort((one, other) => one.clearanceM - other.clearanceM);
  const [lowest] = sides;
  const differ = sides.some(({ clearanceM }) => clearanceM - lowest.clearanceM > TOLERANCE);
  const nameSide = (side: string): string => (differ ? ` on the ${side} side` : '');
  // Of the two, only one may hang over an audience
  const tooLow = sides.find(
    ({ audience, clearanceM }) => audience && clearanceM < MIN_CLEARANCE_M - TOLERANCE,
  );

  const warnings: string[] = [];
  if (lowest.clearanceM < -TOLERANCE) {
    warnings.push(
      `The lowest edge is ${(-lowest.clearanceM).toFixed(2)} m below the ground${nameSide(lowest.side)}.`,
    );
  } else if (array.setup === 'flown' && tooLow) {
    warnings.push(
      `The lowest edge hangs ${tooLow.clearanceM.toFixed(2)} m above "${tooLow.audience}"${nameSide(tooLow.side)}: leave ${MIN_CLEARANCE_M} m at least.`,
    );
  }
  return {
    clearanceM: lowest.clearanceM,
    side: differ ? lowest.side : null,
    heightM: top - bottom,
    totalDeg: totalSplayDeg(array.boxes),
    warnings: [...warnings, ...listBoxWarnings(array, speakers)],
  };
}

/** Loudspeakers of the boxes that name no largest splay angle, each once. */
export function listUnknownSplayLimits(
  boxes: readonly LineArrayBox[],
  speakers: ReadonlyMap<string, SpeakerDefinition>,
): string[] {
  const unknown = new Set(boxes.map(({ speakerId }) => speakerId));
  return [...unknown].flatMap((id) => {
    const speaker = speakers.get(id);
    return speaker && resolveLineHeightM(speaker) > 0 && resolveMaxSplayDeg(speaker) === null
      ? [speaker.name]
      : [];
  });
}

/**
 * From where a straight array of these boxes is the same as one line, `10 · h² · f / c` for the highest
 * line that is calculated as one; null without. Nearer, levels are less exact.
 */
export function describeExactDistances(
  boxes: readonly LineArrayBox[],
  speakers: ReadonlyMap<string, SpeakerDefinition>,
  speedMps: number,
): string | null {
  const heightM = Math.max(
    0,
    ...boxes.map(({ speakerId }) => {
      const speaker = speakers.get(speakerId);
      // Sources that are summed one by one are right from much nearer
      return speaker && !speaker.elements ? resolveLineHeightM(speaker) : 0;
    }),
  );
  if (heightM === 0) return null;
  // Below their own range, subwoofers in an array are points
  const topHz = Math.max(
    0,
    ...boxes.map(({ speakerId }) => speakers.get(speakerId)?.passbandHz.high3dB ?? 0),
  );
  if (topHz < 2000) return null;
  const at = (kHz: number): string =>
    `${Math.round((10 * heightM ** 2 * kHz * 1000) / speedMps)} m at ${kHz} kHz`;
  return `Levels are exact from about ${at(8)}, ${at(2)}`;
}

/** The highest floor below the array, and the audience on it. */
function findFloorUnder(
  corners: readonly Vec3[],
  topM: number,
  { surfaces }: Pick<ProjectScene, 'surfaces'>,
): { readonly floorM: number; readonly audience: string | null } {
  let floorM = -Infinity;
  let audience: string | null = null;
  for (const zone of surfaces) {
    if (!zone.enabled) continue;
    for (const { x, y } of corners) {
      const height = floorHeightAt(zone, x, y);
      if (height === null || height > topM || height <= floorM) continue;
      floorM = height;
      audience = zone.role === 'audience' ? zone.name : null;
    }
  }
  return Number.isFinite(floorM) ? { floorM, audience } : { floorM: 0, audience: null };
}

function listBoxWarnings(
  { boxes }: LineArrayInstance,
  speakers: ReadonlyMap<string, SpeakerDefinition>,
): string[] {
  const missing: number[] = [];
  const withoutLine: number[] = [];
  const tooWide: string[] = [];
  boxes.forEach(({ speakerId, splayDeg }, i) => {
    const speaker = speakers.get(speakerId);
    if (!speaker) missing.push(i + 1);
    else if (resolveLineHeightM(speaker) === 0) withoutLine.push(i + 1);
    if (i === 0) return;
    const limits = [speaker, speakers.get(boxes[i - 1].speakerId)].flatMap(
      (box) => (box && resolveMaxSplayDeg(box)) ?? [],
    );
    const limit = Math.min(...limits);
    if (splayDeg > limit + TOLERANCE)
      tooWide.push(`box ${i + 1} (${splayDeg}°, at most ${limit}°)`);
  });
  return [
    ...(tooWide.length > 0 ? [`Splay angle too wide: ${tooWide.join(', ')}.`] : []),
    ...(missing.length > 0
      ? [`${nameBoxes(missing)}: loudspeaker not in the library, so without sound.`]
      : []),
    ...(withoutLine.length > 0
      ? [`${nameBoxes(withoutLine)}: no line array element (no waveguide height).`]
      : []),
  ];
}

function nameBoxes(numbers: readonly number[]): string {
  return `${numbers.length === 1 ? 'Box' : 'Boxes'} ${numbers.join(', ')}`;
}
