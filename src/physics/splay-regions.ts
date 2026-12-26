// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Which part of the audience lies between the aims of two neighbouring boxes of a line array. No DOM. */

import type { SpeakerDefinition } from '../library/speaker-schema.js';
import { prepareAimEnd, type AimEnd } from '../model/aim-distance.js';
import type { LineArrayInstance, ProjectScene } from '../model/project-types.js';
import { worldToSection } from '../model/section-plane.js';
import { cutZonePieces } from '../model/zone-geometry.js';
import { placeLineArrayBoxes, type PlacedBox } from './line-array.js';
import { DEG_TO_RAD } from './transform3d.js';

/** A place at ear height: the distance along the axis from the reference point, and the height. */
export interface EarPlace {
  readonly d: number;
  readonly z: number;
}

/** A straight piece of audience, the nearer end first. */
export interface SplayStretch {
  readonly from: EarPlace;
  readonly to: EarPlace;
}

/** The audience between the aims of box `gap` and of the one below it. */
export interface SplayRegion {
  /** Number of the upper box, from 0. */
  readonly gap: number;
  /** Where the aim of the upper box meets the ears, along the axis from the reference point; null when it does not. */
  readonly fromM: number | null;
  /** The same for the lower box, which may be nearer or farther. */
  readonly toM: number | null;
  /** The places that lie, seen from the boxes, between the two aims, up or down; the nearest first. */
  readonly stretches: readonly SplayStretch[];
}

/** A shorter stretch is a rounding of two aims that are one. */
const MIN_STRETCH_M = 0.01;

/** A box of a line array and where its aim ends. */
export interface TracedAim {
  readonly box: PlacedBox;
  readonly end: AimEnd;
}

/** The aims of all boxes, from the top. */
export function traceAims(
  scene: Pick<ProjectScene, 'surfaces'>,
  array: LineArrayInstance,
  speakers: ReadonlyMap<string, SpeakerDefinition>,
): TracedAim[] {
  const endOf = prepareAimEnd(scene);
  return placeLineArrayBoxes(array, speakers).map((box) => ({
    box,
    end: endOf(box.position, box.azimuthDeg, box.tiltDeg),
  }));
}

/** The regions of an array from the top; none for a single box. */
export function listSplayRegions(
  scene: Pick<ProjectScene, 'surfaces'>,
  array: LineArrayInstance,
  speakers: ReadonlyMap<string, SpeakerDefinition>,
): SplayRegion[] {
  const { x: xM, y: yM } = array.position;
  const axis = { xM, yM, angleDeg: array.azimuthDeg };
  const start = worldToSection(axis, array.position).d;
  const aims = traceAims(scene, array, speakers).map(({ box, end }) => ({
    d: worldToSection(axis, box.position).d - start,
    z: box.position.z,
    tiltDeg: box.tiltDeg,
    hitM: end.kind === 'hit' ? worldToSection(axis, end.point).d - start : null,
  }));
  // The floor of the audience along the axis, at ear height
  const audience: SplayStretch[] = scene.surfaces
    .filter(({ role, enabled }) => role === 'audience' && enabled)
    .flatMap((zone) =>
      cutZonePieces(axis, zone).map(({ dStart, dEnd, zStart, zEnd }) => ({
        from: { d: dStart - start, z: zStart + zone.earHeightM },
        to: { d: dEnd - start, z: zEnd + zone.earHeightM },
      })),
    );
  return aims.slice(1).map((lower, gap) => ({
    gap,
    fromM: aims[gap].hitM,
    toM: lower.hitM,
    stretches: audience
      .flatMap((piece) => clipBetween(piece, aims[gap], lower))
      .sort((a, b) => a.from.d - b.from.d || a.from.z - b.from.z),
  }));
}

/** Where an aim starts, in the plane of the axis. */
interface AimStart extends EarPlace {
  readonly tiltDeg: number;
}

/** The part of `piece` that is seen under the aim of `upper` and over that of `lower`, in front of both. */
function clipBetween(piece: SplayStretch, upper: AimStart, lower: AimStart): SplayStretch[] {
  const { from, to } = piece;
  const slope = (to.z - from.z) / (to.d - from.d);
  const earAt = (d: number): number => from.z + slope * (d - from.d);
  let low = Math.max(from.d, upper.d, lower.d, 0);
  let high = to.d;
  /** Keeps where `side * (ear − aim)` is not above 0: both are straight lines. */
  const keep = ({ d, z, tiltDeg }: AimStart, side: 1 | -1): void => {
    // An aim straight down or farther has every place in front of it above
    if (Math.abs(tiltDeg) >= 90) {
      if (side * Math.sign(tiltDeg) < 0) high = -Infinity;
      return;
    }
    const rise = Math.tan(tiltDeg * DEG_TO_RAD);
    const atZero = side * (from.z - slope * from.d - z + rise * d);
    const perMeter = side * (slope - rise);
    if (Math.abs(perMeter) < 1e-12) {
      if (atZero > 0) high = -Infinity;
    } else if (perMeter > 0) {
      high = Math.min(high, -atZero / perMeter);
    } else {
      low = Math.max(low, -atZero / perMeter);
    }
  };
  keep(upper, 1);
  keep(lower, -1);
  if (!(high - low > MIN_STRETCH_M)) return [];
  return [{ from: { d: low, z: earAt(low) }, to: { d: high, z: earAt(high) } }];
}
