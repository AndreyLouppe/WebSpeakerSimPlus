// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** What auto splay says beside its figures, for the inspector and the MCP server alike. No DOM. */

import type { SpeakerDefinition } from '../library/speaker-schema.js';
import { formatShort } from '../model/format-number.js';
import type { LineArrayInstance, ProjectScene } from '../model/project-types.js';
import {
  listSplayPlaces,
  type SplayFigures,
  type SplayOptions,
  type SplayProposal,
} from './auto-splay.js';
import { computeLineArrayFigures } from './line-array-figures.js';
import { HOLE_DEPTH_DB } from './splay-level.js';

/** Stands under every proposal. */
export const SPLAY_STARTING_POINT =
  'A starting point, for these generic boxes and this array alone: no reflections, no other source';

/** What the calculation does not look at. */
export const SPLAY_LOWS =
  'The angles change the lows too, but this calculation does not look at them: also compare the map at 100 to 500 Hz, in 1/3 octave (1/3 oct), before and after.';

/** A weak place within this share of the audience at either end is near or far; between, neither. */
const END_SHARE = 0.25;
/** From this height over the lowest ears, a flown array can hang lower. */
const LEAST_DROP_M = 3;

/** Why there is nothing to calculate, null when there is. */
export function findSplayObstacle(
  scene: ProjectScene,
  array: LineArrayInstance,
  speakers: ReadonlyMap<string, SpeakerDefinition>,
  { zoneIds, keepTilt }: Pick<SplayOptions, 'zoneIds' | 'keepTilt'>,
): string | null {
  if (!array.boxes.some(({ speakerId }) => speakers.has(speakerId))) {
    return 'No loudspeaker of this array is in the library';
  }
  if (array.boxes.length === 1 && keepTilt) return 'One box with its tilt kept has no angle to set';
  return listSplayPlaces(scene, array, zoneIds).length === 0
    ? 'No audience zone on the axis of this array'
    : null;
}

/** What to know about a proposal for `present`: what it cannot do, and the warnings of the new array. */
export function listSplayRemarks(
  scene: Pick<ProjectScene, 'surfaces'>,
  present: LineArrayInstance,
  speakers: ReadonlyMap<string, SpeakerDefinition>,
  { array, after }: SplayProposal,
  { zoneIds, keepTilt }: Pick<SplayOptions, 'zoneIds' | 'keepTilt'>,
): string[] {
  const kept = keepTilt ? 'With the tilt kept, the' : 'The';
  return [
    ...(array === present ? [`${kept} present angles are already as even`] : []),
    ...describeHole(scene, present, after, { zoneIds, keepTilt }),
    ...computeLineArrayFigures(array, speakers, scene).warnings,
  ];
}

/** The deepest hole that the proposal leaves, and what may help, as far as its place tells. */
function describeHole(
  scene: Pick<ProjectScene, 'surfaces'>,
  present: LineArrayInstance,
  { bands }: SplayFigures,
  { zoneIds, keepTilt }: Pick<SplayOptions, 'zoneIds' | 'keepTilt'>,
): string[] {
  const [{ centerHz, depthDb, distanceM }] = bands
    .map(({ centerHz, meanDb, weakest }) => ({
      centerHz,
      depthDb: meanDb - weakest.db,
      distanceM: weakest.distanceM,
    }))
    .sort((a, b) => b.depthDb - a.depthDb);
  if (depthDb <= HOLE_DEPTH_DB) return [];
  const hole = `weakest place stays ${Math.round(depthDb)} dB under the mean at ${centerHz / 1000} kHz`;
  const at = `${formatShort(distanceM)} m`;
  if (keepTilt) {
    return [
      `With the tilt kept at ${formatShort(present.tiltDeg)}°, the ${hole}, at ${at}: compare with a proposal that may change the tilt`,
    ];
  }
  const places = listSplayPlaces(scene, present, zoneIds);
  const [first, last] = [places[0].distanceM, places[places.length - 1].distanceM];
  const share = (distanceM - first) / (last - first);
  if (share <= END_SHARE) {
    const lowestEarM = Math.min(...places.map(({ point }) => point.z));
    const canHangLower =
      present.setup === 'flown' && present.position.z - lowestEarM >= LEAST_DROP_M;
    return [
      `The ${hole}, near the array (${at}): ${canHangLower ? 'a lower array, ' : ''}more boxes, or a front fill`,
    ];
  }
  if (share >= 1 - END_SHARE) {
    return [`The ${hole}, far from the array (${at}): a higher array`];
  }
  return [`The ${hole}, at ${at}`];
}
