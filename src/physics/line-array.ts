// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Geometry of a line array: where its boxes are and aim, the presets of its splay angles and the copy
 * of its setup. The fronts of two neighbours share an edge, about which the lower box turns down.
 */

import type { SpeakerDefinition } from '../library/speaker-schema.js';
import { MAX_SPLAY_DEG, SPLAY_STEP_DEG } from '../model/line-arrays.js';
import type { LineArrayBox, LineArrayInstance } from '../model/project-types.js';
import { DEG_TO_RAD, type Vec3 } from './transform3d.js';

/** One box of a line array in the venue. */
export interface PlacedBox {
  /** Middle of the front. */
  readonly position: Vec3;
  readonly azimuthDeg: number;
  /** Positive is up. */
  readonly tiltDeg: number;
  readonly frontTop: Vec3;
  readonly frontBottom: Vec3;
  readonly heightM: number;
}

/** Presets of the splay angles, the simplest first. */
export const SPLAY_PRESETS = ['straight', 'curved', 'J'] as const;
/** Name of a preset of the splay angles. */
export type SplayPreset = (typeof SPLAY_PRESETS)[number];

/** Height of a box whose loudspeaker is not in the library, so that the others keep their places. */
const UNKNOWN_BOX_HEIGHT_M = 0.25;

/**
 * Where the sound of a box starts, from the middle of its front: at the front itself unless its file says
 * otherwise. In a curved array, sources far behind the fronts come closer to each other.
 */
export function findSoundFromFront({ soundOffsetM, dimensionsMeters }: SpeakerDefinition): Vec3 {
  if (!soundOffsetM) return { x: 0, y: 0, z: 0 };
  return { ...soundOffsetM, x: soundOffsetM.x - dimensionsMeters.depth / 2 };
}

/** Places the boxes of an array, from top to bottom. The splay angle of the first box is ignored. */
export function placeLineArrayBoxes(
  array: LineArrayInstance,
  speakers: ReadonlyMap<string, SpeakerDefinition>,
): PlacedBox[] {
  const { boxes, position, azimuthDeg, setup } = array;
  const isStacked = setup === 'stacked';
  let tiltDeg = array.tiltDeg;
  if (isStacked) {
    for (const { splayDeg } of boxes.slice(1)) tiltDeg += splayDeg;
  }
  const cosAzimuth = Math.cos(azimuthDeg * DEG_TO_RAD);
  const sinAzimuth = Math.sin(azimuthDeg * DEG_TO_RAD);

  let edge = position;
  const placed = boxes.map((box, i): PlacedBox => {
    if (i > 0) tiltDeg -= box.splayDeg;
    const heightM = speakers.get(box.speakerId)?.dimensionsMeters.height ?? UNKNOWN_BOX_HEIGHT_M;
    // Down along the front: back when the box looks down
    const back = Math.sin(tiltDeg * DEG_TO_RAD);
    const down = -Math.cos(tiltDeg * DEG_TO_RAD);
    const goDown = (distanceM: number): Vec3 => ({
      x: frontTop.x + distanceM * back * cosAzimuth,
      y: frontTop.y + distanceM * back * sinAzimuth,
      z: frontTop.z + distanceM * down,
    });
    const frontTop = edge;
    edge = goDown(heightM);
    return {
      position: goDown(heightM / 2),
      azimuthDeg,
      tiltDeg,
      frontTop,
      frontBottom: edge,
      heightM,
    };
  });
  if (!isStacked) return placed;

  // Laid out from the top, then moved so that the lowest edge is at the reference point
  const move = (point: Vec3): Vec3 => ({
    x: point.x + position.x - edge.x,
    y: point.y + position.y - edge.y,
    z: point.z + position.z - edge.z,
  });
  return placed.map((box) => ({
    ...box,
    position: move(box.position),
    frontTop: move(box.frontTop),
    frontBottom: move(box.frontBottom),
  }));
}

/**
 * Sets the splay angles, in steps of 0.5° whose sum is `totalDeg`: all 0, all the same, or `J`, 0 in
 * the upper half and then growing evenly. What rounding leaves over goes to the lowest gaps.
 */
export function applySplayPreset(
  boxes: readonly LineArrayBox[],
  preset: SplayPreset,
  totalDeg: number,
): LineArrayBox[] {
  const gapCount = boxes.length - 1;
  const straightCount =
    preset === 'J' ? Math.min(Math.ceil(boxes.length / 2), Math.max(0, boxes.length - 2)) : 0;
  const shares = Array.from({ length: Math.max(0, gapCount) }, (_, i) =>
    preset === 'straight' ? 0 : preset === 'curved' ? 1 : Math.max(0, i + 1 - straightCount),
  );
  const shareSum = shares.reduce((sum, share) => sum + share, 0);
  const maxSteps = MAX_SPLAY_DEG / SPLAY_STEP_DEG;
  const totalSteps = Math.max(0, Math.round(totalDeg / SPLAY_STEP_DEG));
  const steps = shares.map((share) =>
    share === 0 ? 0 : Math.min(maxSteps, Math.floor((totalSteps * share) / shareSum + 1e-9)),
  );
  let left = shareSum === 0 ? 0 : totalSteps - steps.reduce((sum, count) => sum + count, 0);
  // From the lowest gap up, one step each, until nothing is left or every gap is at its limit
  while (left > 0 && steps.some((count, i) => shares[i] > 0 && count < maxSteps)) {
    for (let i = steps.length - 1; i >= 0 && left > 0; i--) {
      if (shares[i] === 0 || steps[i] >= maxSteps) continue;
      steps[i]++;
      left--;
    }
  }
  return boxes.map((box, i) => ({
    ...box,
    splayDeg: i === 0 ? 0 : steps[i - 1] * SPLAY_STEP_DEG,
  }));
}

/** `to` with the boxes, their angles and gains, the setup, the tilt and the height of `from`. */
export function copySetup(from: LineArrayInstance, to: LineArrayInstance): LineArrayInstance {
  return {
    ...to,
    setup: from.setup,
    tiltDeg: from.tiltDeg,
    position: { ...to.position, z: from.position.z },
    boxes: from.boxes,
  };
}
