// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Edits of one line array that change more than a field. Every function is pure. */

import type { SpeakerDefinition } from '../library/speaker-schema.js';
import {
  SPLAY_PRESETS,
  applySplayPreset,
  placeLineArrayBoxes,
  type SplayPreset,
} from '../physics/line-array.js';
import type { Vec3 } from '../physics/transform3d.js';
import { MAX_LINE_ARRAY_BOXES } from './line-arrays.js';
import type { LineArrayBox, LineArrayInstance, LineArraySetup } from './project-types.js';

/** Total angle of a preset chosen for an array without any angle, in degrees for each gap. */
const DEFAULT_DEG_PER_GAP = 2;

/** Angle between the first and the last box. */
export function totalSplayDeg(boxes: readonly LineArrayBox[]): number {
  return boxes.slice(1).reduce((sum, { splayDeg }) => sum + splayDeg, 0);
}

/**
 * The preset that the user chose, by the boxes it gave: with a small total several presets give the same
 * angles. Boxes changed by hand are another list, and so is the list of another state of undo.
 */
const chosenPresets = new WeakMap<readonly LineArrayBox[], SplayPreset>();

/** Carries the chosen preset over an edit that leaves angles and number of boxes alone. */
export function keepChosenPreset(
  from: readonly LineArrayBox[],
  to: readonly LineArrayBox[],
): readonly LineArrayBox[] {
  const preset = chosenPresets.get(from);
  if (preset) chosenPresets.set(to, preset);
  return to;
}

/** The angles of a preset over a total typed by the user. */
export function typePresetAngle(
  boxes: readonly LineArrayBox[],
  preset: SplayPreset,
  totalDeg: number,
): readonly LineArrayBox[] {
  const next = applySplayPreset(boxes, preset, totalDeg);
  chosenPresets.set(next, preset);
  return next;
}

/** The preset in force: the chosen one, else what gives these angles; null when set by hand. */
export function findSplayPreset(boxes: readonly LineArrayBox[]): SplayPreset | null {
  const chosen = chosenPresets.get(boxes);
  if (chosen) return chosen;
  const total = totalSplayDeg(boxes);
  return (
    SPLAY_PRESETS.find((preset) =>
      applySplayPreset(boxes, preset, total).every(
        ({ splayDeg }, i) => i === 0 || splayDeg === boxes[i].splayDeg,
      ),
    ) ?? null
  );
}

/** Another preset over the angle in force or, without one, over a usual one. */
export function choosePreset(
  boxes: readonly LineArrayBox[],
  preset: SplayPreset,
): readonly LineArrayBox[] {
  const total = totalSplayDeg(boxes) || DEFAULT_DEG_PER_GAP * (boxes.length - 1);
  return typePresetAngle(boxes, preset, total);
}

/**
 * One more box like its neighbour: at the bottom of a flown array, on top of a stack. Angles of a preset
 * are spread anew over the same total; others stay, and the new box opens like its neighbour.
 */
export function addLineArrayBox({
  setup,
  boxes,
}: Pick<LineArrayInstance, 'setup' | 'boxes'>): readonly LineArrayBox[] {
  if (boxes.length >= MAX_LINE_ARRAY_BOXES) return boxes;
  const isFlown = setup === 'flown';
  const neighbour = isFlown ? boxes[boxes.length - 1] : boxes[0];
  const preset = boxes.length > 1 ? findSplayPreset(boxes) : null;
  if (preset) {
    const more = isFlown ? [...boxes, neighbour] : [neighbour, ...boxes];
    return typePresetAngle(more, preset, totalSplayDeg(boxes));
  }
  const splayDeg = boxes.length > 1 ? (isFlown ? neighbour : boxes[1]).splayDeg : 0;
  return isFlown
    ? [...boxes, { ...neighbour, splayDeg }]
    : [{ ...neighbour, splayDeg: 0 }, { ...neighbour, splayDeg }, ...boxes.slice(1)];
}

/** Without box `index`; the last one stays. */
export function removeLineArrayBox(
  boxes: readonly LineArrayBox[],
  index: number,
): readonly LineArrayBox[] {
  if (boxes.length <= 1) return boxes;
  const kept = boxes.filter((_, i) => i !== index);
  // The top box has no angle: that of the box which takes its place would only wait to come back
  return kept.map((box, i) => (i === 0 && box.splayDeg !== 0 ? { ...box, splayDeg: 0 } : box));
}

/**
 * The other setup with every box aiming as before. A stack stands on the ground, below where the array
 * hung; a stack that is flown hangs where it stood, for the height is the next thing to set.
 */
export function switchLineArraySetup(
  array: LineArrayInstance,
  setup: LineArraySetup,
  speakers: ReadonlyMap<string, SpeakerDefinition>,
): LineArrayInstance {
  if (setup === array.setup) return array;
  const placed = placeLineArrayBoxes(array, speakers);
  const lowest = placed[placed.length - 1];
  const [edge, tiltDeg] =
    setup === 'stacked'
      ? [{ ...lowest.frontBottom, z: 0 }, lowest.tiltDeg]
      : [placed[0].frontTop, placed[0].tiltDeg];
  const position: Vec3 = { x: toCm(edge.x), y: toCm(edge.y), z: toCm(edge.z) };
  return { ...array, setup, position, tiltDeg };
}

function toCm(value: number): number {
  return Number(value.toFixed(2)) + 0;
}
