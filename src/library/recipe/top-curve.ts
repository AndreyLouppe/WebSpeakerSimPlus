// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/** Level curve of one way: taken out of a file, thinned out for a recipe, and read between its points. */

import type { FrdCurve } from 'stagebus/acoustics';

/** Level in dB at 1 m for 2.83 V, by rising frequency in Hz. */
export type LevelCurve = readonly (readonly [hz: number, db: number])[];

/** Highest point that a curve at 2.83 V and 1 m can have, in dB. */
export const CURVE_PEAK_DB = [60, 140] as const;
/** Points per octave that a recipe keeps: finer ones change no third octave. */
const POINTS_PER_OCTAVE = 24;

const clamp = (x: number, low: number, high: number): number => Math.max(low, Math.min(high, x));

/** Why a curve cannot be the level of a way at 2.83 V, null when it can. */
export function checkCurveLevel(curve: LevelCurve): string | null {
  const peak = Math.max(...curve.map(([, db]) => db));
  return peak >= CURVE_PEAK_DB[0] && peak <= CURVE_PEAK_DB[1]
    ? null
    : `Its highest point is ${Math.round(peak)} dB. The curve has to be the level at 2.83 V and 1 m, such as 95 dB.`;
}

/** The curve of a file with 24 points per octave, or why it cannot be used. Its phase is left out. */
export function reduceCurve({
  frequenciesHz,
  magnitudeDb,
}: FrdCurve): { readonly points: LevelCurve } | { readonly error: string } {
  const bins = new Map<number, { sumLogHz: number; power: number; count: number }>();
  frequenciesHz.forEach((hz, i) => {
    if (!(hz >= 10 && hz <= 20000)) return;
    const key = Math.round(Math.log2(hz / 1000) * POINTS_PER_OCTAVE);
    const bin = bins.get(key) ?? { sumLogHz: 0, power: 0, count: 0 };
    bin.sumLogHz += Math.log(hz);
    bin.power += 10 ** (magnitudeDb[i] / 10);
    bin.count += 1;
    bins.set(key, bin);
  });
  const points = [...bins.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, { sumLogHz, power, count }]): readonly [number, number] => [
      Math.round(Math.exp(sumLogHz / count) * 100) / 100,
      Math.round(clamp(10 * Math.log10(power / count), -90, 200) * 100) / 100,
    ]);
  if (points.length < 2) return { error: 'It has no two points between 10 Hz and 20 kHz.' };
  const error = checkCurveLevel(points);
  return error === null ? { points } : { error };
}

/** Reads a curve between its points, evenly by octave, and goes on at its last slopes outside. */
export function readLevelCurve(curve: LevelCurve, frequencyHz: number): number {
  const n = curve.length;
  const slope = (i: number): number =>
    (curve[i + 1][1] - curve[i][1]) / Math.log2(curve[i + 1][0] / curve[i][0]);
  if (frequencyHz <= curve[0][0]) {
    return curve[0][1] - clamp(slope(0), 0, 24) * Math.log2(curve[0][0] / frequencyHz);
  }
  if (frequencyHz >= curve[n - 1][0]) {
    return curve[n - 1][1] + clamp(slope(n - 2), -24, 0) * Math.log2(frequencyHz / curve[n - 1][0]);
  }
  let [low, high] = [0, n - 1];
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (curve[middle][0] <= frequencyHz) low = middle;
    else high = middle;
  }
  return curve[low][1] + slope(low) * Math.log2(frequencyHz / curve[low][0]);
}
