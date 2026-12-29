// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Where one way of a top sends its sound, from the angles of a data sheet and the size of its opening. */

import { RECIPE_SOUND_SPEED } from './box-model.js';
import type { RecipeWay } from './top-recipe.js';

const clamp = (x: number, low: number, high: number): number => Math.max(low, Math.min(high, x));

/** Multiples of the half angle that the columns of the table stand for. */
const SHAPE_STEPS = [1, 1.5, 2, 2.5, 3, 3.5, 4];
/**
 * How a top fades beyond its coverage: level by multiple of the half angle, median of 67 measured tops of many
 * makers. One row per octave from 125 Hz to 16 kHz. Low down the sound goes round the box, and the level stops
 * falling.
 */
const SHAPE_DB = [
  [-6, -8, -8, -8, -8, -8, -8],
  [-6, -9.5, -9.5, -10, -10, -10, -10],
  [-6, -10.2, -12.3, -13.5, -13.8, -14.2, -14.5],
  [-6, -10.8, -15.3, -17.8, -19.5, -21.5, -23],
  [-6, -11, -15.1, -18.3, -21.6, -23, -25],
  [-6, -11.9, -17.2, -21.5, -24.1, -26, -28.2],
  [-6, -11.7, -18.8, -22.1, -27.1, -29.7, -31.9],
  [-6, -12.6, -19.1, -22.6, -26.9, -31.7, -34.5],
];

const readRow = (row: readonly number[], r: number): number => {
  const at = clamp((r - 1) / 0.5, 0, SHAPE_STEPS.length - 1);
  const i = Math.min(SHAPE_STEPS.length - 2, Math.floor(at));
  return row[i] + (row[i + 1] - row[i]) * (at - i);
};

/** Half angles to the points 6 dB down: across, and up and down. */
export type HalfAngles = readonly [number, number];

/** Level in a direction against the axis, from the half angles at that frequency. */
export function coverageDb(
  [across, upDown]: HalfAngles,
  frequencyHz: number,
  meridianDeg: number,
  polarDeg: number,
): number {
  const turn = (meridianDeg * Math.PI) / 180;
  const r = polarDeg * Math.hypot(Math.cos(turn) / across, Math.sin(turn) / upDown);
  if (r <= 1) return -6 * r ** 1.85;
  const octave = clamp(Math.log2(frequencyHz / 125), 0, SHAPE_DB.length - 1);
  const i = Math.min(SHAPE_DB.length - 2, Math.floor(octave));
  const low = readRow(SHAPE_DB[i], r);
  return low + (readRow(SHAPE_DB[i + 1], r) - low) * (octave - i);
}

/** Beyond this half angle, the level never falls by 6 dB. */
const WIDEST_DEG = 600;
/** Half angle of a box that is known by its size only: fits 67 measured tops to a quarter. */
const sizeHalfAngleDeg = (sizeM: number, hz: number): number =>
  Math.min(WIDEST_DEG, 49 * ((hz * sizeM) / RECIPE_SOUND_SPEED) ** -0.7);
/** Half angle that a horn mouth can hold together at most (Keele's rule). */
const mouthHalfAngleDeg = (mouthM: number, hz: number): number => 12700 / (hz * mouthM);

/** What is known of the angles of a way or of a whole box. */
export type Coverage = Pick<RecipeWay, 'anglesDeg' | 'anglesByHz' | 'mouthCm'>;

/**
 * Half angles at one frequency. In order of trust: angles by frequency, nominal angles with the size of the mouth,
 * the size alone.
 */
export function readHalfAngles(
  { anglesByHz = [], anglesDeg, mouthCm }: Coverage,
  hz: number,
  boxCm: { readonly width: number; readonly height: number },
): HalfAngles {
  const byTable = (column: 1 | 2): number | null => {
    // 360 on a sheet means that the level never falls by 6 dB: then the size says more
    const known = anglesByHz.filter((row) => row[column] < 360);
    if (known.length === 0) return null;
    const [first] = known;
    const last = known[known.length - 1];
    // Below the published range the mouth loses hold: the angle grows as the wavelength does
    if (hz <= first[0]) return Math.min(WIDEST_DEG, (first[column] / 2) * (first[0] / hz));
    if (hz >= last[0]) return last[column] / 2;
    const i = known.findIndex((_, k) => hz <= known[k + 1][0]);
    const t = Math.log(hz / known[i][0]) / Math.log(known[i + 1][0] / known[i][0]);
    return (known[i][column] / 2) * (known[i + 1][column] / known[i][column]) ** t;
  };
  const size = mouthCm ?? [boxCm.width * 0.75, boxCm.height * 0.5];
  const bySize = (column: 1 | 2): number => {
    const openingM = size[column - 1] / 100;
    if (anglesDeg) {
      return clamp(mouthHalfAngleDeg(openingM, hz), anglesDeg[column - 1] / 2, WIDEST_DEG);
    }
    // The measured boxes behind the rule are about 1.3 times as wide as their cones
    const frontM = (column === 1 ? boxCm.width : boxCm.height) / 100;
    return sizeHalfAngleDeg(Math.min(frontM, openingM * 1.3), hz);
  };
  return [byTable(1) ?? bySize(1), byTable(2) ?? bySize(2)];
}
